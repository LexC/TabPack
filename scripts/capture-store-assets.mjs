// @ts-check
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const extensionPath = path.join(repoRoot, "extension");
const screenshotsDir = path.join(repoRoot, "docs", "store", "screenshots");
const promoDir = path.join(repoRoot, "docs", "store", "promo-images");
const iconDataUrl = makePngDataUrl(path.join(extensionPath, "assets", "icons", "icon128.png"));
// The Chrome Web Store accepts screenshots of exactly 1280x800 (or 640x400).
const SCREENSHOT_WIDTH = 1280;
const SCREENSHOT_HEIGHT = 800;
// The popup is drawn at twice its size, then shown on a full-size canvas.
const POPUP_ZOOM = 2;

mkdirSync(screenshotsDir, { recursive: true });
mkdirSync(promoDir, { recursive: true });

const fixtureServer = await startFixtureServer();
const userDataDir = path.join(os.tmpdir(), `tabpack-store-assets-${Date.now()}`);

try {
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    viewport: {
      width: SCREENSHOT_WIDTH,
      height: SCREENSHOT_HEIGHT
    },
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`
    ]
  });

  try {
    const extensionId = await getExtensionId(context);
    await prepareGroupedTabs(context, extensionId, fixtureServer.baseUrl);
    await closeNonFixturePages(context, fixtureServer.baseUrl);

    await capturePopupScreenshot(context, extensionId);
    const exportPage = await context.newPage();
    await exportPage.goto(`chrome-extension://${extensionId}/export/export.html`);
    await captureExportPreviewScreenshot(exportPage);
    await captureCsvReportScreenshot(exportPage);
    await capturePromoImage(context, 440, 280, path.join(promoDir, "promo-440x280.png"));
    await capturePromoImage(context, 1400, 560, path.join(promoDir, "promo-1400x560.png"));
  } finally {
    await context.close();
  }
} finally {
  await fixtureServer.close();
  rmSync(userDataDir, { recursive: true, force: true });
}

console.log("Captured store screenshots and promotional images.");

async function startFixtureServer() {
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
    const title = getFixtureTitle(pathname);

    response.writeHead(200, {
      "content-type": "text/html;charset=utf-8",
      "cache-control": "no-store"
    });
    response.end(`<!doctype html>
      <html>
        <head>
          <title>${escapeHtml(title)}</title>
          <style>
            body { color: #001722; font-family: Inter, "Segoe UI", Arial, sans-serif; margin: 48px; }
            main { max-width: 720px; }
            h1 { color: #007a80; font-size: 42px; margin-bottom: 12px; }
            p { color: #4b6573; font-size: 18px; line-height: 1.5; }
            img { max-width: 240px; }
          </style>
        </head>
        <body>
          <main>
            <h1>${escapeHtml(title)}</h1>
            <p>This local fixture page gives TabPack stable grouped tabs for store screenshots.</p>
            <img src="/asset-${pathname.length}.png" alt="">
          </main>
        </body>
      </html>`);
  });

  await new Promise((resolve) => {
    server.listen({ port: 0, host: "127.0.0.1" }, () => resolve(undefined));
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The screenshot fixture server did not return a TCP address.");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve(undefined));
      });
    }
  };
}

function getFixtureTitle(pathname) {
  if (pathname.includes("research")) {
    return "Research Notes";
  }

  if (pathname.includes("reference")) {
    return "Reference Material";
  }

  if (pathname.includes("planning")) {
    return "Project Planning";
  }

  return "TabPack Fixture";
}

async function getExtensionId(context) {
  // TabPack has no background service worker, so read the ID of the only
  // loaded extension from the extensions page (Playwright CSS pierces its
  // shadow DOM).
  const page = await context.newPage();
  try {
    await page.goto("chrome://extensions/");
    const extensionId = await page.locator("extensions-item").first().getAttribute("id", { timeout: 15000 });
    if (!extensionId || !/^[a-p]{32}$/.test(extensionId)) {
      throw new Error(`Could not resolve the loaded extension ID (got ${extensionId}).`);
    }
    return extensionId;
  } finally {
    await page.close();
  }
}

async function prepareGroupedTabs(context, extensionId, baseUrl) {
  for (const slug of ["research-notes.html", "reference-material.html", "project-planning.html"]) {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/${slug}`);
  }

  const setupPage = await context.newPage();
  await setupPage.goto(`chrome-extension://${extensionId}/export/export.html`);
  await setupPage.evaluate(async (fixtureBaseUrl) => {
    const extensionChrome = /** @type {any} */ (chrome);
    const tabs = await extensionChrome.tabs.query({ currentWindow: true });
    const tabIds = tabs
      .filter((tab) => tab.url && tab.url.startsWith(fixtureBaseUrl))
      .map((tab) => tab.id)
      .filter((tabId) => typeof tabId === "number");

    if (tabIds.length === 0) {
      throw new Error("No fixture tabs were available for grouping.");
    }

    const groupId = await extensionChrome.tabs.group({ tabIds });
    await extensionChrome.tabGroups.update(groupId, {
      title: "Research"
    });
    // The Lex brand is dark-first: popup and preview screenshots use the
    // dark theme; the CSV screenshot switches to light to show both.
    localStorage.setItem("tabpack.theme", "dark");
  }, baseUrl);

  await setupPage.close();
}

async function closeNonFixturePages(context, baseUrl) {
  for (const page of context.pages()) {
    if (!page.url().startsWith(baseUrl)) {
      await page.close();
    }
  }
}

/**
 * The popup is only 360x280, smaller than any screenshot size the store
 * accepts. Render it at POPUP_ZOOM so it stays sharp, then place it on a
 * 1280x800 canvas in the Lex brand with a short caption.
 */
async function capturePopupScreenshot(context, extensionId) {
  const popupPage = await context.newPage();
  await popupPage.setViewportSize({ width: 360 * POPUP_ZOOM, height: 280 * POPUP_ZOOM });
  await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await popupPage.waitForFunction(() => {
    return document.getElementById("eligibleCount")?.textContent !== "-";
  });
  await popupPage.evaluate((zoom) => {
    document.documentElement.style.zoom = String(zoom);
  }, POPUP_ZOOM);
  // Shrink the viewport so the full-page shot is only as tall as the content.
  await popupPage.setViewportSize({ width: 360 * POPUP_ZOOM, height: 100 });
  const popupImage = await popupPage.screenshot({ fullPage: true });
  await popupPage.close();

  const canvasPage = await context.newPage();
  await canvasPage.setViewportSize({ width: SCREENSHOT_WIDTH, height: SCREENSHOT_HEIGHT });
  await canvasPage.setContent(makePopupCanvasHtml(`data:image/png;base64,${popupImage.toString("base64")}`), {
    waitUntil: "load"
  });
  await canvasPage.screenshot({
    path: path.join(screenshotsDir, "popup-summary.png"),
    clip: { x: 0, y: 0, width: SCREENSHOT_WIDTH, height: SCREENSHOT_HEIGHT }
  });
  await canvasPage.close();
}

async function captureExportPreviewScreenshot(exportPage) {
  await exportPage.setViewportSize({ width: SCREENSHOT_WIDTH, height: SCREENSHOT_HEIGHT });
  await exportPage.waitForFunction(() => {
    const scanButton = /** @type {HTMLButtonElement | null} */ (document.getElementById("scanButton"));
    return scanButton && !scanButton.disabled;
  });
  await exportPage.getByRole("button", { name: "Scan grouped tabs" }).click();
  await exportPage.getByRole("heading", { name: "Research" }).waitFor();
  await exportPage.waitForFunction(() => {
    return document.getElementById("eligibleCount")?.textContent === "3" &&
      document.getElementById("selectedCount")?.textContent === "3";
  });
  // Scan disables and re-enables buttons; let their colour transitions finish.
  await exportPage.mouse.move(0, 0);
  await exportPage.waitForTimeout(500);
  await exportPage.screenshot({
    path: path.join(screenshotsDir, "export-preview.png")
  });
}

async function captureCsvReportScreenshot(exportPage) {
  await exportPage.getByRole("button", { name: "Light theme" }).click();
  // CSV page index mode turns the report CSV on by itself.
  await exportPage.getByLabel("CSV page index").check();
  await exportPage.locator(".preview-destination", { hasText: "tab-groups.csv" }).waitFor();
  // Checking the radio scrolls it into view; show the page from the top.
  await exportPage.evaluate(() => window.scrollTo(0, 0));
  // Let the theme colour transitions finish before the screenshot.
  await exportPage.waitForTimeout(500);
  await exportPage.screenshot({
    path: path.join(screenshotsDir, "csv-report-preview.png")
  });
}

async function capturePromoImage(context, width, height, outputPath) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  await page.setContent(makePromoHtml(width, height), {
    waitUntil: "domcontentloaded"
  });
  await page.screenshot({
    path: outputPath,
    clip: {
      x: 0,
      y: 0,
      width,
      height
    }
  });
  await page.close();
}

/**
 * Store promo tile in the Lex brand: navy background, white text, cyan
 * accents, and a preview card styled like the extension's dark theme.
 */
function makePromoHtml(width, height) {
  const compact = width < 600;
  const titleSize = compact ? 36 : 78;
  const subtitleSize = compact ? 15 : 28;
  const iconSize = compact ? 64 : 140;
  const padding = compact ? 26 : 64;

  return `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <style>
          * { box-sizing: border-box; }
          body {
            background: #001722;
            color: #f6f8f9;
            font-family: Inter, "Segoe UI", Arial, sans-serif;
            margin: 0;
          }
          main {
            block-size: ${height}px;
            display: grid;
            gap: ${compact ? 18 : 48}px;
            grid-template-columns: ${compact ? "1fr" : "minmax(0, 0.95fr) minmax(380px, 0.75fr)"};
            inline-size: ${width}px;
            overflow: hidden;
            padding: ${padding}px;
          }
          .brand {
            align-content: center;
            display: grid;
            gap: ${compact ? 14 : 26}px;
          }
          .brand-row {
            align-items: center;
            display: flex;
            gap: ${compact ? 14 : 26}px;
          }
          img {
            block-size: ${iconSize}px;
            inline-size: ${iconSize}px;
          }
          h1 {
            align-items: center;
            display: flex;
            font-size: ${titleSize}px;
            font-weight: 800;
            letter-spacing: -0.045em;
            line-height: 0.95;
            margin: 0;
          }
          .stripe {
            background: #00edf2;
            border-radius: 5px;
            block-size: ${compact ? 30 : 64}px;
            display: inline-block;
            inline-size: ${compact ? 2 : 3}px;
            margin-inline-end: ${compact ? 12 : 22}px;
          }
          p {
            color: #d4e4eb;
            font-size: ${subtitleSize}px;
            line-height: 1.3;
            margin: 0;
            max-inline-size: ${compact ? 360 : 760}px;
          }
          p em {
            color: #00edf2;
            font-style: normal;
          }
          .chips {
            display: flex;
            flex-wrap: wrap;
            gap: ${compact ? 8 : 12}px;
          }
          .chip {
            background: #00edf21a;
            border: 1px solid #00edf244;
            border-radius: 8px;
            color: #e2edf0;
            font-size: ${compact ? 12 : 19}px;
            font-weight: 650;
            padding: ${compact ? "6px 9px" : "11px 16px"};
          }
          .mock {
            align-self: center;
            background: #091b29;
            border: 1px solid #426d80;
            border-radius: 15px;
            display: ${compact ? "none" : "grid"};
            gap: 14px;
            padding: 24px;
          }
          .mock-header {
            align-items: center;
            display: flex;
            justify-content: space-between;
          }
          .mock-title {
            font-size: 22px;
            font-weight: 750;
            letter-spacing: -0.025em;
          }
          .mock-button {
            background: #00edf2;
            border-radius: 8px;
            color: #06131d;
            font-size: 15px;
            font-weight: 750;
            padding: 10px 14px;
          }
          .file {
            border: 1px solid #ffffff29;
            border-radius: 8px;
            display: grid;
            gap: 4px;
            padding: 12px 14px;
          }
          .file strong {
            font-size: 16px;
            font-weight: 650;
          }
          .file span {
            color: #b4c4cc;
            font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
            font-size: 13px;
          }
          footer {
            color: #8aa1ad;
            font-size: ${compact ? 11 : 17}px;
          }
        </style>
      </head>
      <body>
        <main>
          <section class="brand">
            <div class="brand-row">
              <img src="${iconDataUrl}" alt="">
              <h1><span class="stripe"></span>TabPack</h1>
            </div>
            <p>Save browser tab groups as local <em>HTML, MHTML, and CSV</em> files.</p>
            <div class="chips">
              <span class="chip">Local-first</span>
              <span class="chip">No telemetry</span>
              <span class="chip">Grouped exports</span>
            </div>
            <footer>github.com/LexC/TabPack</footer>
          </section>
          <section class="mock" aria-hidden="true">
            <div class="mock-header">
              <span class="mock-title">Research</span>
              <span class="mock-button">Export 3 tabs</span>
            </div>
            <div class="file">
              <strong>Research Notes</strong>
              <span>TabPack/Research/1.html</span>
            </div>
            <div class="file">
              <strong>Reference Material</strong>
              <span>TabPack/Research/2.html</span>
            </div>
            <div class="file">
              <strong>Project Planning</strong>
              <span>TabPack/Research/3.html</span>
            </div>
          </section>
        </main>
      </body>
    </html>`;
}

/** Navy 1280x800 canvas with a caption on the left and the popup on the right. */
function makePopupCanvasHtml(popupDataUrl) {
  return `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <style>
          * { box-sizing: border-box; }
          body {
            background: #001722;
            color: #f6f8f9;
            font-family: Inter, "Segoe UI", Arial, sans-serif;
            margin: 0;
          }
          main {
            align-items: center;
            block-size: ${SCREENSHOT_HEIGHT}px;
            display: grid;
            gap: 56px;
            grid-template-columns: minmax(0, 1fr) auto;
            inline-size: ${SCREENSHOT_WIDTH}px;
            overflow: hidden;
            padding: 72px;
          }
          h1 {
            font-size: 52px;
            font-weight: 800;
            letter-spacing: -0.04em;
            line-height: 1.05;
            margin: 0 0 20px;
          }
          h1 em {
            color: #00edf2;
            font-style: normal;
          }
          p {
            color: #d4e4eb;
            font-size: 22px;
            line-height: 1.4;
            margin: 0;
          }
          img {
            border: 1px solid #426d80;
            border-radius: 14px;
            box-shadow: 0 24px 60px #00000080;
            display: block;
            max-block-size: 640px;
            max-inline-size: 640px;
          }
        </style>
      </head>
      <body>
        <main>
          <section>
            <h1>See what TabPack <em>will save</em></h1>
            <p>The popup counts the grouped tabs in this window and says which ones will be skipped, before you open the export page.</p>
          </section>
          <img src="${popupDataUrl}" alt="">
        </main>
      </body>
    </html>`;
}

function makePngDataUrl(filePath) {
  const data = readFileSync(filePath).toString("base64");
  return `data:image/png;base64,${data}`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
