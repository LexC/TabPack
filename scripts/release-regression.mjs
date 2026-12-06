// @ts-nocheck
// Automated run of TabPack's prompt-driven manual release steps (retry,
// overwrite safety, title paths, MHTML, closing tabs, Downloads fallback with a
// failed download, Restore access after a restart) against a real browser.
//
// Usage: node scripts/release-regression.mjs [extensionDir] [channel]
//   extensionDir  unpacked extension, e.g. an unzipped dist/*.zip (default: extension/)
//   channel       Playwright channel: chromium (default), msedge or chrome
//
// Deviations from a hand run (recorded in T17):
// - The extension is a copy whose manifest moves the optional permissions
//   (HTTP/HTTPS hosts, pageCapture, downloads) to required, because the
//   permission prompts can't be clicked by automation.
// - showDirectoryPicker() is replaced in the export page with a folder in the
//   origin-private file system (a real, writable FileSystemDirectoryHandle).
//   All export code after the picker is the real code.
// - For Restore access, FileSystemHandle.queryPermission is made to report
//   "prompt" after the restart (an expired grant can't be produced on demand).
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceExtension = path.resolve(process.argv[2] || path.join(repoRoot, "extension"));
const channel = process.argv[3] || "chromium";
const require = createRequire(path.join(repoRoot, "package.json"));
const { chromium } = require("@playwright/test");

/** @type {Array<[boolean, string]>} */
const results = [];
function check(ok, label) {
  results.push([Boolean(ok), label]);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
}

// ---------- test copy of the extension ----------
const extensionDir = fs.mkdtempSync(path.join(os.tmpdir(), `tabpack-regress-ext-${channel}-`));
fs.cpSync(sourceExtension, extensionDir, { recursive: true });
const manifestPath = path.join(extensionDir, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.permissions.push(...manifest.optional_permissions);
manifest.host_permissions = manifest.optional_host_permissions;
delete manifest.optional_permissions;
delete manifest.optional_host_permissions;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

// ---------- fixture server ----------
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const pages = {
  "/a.html": `<!doctype html><html><head><title>Alpha</title><link rel="stylesheet" href="/s.css"></head><body>
    <img id="logo" src="/img/logo.png" alt="">
    <form><input id="name" type="text"><input id="secret" type="password"><input id="agree" type="checkbox"></form>
    <canvas id="chart" width="20" height="10"></canvas>
    <script>const c=document.getElementById("chart").getContext("2d");c.fillStyle="red";c.fillRect(0,0,20,10);</script>
  </body></html>`,
  "/b.html": `<!doctype html><html><head><title>C# Tips 100%</title></head><body><img id="pic" src="/img/pic.png" alt=""><p>Bravo</p></body></html>`,
  "/c.html": `<!doctype html><html><head><title>Gamma</title></head><body><p>Gamma page</p></body></html>`
};
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, "http://127.0.0.1").pathname;
  if (pages[pathname]) {
    response.writeHead(200, { "content-type": "text/html;charset=utf-8" });
    response.end(pages[pathname]);
  } else if (pathname === "/s.css") {
    response.writeHead(200, { "content-type": "text/css" });
    response.end("body{background:url(/img/bg.png)}");
  } else if (pathname.startsWith("/img/")) {
    response.writeHead(200, { "content-type": "image/png" });
    response.end(png);
  } else {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------- browser helpers ----------
function unpackedId(folder) {
  const absolute = path.resolve(folder);
  const bytes = process.platform === "win32"
    ? Buffer.from(absolute.replace(/^[a-z]:/, (d) => d.toUpperCase()), "utf16le")
    : Buffer.from(absolute, "utf8");
  const hex = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 32);
  return Array.from(hex, (d) => String.fromCharCode(97 + parseInt(d, 16))).join("");
}

const userDataDir = path.join(os.tmpdir(), `tabpack-regress-${channel}-${Date.now()}`);
let extensionId = unpackedId(extensionDir);
let exportUrl = `chrome-extension://${extensionId}/export/export.html`;

/**
 * Branded Chrome 137+ ignores --load-extension, so load the extension through
 * the DevTools Extensions.loadUnpacked command there (Playwright talks to the
 * browser over a pipe, which that command requires).
 */
async function launch() {
  if (channel === "chrome") {
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel,
      headless: true,
      acceptDownloads: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"]
    });
    const session = await context.browser().newBrowserCDPSession();
    extensionId = (await session.send("Extensions.loadUnpacked", { path: extensionDir })).id;
    exportUrl = `chrome-extension://${extensionId}/export/export.html`;
    return context;
  }
  return chromium.launchPersistentContext(userDataDir, {
    channel,
    headless: true,
    acceptDownloads: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`]
  });
}

async function openExportPage(context) {
  const page = await context.newPage();
  await page.goto(exportUrl);
  await page.waitForSelector("#scanButton");
  return page;
}

/** Point Choose folder at OPFS/<name> and click it. */
async function chooseOpfsFolder(exportPage, name) {
  await exportPage.evaluate((folderName) => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(folderName, { create: true });
    };
  }, name);
  await exportPage.click("#chooseFolderButton");
  await exportPage.waitForFunction((folderName) => document.getElementById("selectedFolderText").textContent.includes(folderName), name);
}

/** Map of path -> text (or "<N bytes>") for OPFS/<name>. */
function readOpfs(exportPage, name) {
  return exportPage.evaluate(async (folderName) => {
    const out = {};
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName);
    async function walk(dir, prefix) {
      for await (const [entryName, handle] of dir.entries()) {
        const p = prefix ? `${prefix}/${entryName}` : entryName;
        if (handle.kind === "directory") {
          out[`${p}/`] = "<dir>";
          await walk(handle, p);
        } else {
          const file = await handle.getFile();
          out[p] = /\.(html|csv|css|mhtml)$/.test(entryName) ? await file.text() : `<${file.size} bytes>`;
        }
      }
    }
    await walk(root, "");
    return out;
  }, name);
}

function readOpfsBytes(exportPage, name, filePath) {
  return exportPage.evaluate(async ([folderName, p]) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName);
    const parts = p.split("/");
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
    return Array.from(new Uint8Array(await file.arrayBuffer()));
  }, [name, filePath]);
}

async function finishedCount(exportPage) {
  return exportPage.evaluate(() => (document.getElementById("progressLog").textContent.match(/finished to|stopped before completion/g) || []).length);
}

/** Click a button and wait for the run's "finished" log line. */
async function runAndWait(exportPage, buttonSelector) {
  const before = await finishedCount(exportPage);
  await exportPage.click(buttonSelector);
  await exportPage.waitForFunction((n) => (document.getElementById("progressLog").textContent.match(/finished to|stopped before completion/g) || []).length > n, before, { timeout: 60000 });
  return exportPage.evaluate(() => ({
    success: document.getElementById("successCount").textContent,
    failure: document.getElementById("failureCount").textContent,
    log: document.getElementById("progressLog").textContent
  }));
}

async function groupTabs(exportPage, title) {
  await exportPage.evaluate(async ([prefix, groupTitle]) => {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const tabIds = tabs.filter((tab) => (tab.url || "").startsWith(prefix)).map((tab) => tab.id);
    const groupId = await chrome.tabs.group({ tabIds });
    await chrome.tabGroups.update(groupId, { title: groupTitle });
  }, [base, title]);
}

async function scan(exportPage) {
  await exportPage.click("#scanButton");
  await exportPage.waitForFunction(() => Number(document.getElementById("eligibleCount").textContent) > 0);
}

async function setMode(exportPage, value) {
  await exportPage.check(`input[name='exportMode'][value='${value}']`);
}

async function openTabIds(exportPage) {
  return exportPage.evaluate(async (prefix) => {
    const tabs = await chrome.tabs.query({});
    return tabs.filter((tab) => (tab.url || "").startsWith(prefix) || (tab.url || "").startsWith("chrome://") || (tab.url || "").startsWith("edge://")).map((tab) => tab.url);
  }, base);
}

// ---------- session 1 ----------
let context = await launch();
let exportPage = await openExportPage(context);
const tabA = await context.newPage();
await tabA.goto(`${base}/a.html`);
const tabB = await context.newPage();
await tabB.goto(`${base}/b.html`);
const tabC = await context.newPage();
await tabC.goto(`${base}/c.html`);
await groupTabs(exportPage, "=1+1");
await exportPage.bringToFront();

// Form state typed by the user (T13).
await tabA.fill("#name", "Ada Lovelace");
await tabA.fill("#secret", "hunter2");
await tabA.check("#agree");

await chooseOpfsFolder(exportPage, "run");
await scan(exportPage);
await exportPage.check("#exportReportCsv");

// T09: a failure in the middle... here the third tab fails (can't script chrome:// pages).
await tabC.goto("chrome://version/");
let outcome = await runAndWait(exportPage, "#exportButton");
let files = await readOpfs(exportPage, "run");
const folder = "TabPack/=1+1";
check(outcome.success !== "0" && outcome.failure === "1", `first export: 1 failure reported (success ${outcome.success}, failure ${outcome.failure})`);
check(files[`${folder}/1.html`] && files[`${folder}/1_files/logo.png`] && files[`${folder}/1_files/s.css`], "HTML + relevant assets: 1.html with 1_files/logo.png and s.css written");
check(files[`${folder}/2.html`] && !files[`${folder}/3.html`], "2.html written, failed 3.html not written");
const html1 = files[`${folder}/1.html`] || "";
check(/id="name"[^>]*value="Ada Lovelace"|value="Ada Lovelace"[^>]*id="name"/.test(html1), "typed text saved in 1.html (T13)");
check(!html1.includes("hunter2"), "password value NOT saved (T13)");
check(/id="agree"[^>]*checked|checked[^>]*id="agree"/.test(html1), "checkbox state saved (T13)");
check(/<img[^>]*id="chart"[^>]*src="data:image\/png|<img[^>]*src="data:image\/png[^>]*id="chart"/.test(html1), "canvas saved as PNG image (T13)");
const csv1 = files["TabPack/tab-groups.csv"] || "";
check(csv1.includes(`"'=1+1"`), "CSV group name =1+1 neutralized as '=1+1 (T12)");
check(await exportPage.isEnabled("#retryFailedButton"), "Retry failed tabs enabled after a failure");
const selection1 = await exportPage.$$eval(".tab-select input[type='checkbox']", (boxes) => boxes.map((box) => box.checked).join());
check(selection1 === "false,false,true", `saved tabs unselected in the preview, failed tab still selected (${selection1})`);

// T09: retry writes to the planned path after the tab recovers.
await tabC.goto(`${base}/c.html`);
const before2 = files[`${folder}/2.html`];
outcome = await runAndWait(exportPage, "#retryFailedButton");
files = await readOpfs(exportPage, "run");
check(files[`${folder}/3.html`] && files[`${folder}/3.html`].includes("Gamma page"), "retry wrote 3.html (original planned path) (T09)");
check(!Object.keys(files).some((p) => / \(\d+\)\./.test(p)), "retry created no suffixed duplicates");
check(files[`${folder}/2.html`] === before2, "retry left 2.html untouched");
check(files["TabPack/tab-groups.csv"] === csv1, "retry did not rewrite tab-groups.csv");

// T08: overwrite with a failed capture keeps the previous files. Rescan
// first: the earlier runs unselected every saved tab.
await exportPage.click("[data-conflict-value='overwrite']");
await scan(exportPage);
await tabB.goto("chrome://version/");
outcome = await runAndWait(exportPage, "#exportButton");
files = await readOpfs(exportPage, "run");
check(outcome.failure === "1", "overwrite run: tab 2 capture failed");
check(files[`${folder}/2.html`] === before2 && files[`${folder}/2_files/pic.png`], "overwrite with failed capture kept previous 2.html and 2_files/ (T08)");
check(!Object.keys(files).some((p) => / \(\d+\)\./.test(p)), "overwrite created no suffixed files");
await tabB.goto(`${base}/b.html`);

// T04: page-title filenames with # and % load from disk.
await exportPage.click("[data-conflict-value='uniquify']");
await exportPage.click("[data-filename-mode-value='title']");
await chooseOpfsFolder(exportPage, "titles");
await scan(exportPage);
outcome = await runAndWait(exportPage, "#exportButton");
files = await readOpfs(exportPage, "titles");
const titleHtmlPath = Object.keys(files).find((p) => p.endsWith("C# Tips 100%.html"));
check(titleHtmlPath && files[titleHtmlPath.replace(/\.html$/, "_files/pic.png")], `title mode wrote "C# Tips 100%.html" with its _files folder (T04)`);
if (titleHtmlPath) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "tabpack-titles-"));
  fs.mkdirSync(path.join(outDir, "C# Tips 100%_files"));
  fs.writeFileSync(path.join(outDir, "C# Tips 100%.html"), files[titleHtmlPath]);
  fs.writeFileSync(path.join(outDir, "C# Tips 100%_files", "pic.png"), Buffer.from(await readOpfsBytes(exportPage, "titles", titleHtmlPath.replace(/\.html$/, "_files/pic.png"))));
  const viewer = await context.newPage();
  await viewer.goto(pathToFileURL(path.join(outDir, "C# Tips 100%.html")).href);
  const width = await viewer.locator("#pic").evaluate((img) => img.decode().then(() => img.naturalWidth, () => 0));
  check(width === 1, "saved title-mode page loads its image from disk (T04)");
  await viewer.close();
}
await exportPage.click("[data-filename-mode-value='numbered']");

// MHTML mode (pageCapture).
await setMode(exportPage, "mhtml");
await chooseOpfsFolder(exportPage, "mhtml");
await scan(exportPage);
outcome = await runAndWait(exportPage, "#exportButton");
files = await readOpfs(exportPage, "mhtml");
check((files[`${folder}/1.mhtml`] || "").includes("Content-Type: multipart/related"), "MHTML mode wrote 1.mhtml archives");
await setMode(exportPage, "html-relevant");

// T10: close tabs after a confirmed selected-folder save; failed tab stays open.
await chooseOpfsFolder(exportPage, "close");
await scan(exportPage);
await exportPage.check("#closeTabsAfterExport");
await tabC.goto("chrome://version/");
outcome = await runAndWait(exportPage, "#exportButton");
let urls = await openTabIds(exportPage);
check(!urls.includes(`${base}/a.html`) && !urls.includes(`${base}/b.html`), "successfully saved tabs were closed (T10)");
check(urls.some((u) => u.includes("://version")), "failed tab stayed open (T10)");

// T10: Downloads fallback with closing on; a cancelled download keeps its tab.
await exportPage.uncheck("#closeTabsAfterExport");
for (const p of ["/a.html", "/b.html"]) {
  const t = await context.newPage();
  await t.goto(`${base}${p}`);
}
await tabC.goto(`${base}/c.html`);
await exportPage.evaluate(async (prefix) => {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const all = tabs.filter((tab) => (tab.url || "").startsWith(prefix)).map((tab) => tab.id);
  const groupId = await chrome.tabs.group({ tabIds: all });
  await chrome.tabGroups.update(groupId, { title: "=1+1" });
}, base);
await exportPage.bringToFront();
await exportPage.evaluate(() => {
  window.showDirectoryPicker = async () => {
    throw new DOMException("Blocked for the fallback test.", "NotAllowedError");
  };
  // Cancel the download of page 2's HTML before it can finish.
  // Playwright owns downloads, so onDeterminingFilename never fires. Cancel
  // page 2's HTML download right after it starts instead.
  window.__cancelled = [];
  const realDownload = chrome.downloads.download.bind(chrome.downloads);
  chrome.downloads.download = (options, callback) => {
    return realDownload(options, (id) => {
      if (/(^|\/)2\.html$/.test(options.filename || "")) {
        chrome.downloads.cancel(id);
        window.__cancelled.push([id, options.filename]);
      }
      if (callback) callback(id);
    });
  };
});
await exportPage.click("#chooseFolderButton");
await exportPage.waitForSelector("#fallbackPanel:not(.hidden)");
await exportPage.check("#useDownloadsFallback");
await scan(exportPage);
await exportPage.check("#closeTabsAfterExport");
const fallbackOrder = await exportPage.evaluate(async (prefix) => {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  return tabs.filter((tab) => (tab.url || "").startsWith(prefix)).sort((x, y) => x.index - y.index).map((tab) => tab.url);
}, base);
outcome = await runAndWait(exportPage, "#exportButton");
console.log("page order:", JSON.stringify(fallbackOrder));
console.log("cancelled downloads:", JSON.stringify(await exportPage.evaluate(() => window.__cancelled)));
urls = await openTabIds(exportPage);
check(outcome.failure !== "0", `fallback run reports the cancelled download as a failure (failure ${outcome.failure})`);
check(urls.includes(fallbackOrder[1]), `tab whose download was cancelled (page 2, ${fallbackOrder[1]}) stayed open (T10)`);
check(!urls.includes(fallbackOrder[0]) && !urls.includes(fallbackOrder[2]), "tabs whose downloads completed (pages 1 and 3) were closed (T10)");
check(await exportPage.isEnabled("#retryFailedButton"), "Retry failed tabs enabled after the failed download");
await context.close();

// ---------- session 2: Restore access after a restart (T16) ----------
// Remember a folder first, in a clean session.
context = await launch();
exportPage = await openExportPage(context);
await chooseOpfsFolder(exportPage, "restore");
await exportPage.waitForTimeout(500);
await context.close();

context = await launch();
await context.addInitScript(() => {
  if (location.protocol === "chrome-extension:" && globalThis.FileSystemHandle) {
    let expired = true;
    const realQuery = FileSystemHandle.prototype.queryPermission;
    FileSystemHandle.prototype.queryPermission = function (descriptor) {
      return expired ? Promise.resolve("prompt") : realQuery.call(this, descriptor);
    };
    const realRequest = FileSystemHandle.prototype.requestPermission;
    FileSystemHandle.prototype.requestPermission = function (descriptor) {
      expired = false;
      return realRequest.call(this, descriptor);
    };
  }
});
exportPage = await openExportPage(context);
await exportPage.waitForFunction(() => !document.getElementById("restoreFolderButton").classList.contains("hidden"), null, { timeout: 10000 }).catch(() => {});
const statusText = await exportPage.textContent("#selectedFolderText");
check(await exportPage.isVisible("#restoreFolderButton"), `after restart, Restore access is shown (status: "${statusText}") (T16)`);
await exportPage.click("#restoreFolderButton");
await exportPage.waitForFunction(() => document.getElementById("selectedFolderText").textContent.startsWith("Current folder"), null, { timeout: 10000 }).catch(() => {});
check((await exportPage.textContent("#selectedFolderText")).includes("Current folder: restore"), "one click restored the remembered folder (T16)");
check(!(await exportPage.isVisible("#restoreFolderButton")), "Restore access button hidden afterwards (T16)");
const t1 = await context.newPage();
await t1.goto(`${base}/c.html`);
await groupTabs(exportPage, "Restored");
await exportPage.bringToFront();
await scan(exportPage);
outcome = await runAndWait(exportPage, "#exportButton");
files = await readOpfs(exportPage, "restore");
check(files["TabPack/Restored/1.html"], "export after Restore access writes into the remembered folder (T16)");
await context.close();
server.close();

const failed = results.filter(([ok]) => !ok);
console.log(`\n${channel}: ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
