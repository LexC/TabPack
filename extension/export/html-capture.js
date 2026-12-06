// @ts-check
"use strict";

/**
 * HTML snapshot capture and asset localization for export modes.
 * @param {typeof globalThis} root
 */
(function exposeTabPackHtmlCapture(root) {
  /**
   * Build the HTML capture module.
   *
   * This module bridges two worlds: injected page serialization and extension-page
   * asset fetching. Keeping that split here prevents export writers from needing
   * to know how HTML, CSS, and nested assets are discovered.
   *
   * @param {TabPackExportContext} context
   */
  function createHtmlCapture(context) {
    const { state } = context;
    const {
      HTML_PAGE_MODE,
      HTML_LOCAL_ASSET_PATHS_MODE,
      HTML_RELEVANT_ASSETS_MODE,
      HTML_ALL_ASSETS_MODE,
      HTML_ASSET_NONE,
      HTML_ASSET_RELEVANT,
      HTML_ASSET_ALL
    } = context.constants;
    const {
      executeScript,
      saveAsMHTML
    } = context.browserApi;
    const {
      sanitizeAssetFileName,
      trimAssetFileName,
      uniquifyAssetFileName,
      getAssetFetchPolicy
    } = context.ExportHelpers;
    const assetLimits = getAssetLimits(context.constants);
    const getErrorMessage = context.getErrorMessage;
    const throwIfExportStopped = context.throwIfExportStopped;
    const isExportStopError = context.isExportStopError;

    /** @param {string} message @param {TabPackLogLevel=} level */
    function logMessage(message, level = "info") {
      context.renderer.logMessage(message, level);
    }

    /**
     * Capture the page HTML, optionally fetch referenced assets, and return a
     * package ready for either File System Access writes or Downloads fallback.
     */
    async function createCompleteHtmlPackage(group, file, assetFolderName, mode) {
      throwIfExportStopped();
      const serializerAssetMode = getHtmlSerializerAssetMode(mode);
      const fetchAssetMode = getHtmlFetchAssetMode(mode);
      const capturedPage = await captureCompleteHtmlSnapshot(file.tabId, assetFolderName, serializerAssetMode);
      throwIfExportStopped();
      // The serializer's location.href: the page's real URL after redirects.
      const context = createAssetContext(assetFolderName, fetchAssetMode, capturedPage.url || file.url);

      if (shouldDownloadHtmlAssets(mode)) {
        reserveSerializerAssetNames(capturedPage.resources, context);
        /*
         * Stylesheets are processed one at a time, in this chain, so the
         * ancestry rule in ensureAsset keeps preventing deadlocks. Leaf assets
         * are only started here; they download through the page's pool while
         * the walk goes on, and are awaited together at the end.
         */
        const pending = [];
        for (const resource of capturedPage.resources) {
          throwIfExportStopped();
          const assetPromise = ensureAsset(resource.url, resource.fileName, resource.kind, context);
          if (isStylesheetAsset(resource.kind, resource.url)) {
            await assetPromise;
          } else {
            pending.push(markHandled(assetPromise));
          }
        }
        await Promise.all(pending);
      }

      throwIfExportStopped();
      const html = restoreSkippedPageReferences(capturedPage.html, context);
      const htmlWithMetadata = addExportMetadataComment(html, group, file, context.failures.length, mode);

      return {
        htmlBlob: new Blob([htmlWithMetadata], {
          type: "text/html;charset=utf-8"
        }),
        // Reservation order, not download-finish order, so output is stable.
        assets: context.assets
          .sort((a, b) => a.order - b.order)
          .map(({ url, fileName, blob }) => ({ url, fileName, blob })),
        failures: context.failures
      };
    }

    /**
     * Mark a promise as handled so a rejection nobody awaits yet (for example
     * after Stop) is never reported as unhandled; the original promise is
     * returned and still rejects for whoever awaits it.
     * @template T
     * @param {Promise<T>} promise
     */
    function markHandled(promise) {
      promise.catch(() => {});
      return promise;
    }

    /**
     * Run at most `limit` tasks at once. Once Stop is requested, queued tasks
     * reject with the export's AbortError without starting.
     * @param {number} limit
     */
    function createConcurrencyPool(limit) {
      let active = 0;
      /** @type {Array<{ task: () => Promise<any>, resolve: (value: any) => void, reject: (reason: any) => void }>} */
      const queue = [];

      function next() {
        while (active < limit && queue.length > 0) {
          const job = queue.shift();
          try {
            throwIfExportStopped();
          } catch (error) {
            job.reject(error);
            continue;
          }

          active += 1;
          Promise.resolve()
            .then(job.task)
            .then(job.resolve, job.reject)
            .finally(() => {
              active -= 1;
              next();
            });
        }
      }

      return {
        /**
         * @template T
         * @param {() => Promise<T>} task
         * @returns {Promise<T>}
         */
        run(task) {
          return new Promise((resolve, reject) => {
            queue.push({ task, resolve, reject });
            next();
          });
        }
      };
    }

    /**
     * Stylesheets are fetched and rewritten in the caller's chain; every other
     * asset is a leaf that goes through the pool.
     */
    function isStylesheetAsset(kind, url) {
      return kind === "style" || looksLikeCssUrl(url);
    }

    function looksLikeCssUrl(url) {
      try {
        return new URL(url).pathname.toLowerCase().endsWith(".css");
      } catch (_error) {
        return false;
      }
    }

    /**
     * Run the page serializer inside the target tab and validate its return
     * shape before the rest of the export pipeline trusts it.
     */
    function captureCompleteHtmlSnapshot(tabId, assetFolderName, assetMode) {
      const options = {
        assetFolderName,
        assetMode
      };

      return executeSerializerInTab(tabId, options).then((capturedPage) => {
        if (!capturedPage || typeof capturedPage.html !== "string" || !Array.isArray(capturedPage.resources)) {
          throw new Error("The page serializer did not return an HTML snapshot.");
        }

        return capturedPage;
      });
    }

    /**
     * Run the self-contained serializer in the tab through `chrome.scripting`,
     * a required permission that every supported (MV3) browser exposes to
     * extension pages.
     */
    function executeSerializerInTab(tabId, options) {
      if (typeof chrome === "undefined" || !chrome.scripting || typeof chrome.scripting.executeScript !== "function") {
        return Promise.reject(new Error(
          "HTML export needs the scripting API. Reload TabPack from your browser's extensions page, then reopen TabPack."
        ));
      }

      return executeScript({
        target: {
          tabId
        },
        func: serializeCompleteHtmlInPage,
        args: [
          options
        ]
      }).then((results) => {
        return Array.isArray(results) && results[0] ? results[0].result : null;
      });
    }

    /**
     * Track asset de-duplication, reserved filenames, fetched blobs, and warnings
     * for one captured page.
     */
    function createAssetContext(assetFolderName, assetMode, pageUrl) {
      return {
        assetFolderName,
        assetMode: assetMode || HTML_ASSET_ALL,
        pageUrl: pageUrl || "",
        usedFileNames: new Set(),
        reservedNamesByUrl: new Map(),
        fileNameByUrl: new Map(),
        assetPromisesByUrl: new Map(),
        reservedStarted: 0,
        nestedStarted: 0,
        nestedBudget: assetLimits.maxAssetsPerPage,
        totalBytes: 0,
        nextOrder: 0,
        pool: createConcurrencyPool(assetLimits.fetchConcurrency),
        assets: [],
        failures: []
      };
    }

    /**
     * Fetch an asset at most once per page and reserve a stable local filename.
     *
     * The serializer may discover the same URL through multiple attributes, so
     * `assetPromisesByUrl` de-duplicates both in-flight and completed fetches.
     *
     * `ancestry` lists the stylesheets whose rewriting led here, outermost
     * first. A URL in its own ancestry is still being processed further up
     * the chain, so awaiting its promise would deadlock (A waits on B, B on A).
     * Its reserved name is returned instead: the file exists once the ancestor
     * finishes. Stylesheets are processed one chain at a time, so every
     * unfinished stylesheet is an ancestor, and this check covers all cycles.
     *
     * @param {string} rawUrl
     * @param {string | null} preferredFileName
     * @param {string} kind
     * @param {any} context
     * @param {string[]=} ancestry
     */
    async function ensureAsset(rawUrl, preferredFileName, kind, context, ancestry = []) {
      throwIfExportStopped();
      const absoluteUrl = normalizeFetchableAssetUrl(rawUrl);
      if (!absoluteUrl) {
        return null;
      }

      if (context.assetPromisesByUrl.has(absoluteUrl)) {
        if (ancestry.includes(absoluteUrl)) {
          return context.fileNameByUrl.get(absoluteUrl) || null;
        }
        return context.assetPromisesByUrl.get(absoluteUrl);
      }

      const isPageResource = context.reservedNamesByUrl.has(absoluteUrl);
      // Before reserving a name: a blocked URL is never fetched and keeps its
      // online URL. Stylesheet-nested assets come through here too.
      const policy = getAssetFetchPolicy(absoluteUrl, context.pageUrl);
      const skipReason = policy.allowed ? getAssetCountLimitReason(isPageResource, context) : policy.reason;
      if (skipReason) {
        recordSkippedAsset(context, absoluteUrl, context.reservedNamesByUrl.get(absoluteUrl) || absoluteUrl, skipReason);
        // Remember the decision so a second reference is not reported again.
        const skipped = Promise.resolve(null);
        context.assetPromisesByUrl.set(absoluteUrl, skipped);
        return skipped;
      }

      // A name the serializer already wrote into the HTML wins, whichever
      // caller (page resource or stylesheet reference) reaches the URL first.
      let fileName = context.reservedNamesByUrl.get(absoluteUrl);
      try {
        if (!fileName) {
          fileName = preferredFileName
            ? reservePreferredAssetFileName(preferredFileName, context)
            : allocateAssetFileName(absoluteUrl, kind, context);
        }
      } catch (error) {
        context.failures.push({
          url: absoluteUrl,
          fileName: preferredFileName || absoluteUrl,
          error: getErrorMessage(error)
        });
        return null;
      }

      if (isPageResource) {
        context.reservedStarted += 1;
      } else {
        context.nestedStarted += 1;
      }
      context.fileNameByUrl.set(absoluteUrl, fileName);
      // The name and the output slot are fixed here, synchronously, in call
      // order; when the download finishes does not change either.
      const order = context.nextOrder;
      context.nextOrder += 1;
      const isStylesheet = isStylesheetAsset(kind, absoluteUrl);

      const fetchAndStore = async () => {
        try {
          const blob = await fetchAssetAsBlob(absoluteUrl, kind, context, ancestry, isStylesheet);
          context.assets.push({
            order,
            url: absoluteUrl,
            fileName,
            blob
          });
          return fileName;
        } catch (error) {
          if (isExportStopError(error)) {
            throw error;
          }

          context.failures.push({
            url: absoluteUrl,
            fileName,
            error: getErrorMessage(error),
            skipped: Boolean(error && error.tabPackSkipped)
          });
          return null;
        }
      };

      // Leaf fetches never wait on another asset, so they can run in parallel
      // without creating a wait cycle.
      const assetPromise = markHandled(isStylesheet ? fetchAndStore() : context.pool.run(fetchAndStore));
      context.assetPromisesByUrl.set(absoluteUrl, assetPromise);
      return assetPromise;
    }

    /**
     * Page resources (the names already in the HTML) get the per-page asset
     * budget first; stylesheet-nested assets get what is left.
     */
    function getAssetCountLimitReason(isPageResource, context) {
      const withinLimit = isPageResource
        ? context.reservedStarted < assetLimits.maxAssetsPerPage
        : context.nestedStarted < context.nestedBudget;
      return withinLimit ? "" : "Skipped: per-page asset limit reached";
    }

    /** Record an asset TabPack chose not to download, with the reason. */
    function recordSkippedAsset(context, url, fileName, reason) {
      context.failures.push({
        url,
        fileName,
        error: reason,
        skipped: true
      });
    }

    /** @param {string} message */
    function createSkipError(message) {
      const error = new Error(message);
      /** @type {any} */ (error).tabPackSkipped = true;
      return error;
    }

    /**
     * Point HTML references to page resources that were skipped (limits, or
     * later the fetch policy) back at their online URLs, instead of at local
     * files that will never exist. Local references contain only
     * `encodeURIComponent` output, so a plain string replacement is exact.
     */
    function restoreSkippedPageReferences(html, context) {
      let result = html;
      for (const failure of context.failures) {
        const reservedName = context.reservedNamesByUrl.get(failure.url);
        if (!failure.skipped || !reservedName) {
          continue;
        }

        const localReference = `./${encodeURIComponent(context.assetFolderName)}/${encodeURIComponent(reservedName)}`;
        result = result.split(localReference).join(failure.url.replace(/"/g, "%22"));
      }
      return result;
    }

    /** Read the limits once; tests can lower them through context.constants. */
    function getAssetLimits(source) {
      return {
        maxAssetsPerPage: source.MAX_ASSETS_PER_PAGE || 500,
        maxAssetBytes: source.MAX_ASSET_BYTES || 50 * 1024 * 1024,
        maxPageAssetBytes: source.MAX_PAGE_ASSET_BYTES || 300 * 1024 * 1024,
        maxCssNestingDepth: source.MAX_CSS_NESTING_DEPTH || 8,
        fetchConcurrency: source.ASSET_FETCH_CONCURRENCY || 6
      };
    }

    /** @param {number} bytes */
    function formatMegabytes(bytes) {
      return `${Math.round(bytes / (1024 * 1024))} MB`;
    }

    /**
     * Read a response body, stopping (and cancelling the stream) as soon as
     * it grows past `maxBytes`. A server that sends no Content-Length, or a
     * false one, could otherwise stream without end into the export page's
     * memory before any size check ran.
     *
     * @param {Response} response
     * @param {number} maxBytes
     * @returns {Promise<Uint8Array<ArrayBuffer>>}
     */
    async function readResponseBodyWithLimit(response, maxBytes) {
      const tooLarge = () => createSkipError(`Skipped: asset is larger than ${formatMegabytes(maxBytes)}`);
      if (!response.body || typeof response.body.getReader !== "function") {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > maxBytes) {
          throw tooLarge();
        }
        return bytes;
      }

      const reader = response.body.getReader();
      /** @type {Uint8Array[]} */
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          total += value.byteLength;
          if (total > maxBytes) {
            try {
              await reader.cancel();
            } catch (_error) {
              // The body is discarded either way.
            }
            throw tooLarge();
          }
          chunks.push(value);
          throwIfExportStopped();
        }
      } finally {
        reader.releaseLock();
      }

      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return bytes;
    }

    /**
     * Reserve every file name the serializer wrote into the HTML before any
     * fetch starts, so an asset found later inside a stylesheet can never take
     * one of them. The serializer's names are already clean and unique among
     * themselves, and are used as they are: renaming one would break the
     * reference in the HTML.
     */
    function reserveSerializerAssetNames(resources, context) {
      for (const resource of resources) {
        const absoluteUrl = normalizeFetchableAssetUrl(resource.url);
        const fileName = resource.fileName;
        if (!absoluteUrl || !fileName) {
          continue;
        }

        if (trimAssetFileName(sanitizeAssetFileName(fileName)) !== fileName) {
          logMessage(`Asset name ${fileName} differs from TabPack's own file-name rules; keeping the serializer's name so the page's reference still matches.`, "warning");
        }

        context.usedFileNames.add(fileName.toLowerCase());
        context.reservedNamesByUrl.set(absoluteUrl, fileName);
      }

      const pageResourceCount = Math.min(context.reservedNamesByUrl.size, assetLimits.maxAssetsPerPage);
      context.nestedBudget = Math.max(0, assetLimits.maxAssetsPerPage - pageResourceCount);
    }

    /** Accept only absolute HTTP/HTTPS asset URLs for extension-page fetches. */
    function normalizeFetchableAssetUrl(rawUrl) {
      if (!rawUrl) {
        return null;
      }

      try {
        const parsedUrl = new URL(rawUrl);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          return null;
        }

        return parsedUrl.href;
      } catch (_error) {
        return null;
      }
    }

    /**
     * Prefer the serializer's chosen filename when it is still unique; otherwise
     * fall back to the same uniquification path used for discovered assets.
     */
    function reservePreferredAssetFileName(fileName, context) {
      const sanitized = trimAssetFileName(sanitizeAssetFileName(fileName)) || "asset";

      if (!context.usedFileNames.has(sanitized.toLowerCase())) {
        context.usedFileNames.add(sanitized.toLowerCase());
        return sanitized;
      }

      return uniquifyAssetFileName(sanitized, context.usedFileNames);
    }

    /** Derive a filesystem-safe asset filename from a URL plus resource kind. */
    function allocateAssetFileName(absoluteUrl, kind, context) {
      const fallbackExtension = getFallbackExtension(kind);
      let candidate = "";

      try {
        const parsedUrl = new URL(absoluteUrl);
        const pathname = parsedUrl.pathname;
        const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
        candidate = decodeURIComponent(lastSegment || "");
      } catch (_error) {
        candidate = "";
      }

      candidate = sanitizeAssetFileName(candidate);

      if (!candidate) {
        candidate = `asset${fallbackExtension}`;
      } else if (!candidate.includes(".") && fallbackExtension) {
        candidate = `${candidate}${fallbackExtension}`;
      }

      return uniquifyAssetFileName(candidate, context.usedFileNames);
    }

    function getFallbackExtension(kind) {
      if (kind === "style") {
        return ".css";
      }

      if (kind === "script") {
        return ".js";
      }

      if (kind === "manifest") {
        return ".webmanifest";
      }

      return "";
    }

    /**
     * Fetch one asset, with cookies only when it is on the page's own origin
     * (see `getAssetFetchPolicy`).
     *
     * CSS files are special because their own `url(...)` and `@import` references
     * must either be absolutized or recursively localized depending on mode.
     */
    async function fetchAssetAsBlob(absoluteUrl, kind, context, ancestry = [], inStylesheetChain = true) {
      throwIfExportStopped();
      const response = await fetchWithPolicy(absoluteUrl, context.pageUrl);
      throwIfExportStopped();

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ""}`.trim());
      }

      const declaredLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(declaredLength) && declaredLength > assetLimits.maxAssetBytes) {
        try {
          await response.body?.cancel();
        } catch (_error) {
          // The body is not needed either way.
        }
        throw createSkipError(`Skipped: asset is larger than ${formatMegabytes(assetLimits.maxAssetBytes)}`);
      }

      const contentType = response.headers.get("content-type") || "";
      // Content-Length is optional (and can be wrong), so the body is read
      // with the per-asset limit enforced while it streams in.
      const body = await readResponseBodyWithLimit(response, assetLimits.maxAssetBytes);
      throwIfExportStopped();
      let blob;

      if (kind === "style" || looksLikeCssAsset(absoluteUrl, contentType)) {
        const cssText = new TextDecoder("utf-8").decode(body);
        let rewrittenCss;
        if (context.assetMode !== HTML_ASSET_ALL) {
          rewrittenCss = absolutizeCssAssetUrls(cssText, absoluteUrl);
        } else if (!inStylesheetChain) {
          // CSS found by content type in a parallel leaf fetch. Following its
          // references from here could make two stylesheets wait on each
          // other, so keep them online instead.
          rewrittenCss = absolutizeCssAssetUrls(cssText, absoluteUrl);
        } else if (ancestry.length >= assetLimits.maxCssNestingDepth) {
          // Too deep: keep this sheet's own references online.
          rewrittenCss = absolutizeCssAssetUrls(cssText, absoluteUrl);
        } else {
          rewrittenCss = await rewriteCssAssetUrls(cssText, absoluteUrl, context, [...ancestry, absoluteUrl]);
        }
        blob = new Blob([rewrittenCss], {
          type: contentType || "text/css;charset=utf-8"
        });
      } else {
        blob = new Blob([body], contentType ? { type: contentType } : {});
      }

      if (blob.size > assetLimits.maxAssetBytes) {
        throw createSkipError(`Skipped: asset is larger than ${formatMegabytes(assetLimits.maxAssetBytes)}`);
      }

      if (context.totalBytes + blob.size > assetLimits.maxPageAssetBytes) {
        throw createSkipError(`Skipped: page assets would exceed ${formatMegabytes(assetLimits.maxPageAssetBytes)}`);
      }

      context.totalBytes += blob.size;
      return blob;
    }

    /**
     * Apply the fetch policy to the request and to any redirects.
     *
     * A same-origin request carries cookies, so it must not follow a redirect
     * on its own: the browser would send those cookies on to wherever the
     * redirect points. It is made with `redirect: "manual"`, and a redirect is
     * then followed by a second, cookie-less request. After a followed
     * redirect, a response that ended on a private-network host (from a page
     * on a public host) is discarded. That request has already been made by
     * then; Chromium's Private Network Access checks are the guard for it.
     *
     * @param {string} absoluteUrl
     * @param {string} pageUrl
     */
    async function fetchWithPolicy(absoluteUrl, pageUrl) {
      const policy = getAssetFetchPolicy(absoluteUrl, pageUrl);
      if (!policy.allowed) {
        throw createSkipError(policy.reason);
      }

      const signal = state.exportAbortController ? state.exportAbortController.signal : undefined;
      let response;
      if (policy.credentials === "include") {
        response = await fetch(absoluteUrl, { credentials: "include", redirect: "manual", cache: "force-cache", signal });
        if (response.type !== "opaqueredirect") {
          return response;
        }
        throwIfExportStopped();
      }

      response = await fetch(absoluteUrl, { credentials: "omit", redirect: "follow", cache: "force-cache", signal });
      if (response.redirected && response.url) {
        const finalPolicy = getAssetFetchPolicy(response.url, pageUrl);
        if (!finalPolicy.allowed) {
          try {
            await response.body?.cancel();
          } catch (_error) {
            // The body is discarded either way.
          }
          throw createSkipError("Skipped: asset redirected to a private-network address");
        }
      }
      return response;
    }

    function looksLikeCssAsset(absoluteUrl, contentType) {
      if (/text\/css/i.test(contentType)) {
        return true;
      }

      try {
        return new URL(absoluteUrl).pathname.toLowerCase().endsWith(".css");
      } catch (_error) {
        return false;
      }
    }

    /**
     * A fresh (stateful, global) matcher for CSS `url(...)`: group 1 is the
     * quote, group 2 a quoted URL, group 3 an unquoted one. Stylesheets come
     * from websites, so no two parts of the pattern may match the same
     * characters: the older `url\(\s*(['"]?)([^'")]+)\1\s*\)` backtracked
     * cubically on a long run of spaces and froze the export page. Leaving
     * out `(` also stops one attempt from scanning past the next `url(`.
     * Unquoted CSS URLs can't contain whitespace, quotes or parentheses
     * anyway.
     */
    function createCssUrlPattern() {
      return /url\(\s*(?:(['"])([^'"()]+)\1|([^'"()\s]+))\s*\)/g;
    }

    /** Localize both CSS `url(...)` and quoted `@import` references. */
    async function rewriteCssAssetUrls(cssText, cssUrl, context, ancestry) {
      const withUrls = await rewriteCssUrlFunctions(cssText, cssUrl, context, ancestry);
      return rewriteCssImports(withUrls, cssUrl, context, ancestry);
    }

    /**
     * Keep relevant-assets mode shallow: stylesheet internals remain online URLs
     * instead of growing the asset folder recursively.
     */
    function absolutizeCssAssetUrls(cssText, cssUrl) {
      const withUrls = cssText.replace(createCssUrlPattern(), (match, _quote, quotedUrl, bareUrl) => {
        const absoluteUrl = resolveNestedAssetUrl(quotedUrl || bareUrl, cssUrl);
        return absoluteUrl ? `url("${escapeCssString(absoluteUrl)}")` : match;
      });

      return withUrls.replace(/@import\s+(['"])([^'"]+)\1/g, (match, _quote, rawUrl) => {
        const absoluteUrl = resolveNestedAssetUrl(rawUrl, cssUrl);
        return absoluteUrl ? `@import "${escapeCssString(absoluteUrl)}"` : match;
      });
    }

    /**
     * Rewrite `url(...)` references. Names are reserved in source order as the
     * walk goes; nested stylesheets (`@import url(...)`, or `.css` URLs) are
     * awaited in this chain, while leaf assets download in parallel and are
     * awaited together at the end.
     */
    async function rewriteCssUrlFunctions(cssText, cssUrl, context, ancestry) {
      const urlRegex = createCssUrlPattern();
      /** @type {Array<string | Promise<string>>} */
      const parts = [];
      let lastIndex = 0;
      let match = urlRegex.exec(cssText);

      while (match) {
        throwIfExportStopped();
        const rawUrl = (match[2] || match[3]).trim();
        const isImport = /@import\s*$/i.test(cssText.slice(Math.max(0, match.index - 32), match.index));
        const kind = isImport ? "style" : "asset";
        const replacement = markHandled(makeCssLocalUrl(match[0], rawUrl, cssUrl, kind, context, ancestry));
        parts.push(cssText.slice(lastIndex, match.index));
        const nestedUrl = resolveNestedAssetUrl(rawUrl, cssUrl);
        parts.push(nestedUrl && isStylesheetAsset(kind, nestedUrl) ? await replacement : replacement);
        lastIndex = match.index + match[0].length;
        match = urlRegex.exec(cssText);
      }

      parts.push(cssText.slice(lastIndex));
      return (await Promise.all(parts)).join("");
    }

    async function rewriteCssImports(cssText, cssUrl, context, ancestry) {
      const importRegex = /@import\s+(['"])([^'"]+)\1/g;
      let result = "";
      let lastIndex = 0;
      let match = importRegex.exec(cssText);

      while (match) {
        throwIfExportStopped();
        const rawUrl = match[2].trim();
        const replacement = await makeCssImportLocalUrl(match[0], rawUrl, cssUrl, context, ancestry);
        result += cssText.slice(lastIndex, match.index);
        result += replacement;
        lastIndex = match.index + match[0].length;
        match = importRegex.exec(cssText);
      }

      return result + cssText.slice(lastIndex);
    }

    async function makeCssLocalUrl(originalText, rawUrl, cssUrl, kind, context, ancestry) {
      throwIfExportStopped();
      const absoluteUrl = resolveNestedAssetUrl(rawUrl, cssUrl);
      if (!absoluteUrl) {
        return originalText;
      }

      const localFileName = await ensureAsset(absoluteUrl, null, kind, context, ancestry);
      // Not saved locally (failed or skipped): keep it online. The original
      // text may be relative, which would break inside the asset folder.
      return `url("${escapeCssString(localFileName ? toLocalCssReference(localFileName) : absoluteUrl)}")`;
    }

    async function makeCssImportLocalUrl(originalText, rawUrl, cssUrl, context, ancestry) {
      throwIfExportStopped();
      const absoluteUrl = resolveNestedAssetUrl(rawUrl, cssUrl);
      if (!absoluteUrl) {
        return originalText;
      }

      const localFileName = await ensureAsset(absoluteUrl, null, "style", context, ancestry);
      return `@import "${escapeCssString(localFileName ? toLocalCssReference(localFileName) : absoluteUrl)}"`;
    }

    /**
     * Stylesheets live inside the asset folder, so a nested asset is referenced
     * by its file name alone. Encode it: the reference is a URL, and `#`, `%`
     * or spaces in a file name would otherwise point somewhere else.
     */
    function toLocalCssReference(localFileName) {
      return encodeURIComponent(localFileName);
    }

    function resolveNestedAssetUrl(rawUrl, baseUrl) {
      if (!rawUrl) {
        return null;
      }

      const trimmed = rawUrl.trim();
      const lower = trimmed.toLowerCase();

      if (!trimmed ||
        trimmed.startsWith("#") ||
        lower.startsWith("data:") ||
        lower.startsWith("blob:") ||
        lower.startsWith("javascript:") ||
        lower.startsWith("about:")) {
        return null;
      }

      try {
        const absoluteUrl = new URL(trimmed, baseUrl);
        if (absoluteUrl.protocol !== "http:" && absoluteUrl.protocol !== "https:") {
          return null;
        }

        return absoluteUrl.href;
      } catch (_error) {
        return null;
      }
    }

    function escapeCssString(value) {
      return String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
    }

    /**
     * Add a small provenance comment to exported HTML without changing visible
     * page content.
     */
    function addExportMetadataComment(html, group, file, assetFailureCount, mode) {
      const metadata = [
        `TabPack ${getHtmlModeLogLabel(mode)} export`,
        `Original title: ${file.title}`,
        `Original URL: ${file.url}`,
        `Tab group: ${group.originalTitle}`,
        `Order: ${file.order}`,
        `Exported: ${new Date().toISOString()}`,
        `Asset failures: ${assetFailureCount}`
      ].map(escapeHtmlCommentText).join("\n");

      // A replacer function, so `$&`, `$'` and the like in a title or URL are
      // kept as text instead of being expanded by String.replace.
      return html.replace(/(<html\b[^>]*>)/i, (/** @type {string} */ openingTag) => `${openingTag}\n<!--\n${metadata}\n-->`);
    }

    /**
     * Make text safe inside an HTML comment. Titles and URLs come from
     * websites, and `--` (which also covers `-->` and `--!>`) would end the
     * comment early and turn the rest into markup. One `replace` pass is not
     * enough: `---` becomes `- --`.
     *
     * @param {string} text
     */
    function escapeHtmlCommentText(text) {
      let result = String(text);
      while (result.includes("--")) {
        result = result.replace(/--/g, "- -");
      }
      return result;
    }

    /** Report asset fetch/write warnings while keeping the main page export usable. */
    function logAssetWarnings(fetchFailures, writeFailures, assetFolderLabel) {
      const allFailures = [
        ...fetchFailures.map((failure) => ({
          ...failure,
          stage: "fetch"
        })),
        ...writeFailures.map((failure) => ({
          ...failure,
          stage: "write"
        }))
      ];

      if (!allFailures.length) {
        return;
      }

      logMessage(`${assetFolderLabel}: ${allFailures.length} asset(s) could not be saved. The HTML was still written, but some local references may be missing.`, "warning");

      for (const failure of allFailures.slice(0, 5)) {
        logMessage(`Asset ${failure.stage} warning for ${failure.fileName}: ${failure.error}`, "warning");
      }

      if (allFailures.length > 5) {
        logMessage(`${assetFolderLabel}: ${allFailures.length - 5} additional asset warning(s) hidden from the log.`, "warning");
      }
    }

    function saveTabAsMhtml(tabId) {
      return saveAsMHTML({ tabId }).then((blob) => {
        if (!(blob instanceof Blob)) {
          throw new Error("MHTML capture did not return a Blob.");
        }

        return blob;
      });
    }

    function isHtmlSnapshotMode(mode) {
      return mode === HTML_PAGE_MODE ||
        mode === HTML_LOCAL_ASSET_PATHS_MODE ||
        mode === HTML_RELEVANT_ASSETS_MODE ||
        mode === HTML_ALL_ASSETS_MODE;
    }

    function isHtmlLocalReferenceMode(mode) {
      return mode === HTML_LOCAL_ASSET_PATHS_MODE;
    }

    function isHtmlAssetMode(mode) {
      return mode === HTML_RELEVANT_ASSETS_MODE || mode === HTML_ALL_ASSETS_MODE;
    }

    function getHtmlSerializerAssetMode(mode) {
      if (mode === HTML_PAGE_MODE) {
        return HTML_ASSET_NONE;
      }

      if (mode === HTML_LOCAL_ASSET_PATHS_MODE ||
        mode === HTML_RELEVANT_ASSETS_MODE ||
        mode === HTML_ALL_ASSETS_MODE) {
        return HTML_ASSET_RELEVANT;
      }

      return HTML_ASSET_NONE;
    }

    function getHtmlFetchAssetMode(mode) {
      if (mode === HTML_ALL_ASSETS_MODE) {
        return HTML_ASSET_ALL;
      }

      if (mode === HTML_RELEVANT_ASSETS_MODE) {
        return HTML_ASSET_RELEVANT;
      }

      return HTML_ASSET_NONE;
    }

    function shouldDownloadHtmlAssets(mode) {
      return isHtmlAssetMode(mode);
    }

    function getHtmlModeLogLabel(mode) {
      if (mode === HTML_PAGE_MODE) {
        return "HTML page with online assets";
      }

      if (mode === HTML_LOCAL_ASSET_PATHS_MODE) {
        return "HTML page with local asset paths";
      }

      if (mode === HTML_RELEVANT_ASSETS_MODE) {
        return "HTML page with relevant assets";
      }

      return "HTML page with all assets";
    }

    return Object.freeze({
      createCompleteHtmlPackage,
      logAssetWarnings,
      saveTabAsMhtml,
      isHtmlSnapshotMode,
      isHtmlLocalReferenceMode,
      isHtmlAssetMode,
      getHtmlModeLogLabel
    });
  }

  root.TabPackHtmlCapture = Object.freeze({
    create: createHtmlCapture
  });
})(globalThis);
