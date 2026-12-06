// @ts-check
import { test, expect, chromium } from "@playwright/test";
import crypto from "node:crypto";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
// Release checks can point these at an unpacked release ZIP and a branded
// browser, e.g. TABPACK_EXTENSION_PATH=/tmp/tabpack-edge TABPACK_BROWSER_CHANNEL=msedge.
const extensionPath = process.env.TABPACK_EXTENSION_PATH || path.join(repoRoot, "extension");
const browserChannel = process.env.TABPACK_BROWSER_CHANNEL || "chromium";

let server;
let baseUrl;

test.beforeAll(async () => {
  server = http.createServer((request, response) => {
    const pathName = new URL(request.url, "http://127.0.0.1").pathname;
    response.writeHead(200, {
      "content-type": "text/html;charset=utf-8"
    });
    response.end(`<!doctype html><title>${pathName}</title><h1>${pathName}</h1>`);
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The local e2e server did not return a TCP address.");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

/**
 * @param {import("@playwright/test").BrowserContext} context
 * @returns {Promise<string>}
 */
async function getExtensionId(context) {
  // TabPack has no background service worker, so read the ID of the only
  // loaded extension from the extensions page (Playwright CSS pierces its
  // shadow DOM).
  // Edge's extensions page has a different UI, so fall back to the ID
  // Chromium derives from an unpacked extension's path.
  const page = await context.newPage();
  try {
    await page.goto("chrome://extensions/");
    const extensionId = await page.locator("extensions-item").first().getAttribute("id", { timeout: 5000 });
    if (extensionId && /^[a-p]{32}$/.test(extensionId)) {
      return extensionId;
    }
  } catch (_error) {
    // Use the path-derived ID below.
  } finally {
    await page.close();
  }
  return getUnpackedExtensionId(extensionPath);
}

/**
 * Chromium's ID for an unpacked extension: SHA-256 of its absolute path
 * (UTF-16LE on Windows, with an upper-case drive letter; UTF-8 elsewhere),
 * first 32 hex digits mapped 0-f to a-p.
 *
 * @param {string} folder
 */
function getUnpackedExtensionId(folder) {
  const absolute = path.resolve(folder);
  const bytes = process.platform === "win32"
    ? Buffer.from(absolute.replace(/^[a-z]:/, (drive) => drive.toUpperCase()), "utf16le")
    : Buffer.from(absolute, "utf8");
  const hex = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 32);
  return Array.from(hex, (digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
}

/**
 * @param {import("@playwright/test").BrowserContext} context
 * @returns {Promise<string>}
 */
async function loadUnpackedWithDevTools(context) {
  const browser = context.browser();
  if (!browser) {
    throw new Error("No browser handle for the DevTools extension load.");
  }
  const session = await browser.newBrowserCDPSession();
  const result = await session.send("Extensions.loadUnpacked", { path: path.resolve(extensionPath) });
  return result.id;
}

test.afterAll(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

test("loads extension, summarizes popup, scans, selects, previews CSV rows, and switches theme", async () => {
  const userDataDir = path.join(os.tmpdir(), `tabpack-e2e-${Date.now()}`);
  // Branded Chrome 137+ ignores --load-extension; load through the DevTools
  // Extensions.loadUnpacked command there instead.
  const usesDevToolsLoad = browserChannel === "chrome";
  const context = await chromium.launchPersistentContext(userDataDir, usesDevToolsLoad
    ? {
      channel: browserChannel,
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"]
    }
    : {
      channel: browserChannel,
      headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`
      ]
    });

  try {
    const extensionId = usesDevToolsLoad
      ? await loadUnpackedWithDevTools(context)
      : await getExtensionId(context);
    expect(context.serviceWorkers()).toEqual([]);

    const firstPage = await context.newPage();
    await firstPage.goto(`${baseUrl}/one.html`);
    const secondPage = await context.newPage();
    await secondPage.goto(`${baseUrl}/two.html`);

    const exportPage = await context.newPage();
    await exportPage.goto(`chrome-extension://${extensionId}/export/export.html`);
    await expect(exportPage.getByRole("link", { name: "Source code" })).toHaveAttribute("href", "https://github.com/LexC/TabPack");

    await exportPage.evaluate(async (base) => {
      const extensionChrome = /** @type {any} */ (chrome);
      const tabs = await extensionChrome.tabs.query({ currentWindow: true });
      const tabIds = tabs
        .filter((tab) => tab.url && tab.url.startsWith(base))
        .map((tab) => tab.id);
      const groupId = await extensionChrome.tabs.group({ tabIds });
      await extensionChrome.tabGroups.update(groupId, { title: "E2E Group" });
    }, baseUrl);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    await expect(popupPage.locator("#groupCount")).toHaveText("1");
    await expect(popupPage.locator("#eligibleCount")).toHaveText("2");

    await exportPage.getByRole("button", { name: "Scan grouped tabs" }).click();
    await expect(exportPage.getByRole("heading", { name: "E2E Group" })).toBeVisible();
    await expect(exportPage.getByText("Group: E2E Group")).toHaveCount(0);
    await expect(exportPage.getByText("E2E Group -> E2E Group")).toHaveCount(0);
    await expect(exportPage.locator("#eligibleCount")).toHaveText("2");
    await expect(exportPage.locator("#selectedCount")).toHaveText("2");

    await exportPage.locator(".tab-select input[type='checkbox']").first().uncheck();
    await expect(exportPage.locator("#selectedCount")).toHaveText("1");
    await expect(exportPage.locator("#exportButton")).toHaveText("Export 1 tab");
    const deselectedPreview = exportPage.locator(".tab-preview-body").first();
    await expect(deselectedPreview.locator(".tab-detail")).toHaveText("Not selected");
    const selectedPreview = exportPage.locator(".tab-preview-body").nth(1);
    await expect(selectedPreview.locator(".tab-title")).toHaveText("/two.html");
    await expect(selectedPreview.getByText("TabPack/E2E Group/1.html")).toBeVisible();
    const selectedPreviewText = await selectedPreview.textContent();
    expect(selectedPreviewText.indexOf("/two.html")).toBeLessThan(selectedPreviewText.indexOf("TabPack/E2E Group/1.html"));
    await expect(exportPage.getByRole("group", { name: "Filename mode" })).toBeVisible();
    await expect(exportPage.getByRole("group", { name: "Filename conflict behavior" })).toBeVisible();
    await expect(exportPage.getByLabel("Keep original scan numbers")).not.toBeChecked();
    await expect(exportPage.getByLabel("Close tabs after successful export")).not.toBeChecked();
    // Retry and Stop are shown only when they can be used.
    await expect(exportPage.locator("#retryFailedButton")).toBeHidden();
    await expect(exportPage.locator("#retryFailedButton")).toBeDisabled();
    await expect(exportPage.locator("#stopExportButton")).toBeHidden();
    await expect(exportPage.locator("#exportReportCsv")).not.toBeChecked();
    const destinationSummary = exportPage.locator(".preview-destination");
    await expect(destinationSummary).toContainText("Saving to selected folder/TabPack/");
    await expect(destinationSummary).toContainText("no report CSV");

    await exportPage.getByLabel("Keep original scan numbers").check();
    await expect(selectedPreview.getByText("TabPack/E2E Group/2.html")).toBeVisible();

    await exportPage.getByRole("button", { name: "Page titles" }).click();
    await expect(selectedPreview.getByText("TabPack/E2E Group/_two.html.html")).toBeVisible();

    await exportPage.getByLabel("CSV page index").check();
    await expect(exportPage.locator(".mode-option.selected")).toContainText("CSV page index");
    // CSV mode locks the report on: the CSV is the export.
    const reportCheckbox = exportPage.locator("#exportReportCsv");
    await expect(reportCheckbox).toBeChecked();
    await expect(reportCheckbox).toBeDisabled();
    await expect(exportPage.locator("#reportCsvNote")).toBeVisible();
    await expect(destinationSummary).toContainText("tab-groups.csv");
    await expect(destinationSummary).toContainText("1 row");
    await expect(selectedPreview.locator(".tab-detail")).toContainText("tab-groups.csv");

    // Leaving CSV mode brings back the user’s own choice (off).
    await exportPage.getByLabel("MHTML archive").check();
    await expect(reportCheckbox).not.toBeChecked();
    await expect(reportCheckbox).toBeEnabled();
    await expect(exportPage.locator("#reportCsvNote")).toBeHidden();
    await expect(destinationSummary).toContainText("no report CSV");
    await expect(exportPage.getByText("selected_for_export=false")).toHaveCount(0);
    await expect(exportPage.getByText("selected_for_export=true")).toHaveCount(0);

    // Theme switch: the choice applies, survives a reload, and reaches the popup.
    await expect(exportPage.getByRole("button", { name: "Use system theme" })).toHaveAttribute("aria-pressed", "true");
    await exportPage.getByRole("button", { name: "Dark theme" }).click();
    await expect(exportPage.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(exportPage.getByRole("button", { name: "Dark theme" })).toHaveAttribute("aria-pressed", "true");
    await exportPage.reload();
    await expect(exportPage.locator("html")).toHaveAttribute("data-theme", "dark");
    await popupPage.reload();
    await expect(popupPage.locator("html")).toHaveAttribute("data-theme", "dark");

    await exportPage.getByRole("button", { name: "Light theme" }).click();
    await expect(exportPage.locator("html")).toHaveAttribute("data-theme", "light");

    await exportPage.getByRole("button", { name: "Use system theme" }).click();
    await exportPage.emulateMedia({ colorScheme: "dark" });
    await expect(exportPage.locator("html")).toHaveAttribute("data-theme", "dark");
    await exportPage.emulateMedia({ colorScheme: "light" });
    await expect(exportPage.locator("html")).toHaveAttribute("data-theme", "light");
  } finally {
    await context.close();
  }
});
