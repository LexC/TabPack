// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

const anyGlobal = /** @type {any} */ (globalThis);
anyGlobal.chrome = anyGlobal.chrome || { runtime: {} };
await import(new URL("../../extension/shared/browser-api.js", import.meta.url).href);
const browserApi = anyGlobal.TabPackBrowserApi;

/**
 * Minimal chrome.downloads: `search` answers from `items`, and `emit` fires
 * onChanged to the registered listeners.
 * @param {Array<{ id: number, state: string, error?: string }>} items
 */
function installFakeDownloads(items = []) {
  /** @type {Set<(delta: any) => void>} */
  const listeners = new Set();
  anyGlobal.chrome.downloads = {
    search(/** @type {any} */ query, /** @type {(items: any[]) => void} */ callback) {
      queueMicrotask(() => callback(items.filter((item) => item.id === query.id)));
    },
    onChanged: {
      addListener: (/** @type {any} */ listener) => listeners.add(listener),
      removeListener: (/** @type {any} */ listener) => listeners.delete(listener)
    }
  };
  return {
    listeners,
    /** @param {any} delta */
    emit(delta) {
      for (const listener of [...listeners]) {
        listener(delta);
      }
    }
  };
}

test("waitForDownloadComplete resolves when the download completes", async () => {
  const downloads = installFakeDownloads([{ id: 7, state: "in_progress" }]);
  const wait = browserApi.waitForDownloadComplete(7);
  await new Promise((resolve) => setTimeout(resolve, 0));
  downloads.emit({ id: 8, state: { current: "complete" } });
  downloads.emit({ id: 7, state: { current: "complete" } });
  await wait;
  assert.equal(downloads.listeners.size, 0);
});

test("waitForDownloadComplete rejects when the download is interrupted", async () => {
  const downloads = installFakeDownloads([{ id: 3, state: "in_progress" }]);
  const wait = browserApi.waitForDownloadComplete(3);
  await new Promise((resolve) => setTimeout(resolve, 0));
  downloads.emit({ id: 3, state: { current: "interrupted" }, error: { current: "FILE_NO_SPACE" } });
  await assert.rejects(wait, /Download interrupted: FILE_NO_SPACE/);
  assert.equal(downloads.listeners.size, 0);
});

test("waitForDownloadComplete settles at once for a download that already finished", async () => {
  installFakeDownloads([{ id: 1, state: "complete" }, { id: 2, state: "interrupted", error: "NETWORK_FAILED" }]);
  await browserApi.waitForDownloadComplete(1);
  await assert.rejects(browserApi.waitForDownloadComplete(2), /NETWORK_FAILED/);
});

test("waitForDownloadComplete stops waiting and removes its listener on abort", async () => {
  const downloads = installFakeDownloads([{ id: 5, state: "in_progress" }]);
  const controller = new AbortController();
  const wait = browserApi.waitForDownloadComplete(5, { signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(downloads.listeners.size, 1);
  controller.abort();
  await assert.rejects(wait, { name: "AbortError" });
  assert.equal(downloads.listeners.size, 0);
});

test("waitForDownloadComplete times out and removes its listener", async () => {
  const downloads = installFakeDownloads([{ id: 9, state: "in_progress" }]);
  await assert.rejects(browserApi.waitForDownloadComplete(9, { timeoutMs: 20 }), /Timed out/);
  assert.equal(downloads.listeners.size, 0);
});
