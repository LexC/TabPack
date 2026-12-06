// @ts-check
"use strict";

(function exposeBrowserApi(root) {
  // Centralize chrome.runtime.lastError handling so callers can use promises.
  function getRuntimeErrorMessage() {
    const error = root.chrome && root.chrome.runtime
      ? root.chrome.runtime.lastError
      : null;
    return error && error.message ? error.message : null;
  }

  /** @param {chrome.tabs.CreateProperties} options */
  function createTab(options) {
    return new Promise((resolve, reject) => {
      chrome.tabs.create(options, (tab) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(tab);
      });
    });
  }

  /** @param {chrome.tabs.QueryInfo} queryInfo */
  function queryTabs(queryInfo) {
    return new Promise((resolve, reject) => {
      chrome.tabs.query(queryInfo, (tabs) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(Array.isArray(tabs) ? tabs : []);
      });
    });
  }

  /** @param {number} groupId */
  function getTabGroup(groupId) {
    return new Promise((resolve, reject) => {
      chrome.tabGroups.get(groupId, (group) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(group);
      });
    });
  }

  /** @param {number} tabId */
  function getTab(tabId) {
    return new Promise((resolve, reject) => {
      chrome.tabs.get(tabId, (tab) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(tab);
      });
    });
  }

  /** @param {number} tabId */
  function removeTab(tabId) {
    return new Promise((resolve, reject) => {
      chrome.tabs.remove(tabId, () => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve();
      });
    });
  }

  /** @param {chrome.downloads.DownloadOptions} options */
  function download(options) {
    return new Promise((resolve, reject) => {
      chrome.downloads.download(options, (downloadId) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(downloadId);
      });
    });
  }

  /**
   * Resolve once the browser reports a download as `complete`; reject when it
   * is `interrupted`, on timeout, or when `signal` aborts. The listener is
   * attached before the current state is read, so a change in between can't
   * be missed, and it is always removed.
   *
   * @param {number} downloadId
   * @param {{ timeoutMs?: number, signal?: AbortSignal | null }=} options
   * @returns {Promise<void>}
   */
  function waitForDownloadComplete(downloadId, options = {}) {
    const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : 10 * 60 * 1000;
    const signal = options.signal || null;

    return new Promise((resolve, reject) => {
      if (!chrome.downloads || !chrome.downloads.onChanged || typeof chrome.downloads.search !== "function") {
        reject(new Error("The downloads API is not available."));
        return;
      }

      let settled = false;
      /** @type {ReturnType<typeof setTimeout> | null} */
      let timer = null;

      /** @param {Error=} error */
      function finish(error) {
        if (settled) {
          return;
        }
        settled = true;
        chrome.downloads.onChanged.removeListener(onChanged);
        if (timer !== null) {
          clearTimeout(timer);
        }
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      }

      /** @param {string | undefined} reason */
      function interruptedError(reason) {
        return new Error(reason ? `Download interrupted: ${reason}` : "Download interrupted.");
      }

      /** @param {chrome.downloads.DownloadDelta} delta */
      function onChanged(delta) {
        if (delta.id !== downloadId || !delta.state) {
          return;
        }
        if (delta.state.current === "complete") {
          finish();
        } else if (delta.state.current === "interrupted") {
          finish(interruptedError(delta.error && delta.error.current));
        }
      }

      function onAbort() {
        const error = new Error("Export stopped by user.");
        error.name = "AbortError";
        finish(error);
      }

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      chrome.downloads.onChanged.addListener(onChanged);
      timer = setTimeout(() => {
        finish(new Error("Timed out waiting for the download to finish."));
      }, timeoutMs);

      chrome.downloads.search({ id: downloadId }, (items) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          finish(new Error(errorMessage));
          return;
        }

        const item = Array.isArray(items) ? items[0] : null;
        if (!item) {
          finish(new Error("The download could not be found."));
        } else if (item.state === "complete") {
          finish();
        } else if (item.state === "interrupted") {
          finish(interruptedError(item.error));
        }
      });
    });
  }

  /** @param {any} options */
  function executeScript(options) {
    return new Promise((resolve, reject) => {
      chrome.scripting.executeScript(options, (results) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(results);
      });
    });
  }

  /** @param {chrome.pageCapture.SaveDetails} options */
  function saveAsMHTML(options) {
    return new Promise((resolve, reject) => {
      chrome.pageCapture.saveAsMHTML(options, (blob) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(blob);
      });
    });
  }

  function storageGet(keys) {
    return new Promise((resolve, reject) => {
      if (!chrome.storage || !chrome.storage.local) {
        resolve({});
        return;
      }

      chrome.storage.local.get(keys, (items) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(items || {});
      });
    });
  }

  function storageSet(items) {
    return new Promise((resolve, reject) => {
      if (!chrome.storage || !chrome.storage.local) {
        resolve();
        return;
      }

      chrome.storage.local.set(items, () => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve();
      });
    });
  }

  function permissionsContains(permissions) {
    return new Promise((resolve, reject) => {
      if (!chrome.permissions || typeof chrome.permissions.contains !== "function") {
        resolve(false);
        return;
      }

      chrome.permissions.contains(permissions, (result) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(Boolean(result));
      });
    });
  }

  function permissionsRequest(permissions) {
    return new Promise((resolve, reject) => {
      if (!chrome.permissions || typeof chrome.permissions.request !== "function") {
        resolve(false);
        return;
      }

      chrome.permissions.request(permissions, (granted) => {
        const errorMessage = getRuntimeErrorMessage();
        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        resolve(Boolean(granted));
      });
    });
  }

  root.TabPackBrowserApi = Object.freeze({
    createTab,
    queryTabs,
    getTabGroup,
    getTab,
    removeTab,
    download,
    waitForDownloadComplete,
    executeScript,
    saveAsMHTML,
    storageGet,
    storageSet,
    permissionsContains,
    permissionsRequest,
    getRuntimeErrorMessage
  });
})(globalThis);
