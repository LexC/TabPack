// @ts-check
"use strict";

function serializeCompleteHtmlInPage(options) {
  const assetMode = options.assetMode || "all";
  const shouldLocalizeAssets = assetMode !== "none";
  const shouldUseFallbackExtensions = assetMode === "all";
  const shouldRewriteEmbeddedCssAsAssets = assetMode === "all";
  const assetFolderName = options.assetFolderName || "";
  const sourceUrl = window.location.href;
  const baseUrl = document.baseURI || sourceUrl;
  const clone = createInertDocumentClone();
  const resourcesByUrl = new Map();
  const usedFileNames = new Set();
  /** @type {DocumentFragment[]} */
  const shadowTemplateContents = [];

  function createInertDocumentClone() {
    const inertDocument = document.implementation.createHTMLDocument(document.title || "");
    return /** @type {HTMLElement} */ (inertDocument.importNode(document.documentElement, true));
  }

  function shouldSkipUrl(rawUrl) {
    if (!rawUrl) {
      return true;
    }

    const trimmed = String(rawUrl).trim();
    const lower = trimmed.toLowerCase();
    return !trimmed ||
      trimmed.startsWith("#") ||
      lower.startsWith("data:") ||
      lower.startsWith("blob:") ||
      lower.startsWith("javascript:") ||
      lower.startsWith("mailto:") ||
      lower.startsWith("tel:") ||
      lower.startsWith("about:");
  }

  function resolveUrl(rawUrl) {
    if (shouldSkipUrl(rawUrl)) {
      return null;
    }

    try {
      const absoluteUrl = new URL(rawUrl, baseUrl);
      if (absoluteUrl.protocol !== "http:" && absoluteUrl.protocol !== "https:") {
        return null;
      }

      return absoluteUrl.href;
    } catch (_error) {
      return null;
    }
  }

  function addResource(rawUrl, kind) {
    if (!shouldLocalizeAssets) {
      return null;
    }

    const absoluteUrl = resolveUrl(rawUrl);
    if (!absoluteUrl) {
      return null;
    }

    if (resourcesByUrl.has(absoluteUrl)) {
      return resourcesByUrl.get(absoluteUrl).localPath;
    }

    let fileName;
    try {
      fileName = allocateAssetFileName(absoluteUrl, kind);
    } catch (_error) {
      // No unique name could be found: leave this reference online.
      return null;
    }
    const localPath = toLocalReference(assetFolderName, fileName);
    resourcesByUrl.set(absoluteUrl, {
      url: absoluteUrl,
      fileName,
      localPath,
      kind
    });
    return localPath;
  }

  /**
   * A local reference is a URL, not a path: encode each segment so `#`, `%`,
   * spaces and commas in folder or file names can't break it (or a srcset).
   * The names on disk stay unencoded.
   */
  function toLocalReference(folderName, fileName) {
    return `./${encodeURIComponent(folderName)}/${encodeURIComponent(fileName)}`;
  }

  function makeAbsoluteResourceUrl(rawUrl) {
    return resolveUrl(rawUrl);
  }

  function allocateAssetFileName(absoluteUrl, kind) {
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
    } else if (!candidate.includes(".") && fallbackExtension && shouldUseFallbackExtensions) {
      candidate = `${candidate}${fallbackExtension}`;
    }

    candidate = trimAssetFileName(candidate);
    return uniquifyAssetFileName(candidate);
  }

  // Must stay in sync with TabPackExportHelpers file-name helpers. This copy exists because the serializer is injected as one self-contained function.
  function sanitizeAssetFileName(fileName) {
    const sanitized = String(fileName)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/^\.+/g, "")
      .replace(/[.\s]+$/g, "")
      .trim();
    return isReservedAssetFileName(sanitized) ? `${sanitized}_asset` : sanitized;
  }

  function isReservedAssetFileName(fileName) {
    return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(fileName);
  }

  function trimAssetFileName(fileName) {
    if (fileName.length <= 120) {
      return fileName;
    }

    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex > 0 && dotIndex > fileName.length - 16) {
      const extension = fileName.slice(dotIndex);
      return fileName.slice(0, 120 - extension.length).replace(/[.\s]+$/g, "") + extension;
    }

    return fileName.slice(0, 120).replace(/[.\s]+$/g, "");
  }

  // Trim the base to leave room for the suffix before joining; trimming after
  // joining can cut the suffix off and loop forever (this runs in the page).
  function uniquifyAssetFileName(fileName) {
    const trimmed = trimAssetFileName(fileName || "asset") || "asset";
    const splitName = splitFileName(trimmed);
    let baseName = splitName.baseName;
    let extension = splitName.extension;
    if (extension.length > 16) {
      baseName = trimmed;
      extension = "";
    }

    let candidate = trimmed;
    for (let counter = 1; usedFileNames.has(candidate.toLowerCase()); counter += 1) {
      if (counter > 10000) {
        throw new Error("Could not allocate a unique asset file name");
      }

      const suffix = ` (${counter})`;
      const room = Math.max(1, 120 - suffix.length - extension.length);
      const base = baseName.slice(0, room).replace(/[.\s]+$/g, "") || "asset";
      candidate = `${base}${suffix}${extension}`;
    }

    usedFileNames.add(candidate.toLowerCase());
    return candidate;
  }

  function splitFileName(fileName) {
    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex <= 0) {
      return {
        baseName: fileName,
        extension: ""
      };
    }

    return {
      baseName: fileName.slice(0, dotIndex),
      extension: fileName.slice(dotIndex)
    };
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

  function setLocalResource(element, attrName, localPath) {
    element.setAttribute(attrName, localPath);
    element.removeAttribute("integrity");
    element.removeAttribute("crossorigin");
  }

  function setAbsoluteResource(element, attrName, absoluteUrl) {
    element.setAttribute(attrName, absoluteUrl);
  }

  function rewriteUrlAttribute(selector, attrName, kind) {
    for (const element of queryAll(selector)) {
      const rawValue = element.getAttribute(attrName);
      if (!shouldLocalizeAssets) {
        const absoluteUrl = makeAbsoluteResourceUrl(rawValue);
        if (absoluteUrl) {
          setAbsoluteResource(element, attrName, absoluteUrl);
        }
        continue;
      }

      const localPath = addResource(rawValue, kind);
      if (localPath) {
        setLocalResource(element, attrName, localPath);
      }
    }
  }

  function rewriteSrcsetAttribute(selector, attrName, kind) {
    for (const element of queryAll(selector)) {
      const rawValue = element.getAttribute(attrName);
      const rewritten = shouldLocalizeAssets
        ? rewriteSrcset(rawValue, kind)
        : makeAbsoluteSrcset(rawValue);
      if (rewritten && rewritten !== rawValue) {
        element.setAttribute(attrName, rewritten);
        if (shouldLocalizeAssets) {
          element.removeAttribute("integrity");
          element.removeAttribute("crossorigin");
        }
      }
    }
  }

  function rewriteSrcset(srcset, kind) {
    if (!srcset) {
      return srcset;
    }

    return srcset.split(",").map((entry) => {
      const trimmedEntry = entry.trim();
      if (!trimmedEntry) {
        return trimmedEntry;
      }

      const parts = trimmedEntry.split(/\s+/);
      const urlPart = parts.shift();
      const localPath = addResource(urlPart, kind);
      if (!localPath) {
        return trimmedEntry;
      }

      return [localPath, ...parts].join(" ");
    }).join(", ");
  }

  function makeAbsoluteSrcset(srcset) {
    if (!srcset) {
      return srcset;
    }

    return srcset.split(",").map((entry) => {
      const trimmedEntry = entry.trim();
      if (!trimmedEntry) {
        return trimmedEntry;
      }

      const parts = trimmedEntry.split(/\s+/);
      const urlPart = parts.shift();
      const absoluteUrl = makeAbsoluteResourceUrl(urlPart);
      if (!absoluteUrl) {
        return trimmedEntry;
      }

      return [absoluteUrl, ...parts].join(" ");
    }).join(", ");
  }

  function rewriteInlineCss(cssText) {
    if (!cssText) {
      return cssText;
    }

    // Same pattern as createCssUrlPattern in html-capture.js: group 2 is a
    // quoted URL, group 3 an unquoted one, and no two parts of the pattern
    // overlap, so hostile CSS can't make it backtrack for minutes.
    return cssText.replace(/url\(\s*(?:(['"])([^'"()]+)\1|([^'"()\s]+))\s*\)/g, (match, _quote, quotedUrl, bareUrl) => {
      const rawUrl = quotedUrl || bareUrl;
      if (!shouldLocalizeAssets || !shouldRewriteEmbeddedCssAsAssets) {
        const absoluteUrl = makeAbsoluteResourceUrl(rawUrl);
        return absoluteUrl ? `url("${absoluteUrl}")` : match;
      }

      const localPath = addResource(rawUrl, "asset");
      return localPath ? `url("${localPath}")` : match;
    });
  }

  function makeAbsoluteDocumentUrl(rawUrl) {
    if (shouldSkipUrl(rawUrl)) {
      return rawUrl;
    }

    try {
      return new URL(rawUrl, baseUrl).href;
    } catch (_error) {
      return rawUrl;
    }
  }

  /**
   * Query the clone and every declarative shadow root template this serializer
   * added, so the rewriting passes also reach content saved from shadow DOM.
   *
   * @param {string} selector
   * @returns {Element[]}
   */
  function queryAll(selector) {
    const matches = Array.from(clone.querySelectorAll(selector));
    for (const content of shadowTemplateContents) {
      matches.push(...Array.from(content.querySelectorAll(selector)));
    }
    return matches;
  }

  /**
   * Run one fidelity step; a failure only skips that step, never the export.
   *
   * @param {() => void} step
   */
  function runFidelityStep(step) {
    try {
      step();
    } catch (_error) {
      // Best effort: keep the markup as it is.
    }
  }

  /**
   * @param {CSSStyleSheet | null | undefined} sheet
   * @returns {string | null}
   */
  function readSheetText(sheet) {
    if (!sheet) {
      return null;
    }

    try {
      const rules = sheet.cssRules;
      return Array.from(rules, (rule) => rule.cssText).join("\n");
    } catch (_error) {
      return null;
    }
  }

  /**
   * @param {string} text
   * @returns {number}
   */
  function countParsedRules(text) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      return sheet.cssRules.length;
    } catch (_error) {
      return -1;
    }
  }

  /**
   * A. CSS-in-JS libraries add rules with insertRule, which leaves the
   * <style> text empty or stale. Use the live rules when the text no longer
   * describes them; otherwise keep the text, which keeps rules cssText drops.
   */
  function copyScriptAddedStyles() {
    const originals = document.querySelectorAll("style");
    const clones = clone.querySelectorAll("style");
    if (originals.length !== clones.length) {
      return;
    }

    originals.forEach((original, index) => {
      runFidelityStep(() => {
        const sheet = /** @type {CSSStyleSheet | null} */ (/** @type {any} */ (original).sheet);
        if (!sheet) {
          return;
        }

        const liveRuleCount = sheet.cssRules.length;
        const text = original.textContent || "";
        const isStale = text.trim()
          ? countParsedRules(text) !== liveRuleCount
          : liveRuleCount > 0;
        if (!isStale) {
          return;
        }

        const liveText = readSheetText(sheet);
        if (liveText !== null) {
          clones[index].textContent = liveText;
        }
      });
    });
  }

  /**
   * B. Document-level adopted style sheets never appear in the DOM.
   */
  function copyAdoptedStyleSheets() {
    const sheets = /** @type {CSSStyleSheet[]} */ (/** @type {any} */ (document).adoptedStyleSheets || []);
    const head = clone.querySelector("head");
    if (!head) {
      return;
    }

    for (const sheet of sheets) {
      const text = readSheetText(sheet);
      if (!text) {
        continue;
      }

      const style = clone.ownerDocument.createElement("style");
      style.setAttribute("data-tabpack-adopted", "");
      const media = sheet.media && sheet.media.mediaText;
      if (media) {
        style.setAttribute("media", media);
      }
      style.textContent = text;
      head.appendChild(style);
    }
  }

  /**
   * Passwords, payment fields and one-time codes are never saved. A password
   * field whose "show password" toggle made it type="text" is still caught by
   * its current-password / new-password autocomplete token.
   *
   * @param {Element} element
   */
  function isSensitiveField(element) {
    const type = (element.getAttribute("type") || "").toLowerCase();
    const autocomplete = (element.getAttribute("autocomplete") || "").trim().toLowerCase();
    const tokens = autocomplete.split(/\s+/);
    return type === "password" ||
      tokens.some((token) => token.startsWith("cc-") ||
        token === "one-time-code" ||
        token === "current-password" ||
        token === "new-password");
  }

  /**
   * Some frameworks mirror a typed value into the `value` attribute, and the
   * clone copies attributes, so the property-only rule in copyFormState is
   * not enough: drop the attribute from every sensitive field in the clone,
   * including saved shadow DOM.
   */
  function scrubSensitiveFieldValues() {
    for (const input of queryAll("input")) {
      if (isSensitiveField(input)) {
        input.removeAttribute("value");
      }
    }
  }

  const NON_TEXT_INPUT_TYPES = new Set([
    "button", "checkbox", "file", "hidden", "image", "password", "radio", "reset", "submit"
  ]);

  /**
   * C. Typed values, checked boxes and chosen options are properties, not
   * attributes, so copy them onto the clone's attributes.
   */
  function copyFormState() {
    const originals = document.querySelectorAll("input, textarea, select");
    const clones = clone.querySelectorAll("input, textarea, select");
    if (originals.length !== clones.length) {
      return;
    }

    originals.forEach((original, index) => {
      runFidelityStep(() => {
        const target = clones[index];
        if (target.tagName !== original.tagName || isSensitiveField(original)) {
          return;
        }

        if (original instanceof HTMLInputElement) {
          const type = original.type.toLowerCase();
          if (type === "checkbox" || type === "radio") {
            target.toggleAttribute("checked", original.checked);
          } else if (!NON_TEXT_INPUT_TYPES.has(type)) {
            target.setAttribute("value", original.value);
          }
          return;
        }

        if (original instanceof HTMLTextAreaElement) {
          target.textContent = original.value;
          return;
        }

        if (original instanceof HTMLSelectElement) {
          const targetOptions = target.querySelectorAll("option");
          Array.from(original.options).forEach((option, optionIndex) => {
            const targetOption = targetOptions[optionIndex];
            if (targetOption) {
              targetOption.toggleAttribute("selected", option.selected);
            }
          });
        }
      });
    });
  }

  /**
   * D. Keep the public and system identifiers so old pages render in the
   * same mode. Doctype IDs have no escape syntax: quote with ' when the ID
   * contains ", and drop " when it contains both.
   *
   * @returns {string}
   */
  function buildDoctype() {
    const doctype = document.doctype;
    if (!doctype) {
      return "<!DOCTYPE html>";
    }

    const quote = (/** @type {string} */ value) => {
      if (!value.includes("\"")) {
        return `"${value}"`;
      }
      return value.includes("'") ? `"${value.replace(/"/g, "")}"` : `'${value}'`;
    };
    let text = `<!DOCTYPE ${doctype.name}`;
    if (doctype.publicId) {
      text += ` PUBLIC ${quote(doctype.publicId)}`;
      if (doctype.systemId) {
        text += ` ${quote(doctype.systemId)}`;
      }
    } else if (doctype.systemId) {
      text += ` SYSTEM ${quote(doctype.systemId)}`;
    }
    return `${text}>`;
  }

  /**
   * E. Canvas drawings save as images. A canvas drawn with cross-origin images
   * throws a SecurityError and stays a canvas.
   */
  function copyCanvasContent() {
    const originals = document.querySelectorAll("canvas");
    const clones = clone.querySelectorAll("canvas");
    if (originals.length !== clones.length) {
      return;
    }

    originals.forEach((original, index) => {
      runFidelityStep(() => {
        const dataUrl = original.toDataURL("image/png");
        if (!dataUrl || !dataUrl.startsWith("data:image/png")) {
          return;
        }

        const target = clones[index];
        const image = target.ownerDocument.createElement("img");
        image.setAttribute("src", dataUrl);
        image.setAttribute("width", String(original.width));
        image.setAttribute("height", String(original.height));
        for (const name of ["id", "class", "style", "title", "role", "aria-label", "aria-labelledby", "aria-describedby"]) {
          const value = target.getAttribute(name);
          if (value !== null) {
            image.setAttribute(name, value);
          }
        }
        image.setAttribute("alt", target.getAttribute("aria-label") || target.getAttribute("title") || "");
        target.replaceWith(image);
      });
    });
  }

  /**
   * F. Open shadow roots save as declarative shadow DOM
   * (<template shadowrootmode="open">), nested roots included.
   *
   * @param {Node} originalRoot
   * @param {Node} cloneRoot
   */
  function copyShadowRoots(originalRoot, cloneRoot) {
    const originalWalker = document.createTreeWalker(originalRoot, NodeFilter.SHOW_ELEMENT);
    const cloneWalker = clone.ownerDocument.createTreeWalker(cloneRoot, NodeFilter.SHOW_ELEMENT);
    /** @type {Array<[Element, Element]>} */
    const hosts = [];

    while (true) {
      const original = /** @type {Element | null} */ (originalWalker.nextNode());
      const target = /** @type {Element | null} */ (cloneWalker.nextNode());
      if (!original || !target) {
        break;
      }
      if (original.tagName !== target.tagName) {
        // The trees no longer line up; stop rather than attach roots to the
        // wrong elements.
        break;
      }
      if (original.shadowRoot) {
        hosts.push([original, target]);
      }
    }

    // Insert templates after the walk so they don't shift the clone walker.
    for (const [host, target] of hosts) {
      runFidelityStep(() => {
        const shadowRoot = /** @type {ShadowRoot} */ (host.shadowRoot);
        const template = /** @type {HTMLTemplateElement} */ (target.ownerDocument.createElement("template"));
        template.setAttribute("shadowrootmode", "open");
        template.innerHTML = shadowRoot.innerHTML;
        copyShadowRoots(shadowRoot, template.content);

        const adoptedSheets = /** @type {CSSStyleSheet[]} */ (/** @type {any} */ (shadowRoot).adoptedStyleSheets || []);
        const firstChild = template.content.firstChild;
        for (const sheet of adoptedSheets) {
          const text = readSheetText(sheet);
          if (text) {
            const style = target.ownerDocument.createElement("style");
            style.setAttribute("data-tabpack-adopted", "");
            style.textContent = text;
            template.content.insertBefore(style, firstChild);
          }
        }

        target.insertBefore(template, target.firstChild);
        shadowTemplateContents.push(template.content);
      });
    }
  }

  // Order matters: A and C pair elements by index before anything is added or
  // replaced; F walks the light DOM before E replaces canvases (and their
  // fallback children); B appends a <style> only after A has paired them.
  runFidelityStep(copyScriptAddedStyles);
  runFidelityStep(copyFormState);
  runFidelityStep(() => copyShadowRoots(document.documentElement, clone));
  runFidelityStep(copyCanvasContent);
  runFidelityStep(copyAdoptedStyleSheets);
  // Not a fidelity step: privacy. After F, so saved shadow DOM is covered.
  scrubSensitiveFieldValues();

  queryAll("base").forEach((element) => element.remove());

  rewriteUrlAttribute("img[src]", "src", "image");
  rewriteUrlAttribute("script[src]", "src", "script");
  rewriteUrlAttribute("video[src]", "src", "media");
  rewriteUrlAttribute("audio[src]", "src", "media");
  rewriteUrlAttribute("source[src]", "src", "media");
  rewriteUrlAttribute("track[src]", "src", "media");
  rewriteUrlAttribute("iframe[src]", "src", "frame");
  rewriteUrlAttribute("embed[src]", "src", "frame");
  rewriteUrlAttribute("object[data]", "data", "frame");
  rewriteUrlAttribute("input[type='image'][src]", "src", "image");
  rewriteUrlAttribute("[poster]", "poster", "image");
  rewriteSrcsetAttribute("img[srcset]", "srcset", "image");
  rewriteSrcsetAttribute("source[srcset]", "srcset", "image");

  for (const link of queryAll("link[href]")) {
    const rel = (link.getAttribute("rel") || "").toLowerCase();
    const asValue = (link.getAttribute("as") || "").toLowerCase();
    let kind = "";

    if (rel.includes("stylesheet")) {
      kind = "style";
    } else if (rel.includes("manifest")) {
      kind = "manifest";
    } else if (rel.includes("icon") || rel.includes("apple-touch-icon") || rel.includes("mask-icon")) {
      kind = "image";
    } else if (assetMode === "all" && (rel.includes("preload") || rel.includes("modulepreload") || rel.includes("prefetch"))) {
      kind = asValue === "style" ? "style" : asValue === "script" ? "script" : "asset";
    }

    if (kind) {
      if (!shouldLocalizeAssets) {
        const absoluteUrl = makeAbsoluteResourceUrl(link.getAttribute("href"));
        if (absoluteUrl) {
          setAbsoluteResource(link, "href", absoluteUrl);
        }
      } else {
        const localPath = addResource(link.getAttribute("href"), kind);
        if (localPath) {
          setLocalResource(link, "href", localPath);
        }
      }
    }
  }

  if (!shouldLocalizeAssets) {
    for (const link of queryAll("link[href]")) {
      const absoluteUrl = makeAbsoluteResourceUrl(link.getAttribute("href"));
      if (absoluteUrl) {
        setAbsoluteResource(link, "href", absoluteUrl);
      }
    }
  }

  for (const element of queryAll("[style]")) {
    const rawStyle = element.getAttribute("style");
    const rewrittenStyle = rewriteInlineCss(rawStyle);
    if (rewrittenStyle !== rawStyle) {
      element.setAttribute("style", rewrittenStyle);
    }
  }

  for (const styleElement of queryAll("style")) {
    styleElement.textContent = rewriteInlineCss(styleElement.textContent || "");
  }

  for (const anchor of queryAll("a[href], area[href]")) {
    anchor.setAttribute("href", makeAbsoluteDocumentUrl(anchor.getAttribute("href")));
  }

  for (const form of queryAll("form[action]")) {
    form.setAttribute("action", makeAbsoluteDocumentUrl(form.getAttribute("action")));
  }

  let doctype = "<!DOCTYPE html>";
  runFidelityStep(() => {
    doctype = buildDoctype();
  });
  const escapedSource = sourceUrl.replace(/--/g, "- -");
  const html = `${doctype}\n<!-- saved from url=(${sourceUrl.length})${escapedSource} -->\n${clone.outerHTML}\n`;

  return {
    title: document.title || sourceUrl,
    url: sourceUrl,
    html,
    resources: Array.from(resourcesByUrl.values())
  };
}
