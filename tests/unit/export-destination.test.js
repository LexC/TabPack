// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeFileSystem } from "./support/fake-file-system.js";

/**
 * Minimal DOM element: enough for the destination module's status text,
 * buttons and checkbox.
 */
class FakeElement {
  constructor() {
    this._text = "";
    this.className = "";
    this.checked = false;
    this.disabled = false;
    /** @type {FakeElement[]} */
    this.children = [];
    /** @type {Set<string>} */
    const classes = new Set();
    this.classList = {
      add: (/** @type {string} */ name) => classes.add(name),
      remove: (/** @type {string} */ name) => classes.delete(name),
      contains: (/** @type {string} */ name) => classes.has(name),
      toggle: (/** @type {string} */ name, /** @type {boolean=} */ force) => {
        const on = force === undefined ? !classes.has(name) : force;
        if (on) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
        return on;
      }
    };
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  /** @param {FakeElement[]} nodes */
  append(...nodes) {
    this.children.push(...nodes);
  }
}

const anyGlobal = /** @type {any} */ (globalThis);
anyGlobal.document = { createElement: () => new FakeElement() };
anyGlobal.window = anyGlobal.window || {};

await import(new URL("../../extension/shared/constants.js", import.meta.url).href);
await import(new URL("../../extension/export/export-destination.js", import.meta.url).href);

/**
 * @param {{ remembered?: any, picked?: any }} options
 */
function createDestination(options = {}) {
  /** @type {any[]} */
  const saved = [];
  /** @type {Array<[string, string]>} */
  const logs = [];
  let availabilityUpdates = 0;
  let planRefreshes = 0;
  const restoreFolderButton = new FakeElement();
  restoreFolderButton.classList.add("hidden");
  const elements = {
    chooseFolderButton: new FakeElement(),
    restoreFolderButton,
    selectedFolderText: new FakeElement(),
    useDownloadsFallback: new FakeElement(),
    fallbackPanel: new FakeElement(),
    fallbackMessage: new FakeElement()
  };
  const state = {
    selectedDirectoryHandle: null,
    selectedDirectoryWritable: false,
    rememberedDirectoryHandle: null
  };
  anyGlobal.window.showDirectoryPicker = async () => {
    if (!options.picked) {
      throw new DOMException("No folder in this test.", "AbortError");
    }
    return options.picked;
  };
  const context = /** @type {any} */ ({
    constants: anyGlobal.TabPackConstants,
    state,
    elements,
    getErrorMessage: (/** @type {any} */ error) => (error && error.message) || String(error),
    isUserCancellation: (/** @type {any} */ error) => Boolean(error && error.name === "AbortError"),
    saveExportPreferences() {},
    refreshPlanDisplay() {
      planRefreshes += 1;
    },
    renderer: {
      updateExportAvailability() {
        availabilityUpdates += 1;
      },
      logMessage(/** @type {string} */ message, /** @type {string} */ level = "info") {
        logs.push([level, message]);
      }
    },
    directoryStore: {
      read: async () => options.remembered,
      save: async (/** @type {any} */ handle) => {
        saved.push(handle);
      }
    }
  });
  const destination = anyGlobal.TabPackExportDestination.create(context);
  return {
    destination,
    state,
    elements,
    saved,
    logs,
    isButtonVisible: () => !restoreFolderButton.classList.contains("hidden"),
    counts: () => ({ availabilityUpdates, planRefreshes })
  };
}

/** @param {{ queryPermission?: PermissionState, requestPermission?: PermissionState, name?: string }} options */
function savedFolder(options) {
  const handle = createFakeFileSystem({
    queryPermission: options.queryPermission,
    requestPermission: options.requestPermission
  });
  handle.name = options.name || "Exports";
  return handle;
}

test("a remembered folder that is still granted is selected and the button stays hidden", async () => {
  const folder = savedFolder({ queryPermission: "granted" });
  const page = createDestination({ remembered: folder });

  await page.destination.restoreRememberedOutputFolder();

  assert.equal(page.state.selectedDirectoryHandle, folder);
  assert.equal(page.state.selectedDirectoryWritable, true);
  assert.equal(page.state.rememberedDirectoryHandle, null);
  assert.equal(page.isButtonVisible(), false);
  assert.equal(page.elements.selectedFolderText.textContent, "Current folder: Exports");
  assert.deepEqual(folder.permissionRequests, []);
});

test("a remembered folder needing a prompt is kept and Restore access is shown", async () => {
  const folder = savedFolder({ queryPermission: "prompt" });
  const page = createDestination({ remembered: folder });

  await page.destination.restoreRememberedOutputFolder();

  assert.equal(page.state.selectedDirectoryHandle, null);
  assert.equal(page.state.rememberedDirectoryHandle, folder);
  assert.equal(page.isButtonVisible(), true);
  assert.equal(page.elements.selectedFolderText.textContent, "Saved folder “Exports” needs access again.");
  assert.equal(page.elements.selectedFolderText.className, "status warning");
  // Restore itself never prompts.
  assert.deepEqual(folder.permissionRequests, []);
});

test("a denied remembered folder asks to choose a folder and keeps the button hidden", async () => {
  const folder = savedFolder({ queryPermission: "denied" });
  const page = createDestination({ remembered: folder });

  await page.destination.restoreRememberedOutputFolder();

  assert.equal(page.state.selectedDirectoryHandle, null);
  assert.equal(page.state.rememberedDirectoryHandle, null);
  assert.equal(page.isButtonVisible(), false);
  assert.equal(page.elements.selectedFolderText.textContent, "Saved folder needs permission again. Choose folder.");
});

test("Restore access then granted selects the remembered folder and hides the button", async () => {
  const folder = savedFolder({ queryPermission: "prompt", requestPermission: "granted" });
  const page = createDestination({ remembered: folder });
  await page.destination.restoreRememberedOutputFolder();

  await page.destination.restoreFolderAccess();

  assert.deepEqual(folder.permissionRequests, [{ mode: "readwrite" }]);
  assert.equal(page.state.selectedDirectoryHandle, folder);
  assert.equal(page.state.selectedDirectoryWritable, true);
  assert.equal(page.state.rememberedDirectoryHandle, null);
  assert.equal(page.isButtonVisible(), false);
  assert.equal(page.elements.selectedFolderText.textContent, "Current folder: Exports");
  assert.deepEqual(page.counts(), { availabilityUpdates: 1, planRefreshes: 1 });
});

test("Restore access calls requestPermission synchronously, inside the click", () => {
  const folder = savedFolder({ queryPermission: "prompt", requestPermission: "granted" });
  const page = createDestination({ remembered: folder });
  page.state.rememberedDirectoryHandle = /** @type {any} */ (folder);

  const pending = page.destination.restoreFolderAccess();

  // No await yet: the request must already have been made.
  assert.equal(folder.permissionRequests.length, 1);
  return pending;
});

test("Restore access then denied keeps the button and explains what to do", async () => {
  const folder = savedFolder({ queryPermission: "prompt", requestPermission: "denied" });
  const page = createDestination({ remembered: folder });
  await page.destination.restoreRememberedOutputFolder();

  await page.destination.restoreFolderAccess();

  assert.equal(page.state.selectedDirectoryHandle, null);
  assert.equal(page.state.rememberedDirectoryHandle, folder);
  assert.equal(page.isButtonVisible(), true);
  assert.equal(page.elements.selectedFolderText.textContent, "Access was not granted. Choose folder to pick a folder again.");
});

test("choosing a new folder after a prompt restore clears the remembered folder and hides the button", async () => {
  const remembered = savedFolder({ queryPermission: "prompt" });
  const picked = savedFolder({ queryPermission: "granted", name: "Fresh" });
  const page = createDestination({ remembered, picked });
  await page.destination.restoreRememberedOutputFolder();
  assert.equal(page.isButtonVisible(), true);

  await page.destination.chooseOutputFolder();

  assert.equal(page.state.selectedDirectoryHandle, picked);
  assert.equal(page.state.rememberedDirectoryHandle, null);
  assert.equal(page.isButtonVisible(), false);
  assert.deepEqual(page.saved, [picked]);
  assert.equal(page.elements.selectedFolderText.textContent, "Current folder: Fresh");
});
