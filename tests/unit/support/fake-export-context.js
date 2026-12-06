// @ts-check
/**
 * Test-only `TabPackExportContext` built from the real extension modules.
 *
 * The extension scripts are plain IIFEs that publish globals, so they are
 * loaded once here in the same order as `export/export.html`. Browser APIs,
 * the renderer and the DOM elements the writer reads are small recording stubs
 * that each test can reconfigure. `createFakeContext()` mirrors the wiring in
 * `export/export.js`; `makePlan()` and `makeResult()` mirror the plan and
 * result objects that file builds.
 *
 * `installFetch()` replaces `globalThis.fetch` with a URL-to-response map and
 * records every call, so capture tests run without a network.
 */
import { createFakeFileSystem } from "./fake-file-system.js";

const anyGlobal = /** @type {any} */ (globalThis);

// The writer calls window.setTimeout (for example to revoke blob URLs later).
// Unref those timers so a pending one never keeps the test process alive.
anyGlobal.window = anyGlobal.window || Object.assign(Object.create(globalThis), {
  setTimeout(/** @type {(...args: any[]) => void} */ callback, /** @type {number=} */ ms, /** @type {any[]} */ ...args) {
    const timer = setTimeout(callback, ms, ...args);
    timer.unref();
    return timer;
  }
});
anyGlobal.chrome = anyGlobal.chrome || {
  scripting: {
    executeScript() {
      throw new Error("Tests must use context.browserApi.executeScript.");
    }
  },
  runtime: {}
};
// package.json sets "type": "module", so page-serializer.js would load as a
// module and not define a global. The capture tests stub executeScript, so the
// injected function itself is never run in Node.
anyGlobal.serializeCompleteHtmlInPage = anyGlobal.serializeCompleteHtmlInPage || function serializeCompleteHtmlInPageStub() {
  throw new Error("The serializer only runs inside a page.");
};

await import(new URL("../../../extension/shared/constants.js", import.meta.url).href);
await import(new URL("../../../extension/shared/export-helpers.js", import.meta.url).href);
await import(new URL("../../../extension/export/html-capture.js", import.meta.url).href);
await import(new URL("../../../extension/export/export-writer.js", import.meta.url).href);

export const constants = anyGlobal.TabPackConstants;
export const ExportHelpers = anyGlobal.TabPackExportHelpers;
export const ROOT = constants.ROOT_FOLDER_NAME;

/**
 * A function that records its calls and delegates to a replaceable `impl`.
 * @param {(...args: any[]) => any} impl
 */
export function recorder(impl) {
  /** @type {any} */
  const fn = (...args) => {
    fn.calls.push(args);
    return fn.impl(...args);
  };
  fn.calls = [];
  fn.impl = impl;
  return fn;
}

/**
 * Captured page returned by the stubbed serializer.
 * @param {{ html?: string, resources?: Array<{ url: string, fileName: string, kind: string }>, url?: string }} page
 */
export function capturedPage(page = {}) {
  return {
    title: "Page",
    url: page.url || "https://site.example/page.html",
    html: page.html || "<!DOCTYPE html>\n<html><head></head><body>Captured</body></html>\n",
    resources: page.resources || []
  };
}

/**
 * Build a context wired like export.js.
 *
 * @param {object} [overrides]
 * @param {string=} overrides.mode
 * @param {"uniquify" | "overwrite"=} overrides.conflictBehavior
 * @param {boolean=} overrides.createRootFolder
 * @param {boolean=} overrides.closeTabsAfterExport
 * @param {boolean=} overrides.exportReportCsv
 * @param {boolean=} overrides.downloadsFallback
 * @param {string=} overrides.filenameMode
 * @param {boolean=} overrides.preserveOriginalNumbers
 * @param {any=} overrides.directory  a FakeDirectoryHandle to use as the selected folder
 * @param {Record<number, any>=} overrides.pages  tabId -> captured page, or an Error to throw
 * @param {any=} overrides.htmlCapture  replace the real capture module (writer-only tests)
 * @param {Record<string, any>=} overrides.browserApi  replace individual browser API stubs
 * @param {Record<string, any>=} overrides.constants  override individual constants (such as limits)
 * @param {((filename: string) => "complete" | "interrupted" | "never")=} overrides.downloadOutcome
 */
export function createFakeContext(overrides = {}) {
  const logs = /** @type {Array<{ message: string, level: string }>} */ ([]);
  const pages = overrides.pages || {};
  let nextDownloadId = 1;

  const state = {
    selectedDirectoryHandle: overrides.directory || createFakeFileSystem(),
    selectedDirectoryWritable: true,
    exportPlan: null,
    skippedTabs: [],
    isExporting: true,
    stopRequested: false,
    exportAbortController: new AbortController(),
    preferencesLoaded: true,
    optionalHostPermissionsGranted: true,
    latestExportResult: null,
    rememberedDirectoryHandle: null
  };

  const elements = /** @type {any} */ ({
    conflictBehavior: { value: overrides.conflictBehavior || "uniquify" },
    createRootFolder: { checked: overrides.createRootFolder !== false },
    closeTabsAfterExport: { checked: Boolean(overrides.closeTabsAfterExport) },
    exportReportCsv: { checked: Boolean(overrides.exportReportCsv) },
    filenameMode: { value: overrides.filenameMode || "numbered" },
    preserveOriginalNumbers: { checked: Boolean(overrides.preserveOriginalNumbers) },
    successCount: { textContent: "0" },
    failureCount: { textContent: "0" }
  });

  const renderer = {
    logs,
    /** @param {string} message @param {string=} level */
    logMessage(message, level = "info") {
      logs.push({ message, level });
    },
    /** @param {any} element @param {number} value */
    setCounter(element, value) {
      element.textContent = String(value);
    },
    /** @param {any} result @param {number=} count */
    markExportItemsComplete(result, count = 1) {
      result.completedItems += count;
    },
    renderPreview() {},
    renderSkippedTabs() {},
    clearPreview() {},
    clearSkippedTabs() {},
    updateExportAvailability() {},
    updateScanCounters() {},
    resetCounters() {},
    setExportProgressIdle() {},
    resetExportProgress() {},
    finishExportProgress() {}
  };

  /** @type {Map<number, string>} download ID -> filename */
  const downloadNames = new Map();
  const downloadOutcome = overrides.downloadOutcome || (() => "complete");

  const browserApi = {
    download: recorder(async (/** @type {any} */ options) => {
      const downloadId = nextDownloadId++;
      downloadNames.set(downloadId, options.filename);
      return downloadId;
    }),
    // Outcome per filename: "complete", "interrupted", or "never" (only an
    // abort signal ends the wait).
    waitForDownloadComplete: recorder((/** @type {number} */ downloadId, /** @type {any} */ options = {}) => {
      const outcome = downloadOutcome(downloadNames.get(downloadId) || "");
      return new Promise((resolve, reject) => {
        const signal = options.signal;
        if (signal) {
          signal.addEventListener("abort", () => {
            const error = new Error("Export stopped by user.");
            error.name = "AbortError";
            reject(error);
          }, { once: true });
        }
        if (outcome === "complete") {
          resolve(undefined);
        } else if (outcome === "interrupted") {
          reject(new Error("Download interrupted: FILE_NO_SPACE"));
        }
      });
    }),
    // Every tab still shows the site makeTabs gave it, unless a test says otherwise.
    getTab: recorder(async (/** @type {number} */ tabId) => ({ id: tabId, url: "https://site.example/" })),
    removeTab: recorder(async () => undefined),
    executeScript: recorder(async (/** @type {any} */ options) => {
      const tabId = options && options.target ? options.target.tabId : undefined;
      const page = pages[tabId];
      if (page instanceof Error) {
        throw page;
      }
      if (typeof page === "function") {
        return [{ result: await page(options) }];
      }
      return [{ result: page || capturedPage() }];
    }),
    saveAsMHTML: recorder(async () => new Blob(["MHTML"], { type: "multipart/related" })),
    permissionsContains: recorder(async () => true),
    permissionsRequest: recorder(async () => true),
    ...(overrides.browserApi || {})
  };

  function getSelectedMode() {
    return overrides.mode || constants.HTML_RELEVANT_ASSETS_MODE;
  }

  function isDownloadsFallbackSelected() {
    return Boolean(overrides.downloadsFallback);
  }

  function getPathOptions() {
    return {
      mode: getSelectedMode(),
      filenameMode: elements.filenameMode.value,
      preserveOriginalNumbers: elements.preserveOriginalNumbers.checked,
      rootFolderName: ROOT,
      createRootFolder: elements.createRootFolder.checked,
      downloadsFallback: isDownloadsFallbackSelected(),
      noGroupId: -1
    };
  }

  function throwIfExportStopped() {
    if (!state.stopRequested) {
      return;
    }
    const error = new Error("Export stopped by user.");
    error.name = "AbortError";
    throw error;
  }

  /** @param {any} error */
  function getErrorMessage(error) {
    if (!error) {
      return "Unknown error";
    }
    return error.message || String(error);
  }

  /** @param {any} error */
  function isExportStopError(error) {
    return Boolean(state.stopRequested && error && (
      error.name === "AbortError" ||
      /aborted|cancel|stopped/i.test(getErrorMessage(error))
    ));
  }

  /** @type {any} */
  const context = {
    constants: overrides.constants ? { ...constants, ...overrides.constants } : constants,
    browserApi,
    ExportHelpers,
    state,
    elements,
    logs,
    getPathOptions,
    getSelectedMode,
    isDownloadsFallbackSelected,
    shouldExportCsvReport: () => Boolean(elements.exportReportCsv.checked),
    getCsvSelectedRowCount: (/** @type {any} */ plan) => ExportHelpers.getSelectedCsvRowCount(plan),
    throwIfExportStopped,
    isExportStopError,
    getErrorMessage,
    isUserCancellation: (/** @type {any} */ error) => Boolean(error && error.name === "AbortError"),
    refreshPlanDisplay() {},
    applyModeAndPaths: (/** @type {any} */ plan) => ExportHelpers.applyModeAndPaths(plan, getPathOptions()),
    saveExportPreferences() {},
    hasRetryableFailedTabs: () => false,
    renderer,
    destination: null,
    htmlCapture: null,
    writer: null
  };

  context.htmlCapture = overrides.htmlCapture || anyGlobal.TabPackHtmlCapture.create(context);
  context.writer = anyGlobal.TabPackExportWriter.create(context);
  return context;
}

/**
 * Tabs for `makePlan`: `groups` maps a group title to page titles.
 * @param {Record<string, string[]>} groups
 */
export function makeTabs(groups) {
  const tabs = [];
  const metadata = new Map();
  let tabId = 1;
  let index = 0;
  let groupId = 100;
  for (const [title, pageTitles] of Object.entries(groups)) {
    metadata.set(groupId, { id: groupId, title });
    for (const pageTitle of pageTitles) {
      tabs.push({
        id: tabId,
        groupId,
        index,
        title: pageTitle,
        url: `https://site.example/${encodeURIComponent(pageTitle)}`
      });
      tabId += 1;
      index += 1;
    }
    groupId += 1;
  }
  return { tabs, metadata };
}

/**
 * Build a plan through the real planner, using the context's path options.
 * @param {any} context
 * @param {{ groups?: Record<string, string[]>, selectedKeys?: Iterable<string> }=} options
 */
export function makePlan(context, options = {}) {
  const { tabs, metadata } = makeTabs(options.groups || { Research: ["One", "Two", "Three"] });
  return ExportHelpers.buildExportPlanFromTabs(tabs, metadata, {
    ...context.getPathOptions(),
    generatedAt: "2026-12-05T00:00:00.000Z",
    selectedKeys: options.selectedKeys
  });
}

/**
 * A result object shaped like the one `runExport` builds.
 * @param {any=} plan
 */
export function makeResult(plan) {
  return {
    exportedAt: "2026-12-05T00:00:00.000Z",
    success: 0,
    failure: 0,
    assetWarnings: 0,
    completedItems: 0,
    totalItems: plan ? plan.totalSelectedTabs : 0,
    progressUnit: "item",
    pageResults: []
  };
}

/**
 * @typedef {object} FakeResponseSpec
 * @property {string | Blob=} body
 * @property {number=} status
 * @property {Record<string, string>=} headers
 * @property {number=} delayMs
 * @property {string=} redirectTo  answer with a redirect to this URL
 */

/**
 * Replace `globalThis.fetch` with a URL map. Values can be a body string, a
 * `FakeResponseSpec`, an Error (the fetch rejects), or a function returning
 * any of those. Unknown URLs get a 404. Returns `{ calls, restore }`.
 *
 * Redirects (`redirectTo`) follow the fetch rules: with `redirect: "manual"`
 * the result is an opaque redirect; otherwise the target is requested too
 * (recorded in `calls` with the same init) and the response has `redirected`
 * and `url` set.
 *
 * @param {Record<string, string | FakeResponseSpec | Error | ((url: string, init: any) => any)>} routes
 */
export function installFetch(routes) {
  const originalFetch = globalThis.fetch;
  /** @type {Array<{ url: string, init: any }>} */
  const calls = [];
  let inFlight = 0;
  const stats = { maxInFlight: 0 };

  /** @param {string} url @param {any} init @returns {Promise<FakeResponseSpec>} */
  async function resolveSpec(url, init) {
    /** @type {any} */
    let route = Object.prototype.hasOwnProperty.call(routes, url) ? routes[url] : undefined;
    if (typeof route === "function") {
      route = await route(url, init);
    }
    if (route instanceof Error) {
      throw route;
    }
    return route === undefined
      ? { body: "Not found", status: 404 }
      : typeof route === "string" ? { body: route } : route;
  }

  anyGlobal.fetch = async (/** @type {any} */ input, /** @type {any} */ init = {}) => {
    let url = String(input);
    calls.push({ url, init });
    inFlight += 1;
    stats.maxInFlight = Math.max(stats.maxInFlight, inFlight);
    try {
      let spec = await resolveSpec(url, init);
      let redirected = false;
      for (let hops = 0; spec.redirectTo; hops += 1) {
        if (init && init.redirect === "manual") {
          return { type: "opaqueredirect", ok: false, status: 0, statusText: "", redirected: false, url: "", headers: new Headers(), body: null };
        }
        if (hops > 5) {
          throw new TypeError("Failed to fetch (too many redirects)");
        }
        url = spec.redirectTo;
        calls.push({ url, init });
        redirected = true;
        spec = await resolveSpec(url, init);
      }
      if (spec.delayMs) {
        await delay(spec.delayMs, init && init.signal);
      }
      if (init && init.signal && init.signal.aborted) {
        throw new DOMException("The operation was aborted.", "AbortError");
      }
      const response = new Response(spec.body ?? "", {
        status: spec.status || 200,
        headers: spec.headers || {}
      });
      Object.defineProperty(response, "url", { value: url });
      Object.defineProperty(response, "redirected", { value: redirected });
      return response;
    } finally {
      inFlight -= 1;
    }
  };

  return {
    calls,
    stats,
    restore() {
      anyGlobal.fetch = originalFetch;
    }
  };
}

/**
 * @param {number} ms
 * @param {AbortSignal=} signal
 */
export function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("The operation was aborted.", "AbortError"));
      }, { once: true });
    }
  });
}

/**
 * Reject when `promise` takes longer than `ms`, so a hang fails the test
 * instead of stalling the whole run.
 * @template T
 * @param {Promise<T>} promise
 * @param {number=} ms
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms = 2000) {
  /** @type {any} */
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    })
  ]);
}
