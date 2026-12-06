// @ts-check
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { createFakeFileSystem } from "./support/fake-file-system.js";
import {
  capturedPage,
  constants,
  ExportHelpers,
  createFakeContext,
  installFetch,
  makePlan,
  makeResult,
  withTimeout
} from "./support/fake-export-context.js";

/** @type {Array<() => void>} */
const cleanups = [];
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()();
  }
});

/** @param {Parameters<typeof installFetch>[0]} routes */
function useFetch(routes) {
  const fake = installFetch(routes);
  cleanups.push(fake.restore);
  return fake;
}

/** A page with one image, as the serializer returns it in relevant mode. */
function pageWithImage(assetFolderName = "1_files") {
  return capturedPage({
    html: `<!DOCTYPE html>\n<html><head></head><body><img src="./${assetFolderName}/logo.png"></body></html>\n`,
    resources: [{ url: "https://site.example/logo.png", fileName: "logo.png", kind: "image" }]
  });
}

test("relevant-assets export writes TabPack/<group>/<n>.html plus its _files folder", async () => {
  useFetch({ "https://site.example/logo.png": { body: "PNG", headers: { "content-type": "image/png" } } });
  const context = createFakeContext({
    mode: constants.HTML_RELEVANT_ASSETS_MODE,
    pages: { 1: pageWithImage("1_files"), 2: pageWithImage("2_files") }
  });
  const plan = makePlan(context, { groups: { Research: ["One", "Two"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  const directory = context.state.selectedDirectoryHandle;
  assert.deepEqual(directory.tree(), [
    "TabPack/",
    "TabPack/Research/",
    "TabPack/Research/1.html",
    "TabPack/Research/1_files/",
    "TabPack/Research/1_files/logo.png",
    "TabPack/Research/2.html",
    "TabPack/Research/2_files/",
    "TabPack/Research/2_files/logo.png"
  ]);
  assert.equal(await directory.readText("TabPack/Research/1_files/logo.png"), "PNG");
  assert.match(await directory.readText("TabPack/Research/1.html"), /Original title: One/);
  assert.equal(result.success, 2);
  assert.equal(result.failure, 0);
  assert.equal(result.completedItems, 2);
  assert.deepEqual(result.pageResults.map((page) => [page.status, page.finalRelativePath, page.finalAssetFolderPath]), [
    ["saved", "TabPack/Research/1.html", "TabPack/Research/1_files/"],
    ["saved", "TabPack/Research/2.html", "TabPack/Research/2_files/"]
  ]);
});

test("uniquify keeps an existing 1.html and writes the pair as 1 (1).html and 1 (1)_files", async () => {
  useFetch({ "https://site.example/logo.png": "PNG" });
  const directory = await createFakeFileSystem().seed({ "TabPack/Research/1.html": "OLD" });
  const context = createFakeContext({
    directory,
    conflictBehavior: "uniquify",
    pages: { 1: pageWithImage("1 (1)_files") }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(await directory.readText("TabPack/Research/1.html"), "OLD");
  assert.ok(directory.lookup("TabPack/Research/1 (1).html"));
  assert.ok(directory.lookup("TabPack/Research/1 (1)_files/logo.png"));
  assert.equal(result.pageResults[0].finalRelativePath, "TabPack/Research/1 (1).html");
  assert.equal(context.browserApi.executeScript.calls[0][0].args[0].assetFolderName, "1 (1)_files");
});

test("overwrite replaces an existing 1.html and its asset folder", async () => {
  useFetch({ "https://site.example/logo.png": "NEW-PNG" });
  const directory = await createFakeFileSystem().seed({
    "TabPack/Research/1.html": "OLD",
    "TabPack/Research/1_files/old.png": "OLD-PNG"
  });
  const context = createFakeContext({ directory, conflictBehavior: "overwrite", pages: { 1: pageWithImage() } });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.notEqual(await directory.readText("TabPack/Research/1.html"), "OLD");
  assert.equal(directory.lookup("TabPack/Research/1_files/old.png"), undefined);
  assert.equal(await directory.readText("TabPack/Research/1_files/logo.png"), "NEW-PNG");
});

test("overwrite with a failed capture keeps the previous export", async () => {
  const directory = await createFakeFileSystem().seed({
    "TabPack/Research/1.html": "OLD",
    "TabPack/Research/1_files/old.png": "OLD-PNG"
  });
  const context = createFakeContext({
    directory,
    conflictBehavior: "overwrite",
    pages: { 1: new Error("Cannot access contents of the page.") }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(result.failure, 1);
  assert.equal(result.pageResults[0].status, "failed");
  assert.equal(await directory.readText("TabPack/Research/1.html"), "OLD");
  assert.equal(await directory.readText("TabPack/Research/1_files/old.png"), "OLD-PNG");
  assert.deepEqual(directory.removeLog, []);
});

test("overwrite in html mode with a failed capture keeps the previous 1.html", async () => {
  const directory = await createFakeFileSystem().seed({ "TabPack/Research/1.html": "OLD" });
  const context = createFakeContext({
    directory,
    mode: constants.HTML_PAGE_MODE,
    conflictBehavior: "overwrite",
    pages: { 1: new Error("The tab was closed.") }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(result.failure, 1);
  assert.equal(await directory.readText("TabPack/Research/1.html"), "OLD");
});

test("overwrite deletes nothing when Stop is requested between capture and write", async () => {
  const directory = await createFakeFileSystem().seed({
    "TabPack/Research/1.html": "OLD",
    "TabPack/Research/1_files/old.png": "OLD-PNG"
  });
  /** @type {any} */
  let context;
  context = createFakeContext({
    directory,
    conflictBehavior: "overwrite",
    pages: {
      1: () => {
        // The capture itself succeeds; Stop arrives right after it.
        context.state.stopRequested = true;
        return capturedPage();
      }
    }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });

  await assert.rejects(
    context.writer.exportWithFileSystemAccess(plan, makeResult(plan), { includeCsvReport: false }),
    { name: "AbortError" }
  );

  assert.deepEqual(directory.removeLog, []);
  assert.equal(await directory.readText("TabPack/Research/1.html"), "OLD");
  assert.equal(await directory.readText("TabPack/Research/1_files/old.png"), "OLD-PNG");
});

test("overwrite in MHTML mode replaces the file only after the archive is created", async () => {
  const directory = await createFakeFileSystem().seed({ "TabPack/Research/1.mhtml": "OLD" });
  const failing = createFakeContext({
    directory,
    mode: constants.MHTML_MODE,
    conflictBehavior: "overwrite",
    browserApi: { saveAsMHTML: async () => { throw new Error("Capture failed"); } }
  });
  const plan = makePlan(failing, { groups: { Research: ["One"] } });
  await failing.writer.exportWithFileSystemAccess(plan, makeResult(plan), { includeCsvReport: false });
  assert.equal(await directory.readText("TabPack/Research/1.mhtml"), "OLD");

  const working = createFakeContext({ directory, mode: constants.MHTML_MODE, conflictBehavior: "overwrite" });
  await working.writer.exportWithFileSystemAccess(makePlan(working, { groups: { Research: ["One"] } }), makeResult(plan), { includeCsvReport: false });
  assert.equal(await directory.readText("TabPack/Research/1.mhtml"), "MHTML");
});

test("a group folder that cannot be opened fails its files and the export continues", async () => {
  const directory = createFakeFileSystem({ failDirectory: "Blocked" });
  const context = createFakeContext({ directory, mode: constants.HTML_PAGE_MODE });
  const plan = makePlan(context, { groups: { Blocked: ["A", "B"], Open: ["C"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(result.failure, 2);
  assert.equal(result.success, 1);
  assert.deepEqual(result.pageResults.map((page) => page.status), ["failed", "failed", "saved"]);
  assert.match(result.pageResults[0].error, /Could not create\/open folder Blocked/);
  assert.deepEqual(directory.tree(), ["TabPack/", "TabPack/Open/", "TabPack/Open/1.html"]);
});

test("Downloads fallback queues TabPack/<group>/<file> with the matching conflictAction", async () => {
  useFetch({ "https://site.example/logo.png": "PNG" });
  const context = createFakeContext({
    downloadsFallback: true,
    conflictBehavior: "overwrite",
    pages: { 1: pageWithImage() }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithDownloadsFallback(plan, result, { includeCsvReport: false });

  const downloads = context.browserApi.download.calls.map((/** @type {any[]} */ call) => [call[0].filename, call[0].conflictAction]);
  assert.deepEqual(downloads, [
    ["TabPack/Research/1.html", "overwrite"],
    ["TabPack/Research/1_files/logo.png", "overwrite"]
  ]);
  assert.equal(result.pageResults[0].status, "queued");
});

test("MHTML mode saves through pageCapture into the group folder", async () => {
  const context = createFakeContext({ mode: constants.MHTML_MODE });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(await context.state.selectedDirectoryHandle.readText("TabPack/Research/1.mhtml"), "MHTML");
  assert.equal(result.success, 1);
});

test("the CSV report is written at the export root", async () => {
  const context = createFakeContext({ mode: constants.HTML_PAGE_MODE, exportReportCsv: true });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: true });

  const csv = await context.state.selectedDirectoryHandle.readText("TabPack/tab-groups.csv");
  assert.match(csv, /"TabPack\/Research\/1.html"/);
  assert.equal(result.success, 2);
});

test("stop requested mid-export throws AbortError and leaves later files unwritten", async () => {
  /** @type {any} */
  let context;
  context = createFakeContext({
    mode: constants.HTML_PAGE_MODE,
    pages: {
      2: () => {
        context.state.stopRequested = true;
        return capturedPage();
      }
    }
  });
  const plan = makePlan(context, { groups: { Research: ["One", "Two", "Three"] } });
  const result = makeResult(plan);

  await assert.rejects(
    context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false }),
    { name: "AbortError" }
  );

  assert.deepEqual(context.state.selectedDirectoryHandle.tree(), [
    "TabPack/",
    "TabPack/Research/",
    "TabPack/Research/1.html"
  ]);
  assert.equal(result.success, 1);
});

test("close tabs after export closes the source tab after a selected-folder save", async () => {
  const context = createFakeContext({ mode: constants.HTML_PAGE_MODE, closeTabsAfterExport: true });
  const plan = makePlan(context, { groups: { Research: ["One"] } });

  await context.writer.exportWithFileSystemAccess(plan, makeResult(plan), { includeCsvReport: false });

  assert.deepEqual(context.browserApi.removeTab.calls, [[1]]);
});

test("Downloads fallback with closing on keeps the tab when the download is interrupted", async () => {
  const context = createFakeContext({
    mode: constants.HTML_PAGE_MODE,
    downloadsFallback: true,
    closeTabsAfterExport: true,
    downloadOutcome: () => "interrupted"
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithDownloadsFallback(plan, result, { includeCsvReport: false });

  assert.deepEqual(context.browserApi.removeTab.calls, []);
  assert.equal(result.failure, 1);
  assert.equal(result.pageResults[0].status, "failed");
  assert.match(result.pageResults[0].error, /Download interrupted/);
});

test("Downloads fallback with closing on closes the tab once the download completes", async () => {
  const context = createFakeContext({
    mode: constants.HTML_PAGE_MODE,
    downloadsFallback: true,
    closeTabsAfterExport: true
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithDownloadsFallback(plan, result, { includeCsvReport: false });

  assert.deepEqual(context.browserApi.waitForDownloadComplete.calls.map((/** @type {any[]} */ call) => call[0]), [1]);
  assert.deepEqual(context.browserApi.removeTab.calls, [[1]]);
  assert.equal(result.pageResults[0].status, "saved");
});

test("Downloads fallback: an interrupted asset download is a warning and keeps the tab open", async () => {
  useFetch({ "https://site.example/logo.png": "PNG" });
  const context = createFakeContext({
    downloadsFallback: true,
    closeTabsAfterExport: true,
    pages: { 1: pageWithImage() },
    downloadOutcome: (filename) => (filename.endsWith("logo.png") ? "interrupted" : "complete")
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithDownloadsFallback(plan, result, { includeCsvReport: false });

  assert.equal(result.success, 1);
  assert.equal(result.pageResults[0].status, "saved");
  assert.equal(result.pageResults[0].assetWarnings, 1);
  assert.deepEqual(context.browserApi.removeTab.calls, []);
  assert.ok(context.logs.some((/** @type {any} */ log) => /Kept tab open for TabPack\/Research\/1\.html: 1 asset\(s\) could not be saved\./.test(log.message)));
});

test("selected-folder export keeps the tab open when assets failed", async () => {
  useFetch({});
  const context = createFakeContext({
    closeTabsAfterExport: true,
    pages: {
      1: capturedPage({
        resources: [
          { url: "https://site.example/a.png", fileName: "a.png", kind: "image" },
          { url: "https://site.example/b.png", fileName: "b.png", kind: "image" }
        ]
      })
    }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(result.pageResults[0].status, "saved");
  assert.deepEqual(context.browserApi.removeTab.calls, []);
  assert.ok(context.logs.some((/** @type {any} */ log) => log.message === "Kept tab open for TabPack/Research/1.html: 2 asset(s) could not be saved."));
});

test("Downloads fallback with closing off never waits on downloads", async () => {
  const context = createFakeContext({
    mode: constants.HTML_PAGE_MODE,
    downloadsFallback: true,
    closeTabsAfterExport: false,
    downloadOutcome: () => "never"
  });
  const plan = makePlan(context, { groups: { Research: ["One", "Two"] } });
  const result = makeResult(plan);

  await withTimeout(context.writer.exportWithDownloadsFallback(plan, result, { includeCsvReport: false }));

  assert.equal(context.browserApi.waitForDownloadComplete.calls.length, 0);
  assert.deepEqual(result.pageResults.map((page) => page.status), ["queued", "queued"]);
});

test("Stop while waiting for a download aborts the wait", async () => {
  /** @type {any} */
  let context;
  context = createFakeContext({
    mode: constants.MHTML_MODE,
    downloadsFallback: true,
    closeTabsAfterExport: true,
    downloadOutcome: () => "never"
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const exportPromise = context.writer.exportWithDownloadsFallback(plan, makeResult(plan), { includeCsvReport: false });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(context.browserApi.waitForDownloadComplete.calls.length, 1);

  context.state.stopRequested = true;
  context.state.exportAbortController.abort();

  await assert.rejects(withTimeout(exportPromise), { name: "AbortError" });
  assert.deepEqual(context.browserApi.removeTab.calls, []);
});

/**
 * Run an export, then build the retry plan the way export.js does: from a
 * snapshot of the plan that ran, selecting only its failed tabs.
 * @param {any} context
 * @param {any} plan
 */
async function runAndBuildRetryPlan(context, plan) {
  const snapshot = ExportHelpers.clonePlainData(plan);
  const result = makeResult(plan);
  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });
  const failedKeys = result.pageResults.filter((page) => page.status === "failed").map((page) => page.selectionKey);
  return { result, retryPlan: ExportHelpers.selectFilesKeepingPaths(snapshot, failedKeys) };
}

test("retry in overwrite mode writes only the failed page, to its original path", async () => {
  useFetch({ "https://site.example/logo.png": "PNG" });
  const directory = createFakeFileSystem();
  const firstRun = createFakeContext({
    directory,
    conflictBehavior: "overwrite",
    pages: { 1: pageWithImage("1_files"), 2: pageWithImage("2_files"), 3: new Error("Tab was busy") }
  });
  const plan = makePlan(firstRun, { groups: { Research: ["One", "Two", "Three"] } });
  const { result, retryPlan } = await runAndBuildRetryPlan(firstRun, plan);
  assert.equal(result.failure, 1);
  const pageOne = await directory.readText("TabPack/Research/1.html");
  const pageTwo = await directory.readText("TabPack/Research/2.html");

  const retry = createFakeContext({ directory, conflictBehavior: "overwrite", pages: { 3: pageWithImage("3_files") } });
  const retryResult = makeResult(retryPlan);
  await retry.writer.exportWithFileSystemAccess(retryPlan, retryResult, { includeCsvReport: false });

  assert.equal(await directory.readText("TabPack/Research/1.html"), pageOne);
  assert.equal(await directory.readText("TabPack/Research/2.html"), pageTwo);
  assert.ok(directory.lookup("TabPack/Research/1_files/logo.png"));
  assert.match(await directory.readText("TabPack/Research/3.html"), /Original title: Three/);
  assert.ok(directory.lookup("TabPack/Research/3_files/logo.png"));
  assert.deepEqual(retry.browserApi.executeScript.calls.map((/** @type {any[]} */ call) => call[0].target.tabId), [3]);
  assert.equal(retryResult.pageResults[0].finalRelativePath, "TabPack/Research/3.html");
});

test("retry keeps the run's root-folder setting even if the checkbox changed", async () => {
  const directory = createFakeFileSystem();
  const firstRun = createFakeContext({
    directory,
    mode: constants.HTML_PAGE_MODE,
    createRootFolder: true,
    pages: { 2: new Error("Tab was busy") }
  });
  const plan = makePlan(firstRun, { groups: { Research: ["One", "Two"] } });
  const { retryPlan } = await runAndBuildRetryPlan(firstRun, plan);

  // The user unticks "Create TabPack folder" before retrying.
  const retry = createFakeContext({ directory, mode: constants.HTML_PAGE_MODE, createRootFolder: false });
  const retryResult = makeResult(retryPlan);
  await retry.writer.exportWithFileSystemAccess(retryPlan, retryResult, { includeCsvReport: false });

  assert.deepEqual(directory.tree(), [
    "TabPack/",
    "TabPack/Research/",
    "TabPack/Research/1.html",
    "TabPack/Research/2.html"
  ]);
  assert.equal(retryResult.pageResults[0].finalRelativePath, "TabPack/Research/2.html");
});

test("the writer takes the root folder from the plan, not the live checkbox", async () => {
  const directory = createFakeFileSystem();
  const context = createFakeContext({ directory, mode: constants.HTML_PAGE_MODE, createRootFolder: false });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  context.elements.createRootFolder.checked = true;

  const result = makeResult(plan);
  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.deepEqual(directory.tree(), ["Research/", "Research/1.html"]);
  assert.equal(result.pageResults[0].finalRelativePath, "Research/1.html");
});

test("a tab that moved to another site since the scan is failed, not captured or closed", async () => {
  const context = createFakeContext({
    mode: constants.HTML_PAGE_MODE,
    closeTabsAfterExport: true,
    browserApi: {
      getTab: async (/** @type {number} */ tabId) => ({ id: tabId, url: "https://other.example/inbox" })
    }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(result.failure, 1);
  assert.equal(result.pageResults[0].status, "failed");
  assert.match(result.pageResults[0].error, /no longer shows https:\/\/site\.example \(it now shows https:\/\/other\.example\)\. Scan again/);
  assert.equal(context.browserApi.executeScript.calls.length, 0);
  assert.deepEqual(context.browserApi.removeTab.calls, []);
});

test("an MHTML Downloads fallback export skips a tab that was closed or left the web", async () => {
  const context = createFakeContext({
    mode: constants.MHTML_MODE,
    downloadsFallback: true,
    browserApi: {
      getTab: async (/** @type {number} */ tabId) => (tabId === 1 ? { id: 1, url: "chrome://settings/" } : Promise.reject(new Error("No tab with id: 2")))
    }
  });
  const plan = makePlan(context, { groups: { Research: ["One", "Two"] } });
  const result = makeResult(plan);

  await context.writer.exportWithDownloadsFallback(plan, result, { includeCsvReport: false });

  assert.equal(result.failure, 2);
  assert.equal(context.browserApi.saveAsMHTML.calls.length, 0);
  assert.equal(context.browserApi.download.calls.length, 0);
});

test("a tab that moves to another site while it is being saved is kept open", async () => {
  let checks = 0;
  const context = createFakeContext({
    mode: constants.HTML_PAGE_MODE,
    closeTabsAfterExport: true,
    browserApi: {
      getTab: async (/** @type {number} */ tabId) => {
        checks += 1;
        return { id: tabId, url: checks === 1 ? "https://site.example/One" : "https://other.example/" };
      }
    }
  });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const result = makeResult(plan);

  await context.writer.exportWithFileSystemAccess(plan, result, { includeCsvReport: false });

  assert.equal(result.success, 1);
  assert.deepEqual(context.browserApi.removeTab.calls, []);
  assert.ok(context.logs.some((/** @type {any} */ log) => log.level === "warning" && /Kept tab 1 open: The tab no longer shows/.test(log.message)));
});
