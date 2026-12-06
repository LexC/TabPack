// @ts-check
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  capturedPage,
  constants,
  createFakeContext,
  installFetch,
  makePlan,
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

const CSS = { "content-type": "text/css" };

/**
 * Capture tab 1 of a one-page plan in `mode` with the given serializer output.
 * @param {string} mode
 * @param {ReturnType<typeof capturedPage>} page
 * @param {Parameters<typeof createFakeContext>[0]=} overrides
 */
async function capture(mode, page, overrides = {}) {
  const context = createFakeContext({ mode, pages: { 1: page }, ...overrides });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const group = plan.groups[0];
  const file = group.files[0];
  const htmlPackage = await withTimeout(context.htmlCapture.createCompleteHtmlPackage(group, file, file.assetFolderName, mode));
  /** @type {Record<string, string>} */
  const assets = {};
  for (const asset of htmlPackage.assets) {
    assets[asset.fileName] = await asset.blob.text();
  }
  return { context, htmlPackage, assets, html: await htmlPackage.htmlBlob.text() };
}

test("relevant mode stores stylesheets with their url() references made absolute", async () => {
  const fetchStub = useFetch({
    "https://site.example/css/style.css": { body: "body{background:url(../img/bg.png)}", headers: CSS }
  });

  const { htmlPackage, assets } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/css/style.css", fileName: "style.css", kind: "style" }]
  }));

  assert.deepEqual(Object.keys(assets), ["style.css"]);
  assert.equal(assets["style.css"], "body{background:url(\"https://site.example/img/bg.png\")}");
  assert.deepEqual(fetchStub.calls.map((call) => call.url), ["https://site.example/css/style.css"]);
  assert.equal(htmlPackage.failures.length, 0);
});

test("all-assets mode downloads nested CSS assets and rewrites them to local names", async () => {
  useFetch({
    "https://site.example/css/style.css": {
      body: "@import \"theme.css\";\nbody{background:url('../img/bg.png')}",
      headers: CSS
    },
    "https://site.example/css/theme.css": { body: "h1{background:url(/img/h1.png)}", headers: CSS },
    "https://site.example/img/bg.png": "BG",
    "https://site.example/img/h1.png": "H1"
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/css/style.css", fileName: "style.css", kind: "style" }]
  }));

  assert.deepEqual(Object.keys(assets).sort(), ["bg.png", "h1.png", "style.css", "theme.css"]);
  assert.equal(assets["style.css"], "@import \"theme.css\";\nbody{background:url(\"bg.png\")}");
  assert.equal(assets["theme.css"], "h1{background:url(\"h1.png\")}");
  assert.equal(assets["bg.png"], "BG");
});

test("all-assets mode encodes nested local references but stores the unencoded name", async () => {
  useFetch({
    "https://site.example/css/style.css": {
      body: "@font-face{src:url('font%20file.woff2')}\n@import \"100%25 more.css\";",
      headers: CSS
    },
    "https://site.example/css/font%20file.woff2": "FONT",
    "https://site.example/css/100%25%20more.css": { body: "p{}", headers: CSS }
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/css/style.css", fileName: "style.css", kind: "style" }]
  }));

  assert.equal(assets["font file.woff2"], "FONT");
  assert.equal(assets["100% more.css"], "p{}");
  assert.match(assets["style.css"], /url\("font%20file\.woff2"\)/);
  assert.match(assets["style.css"], /@import "100%25%20more\.css"/);
  assert.doesNotMatch(assets["style.css"], /font file/);
});

test("a failed asset fetch is reported and the page is still produced", async () => {
  useFetch({
    "https://site.example/ok.png": "OK",
    "https://site.example/broken.png": { body: "nope", status: 500 },
    "https://site.example/offline.png": new TypeError("Failed to fetch")
  });

  const { htmlPackage, assets, html } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: [
      { url: "https://site.example/ok.png", fileName: "ok.png", kind: "image" },
      { url: "https://site.example/broken.png", fileName: "broken.png", kind: "image" },
      { url: "https://site.example/offline.png", fileName: "offline.png", kind: "image" }
    ]
  }));

  assert.deepEqual(Object.keys(assets), ["ok.png"]);
  assert.deepEqual(htmlPackage.failures.map((/** @type {any} */ failure) => [failure.fileName, failure.error]), [
    ["broken.png", "HTTP 500"],
    ["offline.png", "Failed to fetch"]
  ]);
  assert.match(html, /Asset failures: 2/);
});

test("html mode never fetches assets and adds the TabPack metadata comment", async () => {
  const fetchStub = useFetch({});

  const { htmlPackage, html, context } = await capture(constants.HTML_PAGE_MODE, capturedPage());

  assert.equal(fetchStub.calls.length, 0);
  assert.equal(htmlPackage.assets.length, 0);
  assert.match(html, /<html><!--|<html>\n<!--/);
  assert.match(html, /TabPack HTML page with online assets export/);
  assert.equal(context.browserApi.executeScript.calls[0][0].args[0].assetMode, constants.HTML_ASSET_NONE);
});

test("a serializer result without html is rejected", async () => {
  const context = createFakeContext({ pages: { 1: () => ({ nothing: true }) } });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const group = plan.groups[0];

  await assert.rejects(
    context.htmlCapture.createCompleteHtmlPackage(group, group.files[0], "1_files", constants.HTML_RELEVANT_ASSETS_MODE),
    /did not return an HTML snapshot/
  );
});

test("capture rejects with a clear message when chrome.scripting is missing", async () => {
  const chromeGlobal = /** @type {any} */ (globalThis).chrome;
  const scripting = chromeGlobal.scripting;
  delete chromeGlobal.scripting;
  cleanups.push(() => {
    chromeGlobal.scripting = scripting;
  });
  const context = createFakeContext();
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const group = plan.groups[0];

  await assert.rejects(
    context.htmlCapture.createCompleteHtmlPackage(group, group.files[0], "1_files", constants.HTML_RELEVANT_ASSETS_MODE),
    /HTML export needs the scripting API\. Reload TabPack from your browser's extensions page, then reopen TabPack\./
  );
  assert.equal(context.browserApi.executeScript.calls.length, 0);
});

test("the serializer runs through chrome.scripting with the page options", async () => {
  const context = createFakeContext();
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const group = plan.groups[0];

  await context.htmlCapture.createCompleteHtmlPackage(group, group.files[0], "1_files", constants.HTML_RELEVANT_ASSETS_MODE);

  const calls = context.browserApi.executeScript.calls;
  assert.equal(calls.length, 1);
  const [options] = calls[0];
  assert.deepEqual(options.target, { tabId: group.files[0].tabId });
  assert.equal(typeof options.func, "function");
  assert.equal(options.args.length, 1);
  assert.equal(options.args[0].assetFolderName, "1_files");
});

test("a stylesheet asset never takes a name the serializer already wrote into the HTML", async () => {
  useFetch({
    "https://site.example/style.css": { body: "body{background:url(https://cdn.example/x/logo.png)}", headers: CSS },
    "https://cdn.example/x/logo.png": "CDN-LOGO",
    "https://site.example/logo.png": "PAGE-LOGO"
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    html: "<!DOCTYPE html>\n<html><body><img src=\"./1_files/logo.png\"></body></html>\n",
    resources: [
      { url: "https://site.example/style.css", fileName: "style.css", kind: "style" },
      { url: "https://site.example/logo.png", fileName: "logo.png", kind: "image" }
    ]
  }));

  assert.equal(assets["logo.png"], "PAGE-LOGO");
  assert.equal(assets["logo (1).png"], "CDN-LOGO");
  assert.equal(assets["style.css"], "body{background:url(\"logo%20(1).png\")}");
});

test("a stylesheet reference to a page resource shares its fetch and its serializer name", async () => {
  const fetchStub = useFetch({
    "https://site.example/style.css": { body: "body{background:url(/img/logo.png)}", headers: CSS },
    "https://site.example/img/logo.png": "LOGO"
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [
      { url: "https://site.example/style.css", fileName: "style.css", kind: "style" },
      { url: "https://site.example/img/logo.png", fileName: "logo.png", kind: "image" }
    ]
  }));

  assert.deepEqual(Object.keys(assets).sort(), ["logo.png", "style.css"]);
  assert.equal(assets["style.css"], "body{background:url(\"logo.png\")}");
  assert.equal(fetchStub.calls.filter((call) => call.url.endsWith("/img/logo.png")).length, 1);
});

test("nested assets whose long names collide get distinct local names", async () => {
  const longName = `${"a".repeat(125)}.png`;
  useFetch({
    "https://site.example/style.css": {
      body: `.a{background:url(/img/${longName}?v=1)} .b{background:url(/img/${longName}?v=2)}`,
      headers: CSS
    },
    [`https://site.example/img/${longName}?v=1`]: "ONE",
    [`https://site.example/img/${longName}?v=2`]: "TWO"
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/style.css", fileName: "style.css", kind: "style" }]
  }));

  const names = Object.keys(assets).filter((name) => name !== "style.css");
  assert.equal(names.length, 2);
  assert.ok(names.every((name) => name.length <= 120));
  assert.ok(names[1].endsWith(" (1).png"));
  assert.deepEqual(names.map((name) => assets[name]), ["ONE", "TWO"]);
});
/** @param {string} name */
function styleResource(name) {
  return { url: `https://site.example/css/${name}`, fileName: name, kind: "style" };
}

test("stylesheets that import each other finish and reference each other locally", async () => {
  useFetch({
    "https://site.example/css/a.css": { body: "@import \"b.css\";\na{color:red}", headers: CSS },
    "https://site.example/css/b.css": { body: "@import \"a.css\";\nb{color:blue}", headers: CSS }
  });

  const { assets, htmlPackage } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("a.css")]
  }));

  assert.deepEqual(Object.keys(assets).sort(), ["a.css", "b.css"]);
  assert.match(assets["a.css"], /@import "b\.css"/);
  assert.match(assets["b.css"], /@import "a\.css"/);
  assert.equal(htmlPackage.failures.length, 0);
});

test("a stylesheet that imports itself finishes", async () => {
  useFetch({
    "https://site.example/css/self.css": { body: "@import url(self.css);\np{margin:0}", headers: CSS }
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("self.css")]
  }));

  assert.equal(assets["self.css"], "@import url(\"self.css\");\np{margin:0}");
});

test("a longer stylesheet cycle (A, B, C, back to A) finishes", async () => {
  useFetch({
    "https://site.example/css/a.css": { body: "@import \"b.css\";", headers: CSS },
    "https://site.example/css/b.css": { body: "@import \"c.css\";", headers: CSS },
    "https://site.example/css/c.css": { body: "@import \"a.css\";", headers: CSS }
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("a.css")]
  }));

  assert.deepEqual(Object.keys(assets).sort(), ["a.css", "b.css", "c.css"]);
  assert.match(assets["c.css"], /@import "a\.css"/);
});

test("diamond imports fetch the shared stylesheet once", async () => {
  const fetchStub = useFetch({
    "https://site.example/css/a.css": { body: "@import \"b.css\";\n@import \"c.css\";", headers: CSS },
    "https://site.example/css/b.css": { body: "@import \"d.css\";", headers: CSS },
    "https://site.example/css/c.css": { body: "@import \"d.css\";", headers: CSS },
    "https://site.example/css/d.css": { body: "d{}", headers: CSS }
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("a.css")]
  }));

  assert.deepEqual(Object.keys(assets).sort(), ["a.css", "b.css", "c.css", "d.css"]);
  assert.equal(fetchStub.calls.filter((call) => call.url.endsWith("/d.css")).length, 1);
  assert.match(assets["c.css"], /@import "d\.css"/);
});

test("nested assets past the per-page limit are skipped, reported and stay online", async () => {
  const fetchStub = useFetch({
    "https://site.example/css/style.css": {
      body: ".a{background:url(a.png)} .b{background:url(b.png)} .c{background:url(c.png)}",
      headers: CSS
    },
    "https://site.example/css/a.png": "A",
    "https://site.example/css/b.png": "B",
    "https://site.example/css/c.png": "C"
  });

  const { assets, htmlPackage } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("style.css")]
  }), { constants: { MAX_ASSETS_PER_PAGE: 2 } });

  assert.deepEqual(Object.keys(assets).sort(), ["a.png", "style.css"]);
  assert.match(assets["style.css"], /url\("a\.png"\)/);
  assert.match(assets["style.css"], /url\("https:\/\/site\.example\/css\/b\.png"\)/);
  assert.match(assets["style.css"], /url\("https:\/\/site\.example\/css\/c\.png"\)/);
  assert.deepEqual(htmlPackage.failures.map((/** @type {any} */ failure) => failure.error), [
    "Skipped: per-page asset limit reached",
    "Skipped: per-page asset limit reached"
  ]);
  assert.equal(fetchStub.calls.some((call) => call.url.endsWith("/b.png")), false);
});

test("page resources past the per-page limit keep their online URL in the HTML", async () => {
  useFetch({ "https://site.example/one.png": "1", "https://site.example/two.png": "2" });

  const { assets, html, htmlPackage } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    html: "<!DOCTYPE html>\n<html><body><img src=\"./1_files/one.png\"><img src=\"./1_files/two.png\"></body></html>\n",
    resources: [
      { url: "https://site.example/one.png", fileName: "one.png", kind: "image" },
      { url: "https://site.example/two.png", fileName: "two.png", kind: "image" }
    ]
  }), { constants: { MAX_ASSETS_PER_PAGE: 1 } });

  assert.deepEqual(Object.keys(assets), ["one.png"]);
  assert.match(html, /src="\.\/1_files\/one\.png"/);
  assert.match(html, /src="https:\/\/site\.example\/two\.png"/);
  assert.equal(htmlPackage.failures.length, 1);
});

test("a response whose content-length is over the per-asset limit is not read", async () => {
  let pulled = false;
  let cancelled = false;
  useFetch({
    "https://site.example/huge.mp4": () => ({
      body: /** @type {any} */ (new ReadableStream({
        pull(controller) {
          pulled = true;
          controller.enqueue(new Uint8Array(10));
        },
        cancel() {
          cancelled = true;
        }
      }, { highWaterMark: 0 })),
      headers: { "content-length": String(60 * 1024 * 1024) }
    })
  });

  const { assets, htmlPackage } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/huge.mp4", fileName: "huge.mp4", kind: "media" }]
  }));

  assert.deepEqual(Object.keys(assets), []);
  assert.equal(pulled, false);
  assert.equal(cancelled, true);
  assert.equal(htmlPackage.failures[0].error, "Skipped: asset is larger than 50 MB");
});

test("assets that would exceed the per-asset or per-page byte limits are skipped", async () => {
  useFetch({
    "https://site.example/a.bin": "x".repeat(60),
    "https://site.example/b.bin": "y".repeat(60),
    "https://site.example/big.bin": "z".repeat(150)
  });

  const { assets, htmlPackage } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: ["a.bin", "big.bin", "b.bin"].map((name) => ({ url: `https://site.example/${name}`, fileName: name, kind: "asset" }))
  }), { constants: { MAX_ASSET_BYTES: 100, MAX_PAGE_ASSET_BYTES: 100 } });

  assert.deepEqual(Object.keys(assets), ["a.bin"]);
  assert.deepEqual(htmlPackage.failures.map((/** @type {any} */ failure) => [failure.fileName, failure.skipped]), [
    ["big.bin", true],
    ["b.bin", true]
  ]);
});

test("stylesheet nesting deeper than the limit is made absolute past the limit", async () => {
  const fetchStub = useFetch({
    "https://site.example/css/s0.css": { body: "@import \"s1.css\";", headers: CSS },
    "https://site.example/css/s1.css": { body: "@import \"s2.css\";", headers: CSS },
    "https://site.example/css/s2.css": { body: "@import \"s3.css\";\nb{background:url(deep.png)}", headers: CSS },
    "https://site.example/css/s3.css": { body: "s3{}", headers: CSS }
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("s0.css")]
  }), { constants: { MAX_CSS_NESTING_DEPTH: 2 } });

  assert.deepEqual(Object.keys(assets).sort(), ["s0.css", "s1.css", "s2.css"]);
  assert.match(assets["s1.css"], /@import "s2\.css"/);
  assert.match(assets["s2.css"], /@import "https:\/\/site\.example\/css\/s3\.css"/);
  assert.match(assets["s2.css"], /url\("https:\/\/site\.example\/css\/deep\.png"\)/);
  assert.equal(fetchStub.calls.some((call) => call.url.endsWith("/s3.css")), false);
});

test("a failed nested asset keeps an absolute online URL in the stored stylesheet", async () => {
  useFetch({
    "https://site.example/css/style.css": { body: "p{background:url(../img/missing.png)}", headers: CSS }
  });

  const { assets, htmlPackage } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("style.css")]
  }));

  assert.equal(assets["style.css"], "p{background:url(\"https://site.example/img/missing.png\")}");
  assert.equal(htmlPackage.failures[0].error, "HTTP 404");
});

/** @param {number} count */
function imageResources(count) {
  return Array.from({ length: count }, (_value, index) => ({
    url: `https://site.example/img/${index}.png`,
    fileName: `${index}.png`,
    kind: "image"
  }));
}

test("leaf assets download in parallel up to the concurrency limit", async () => {
  /** @type {Record<string, any>} */
  const routes = {};
  for (let index = 0; index < 20; index += 1) {
    routes[`https://site.example/img/${index}.png`] = { body: `IMG${index}`, delayMs: 15 };
  }
  const fetchStub = useFetch(routes);

  const { assets } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({ resources: imageResources(20) }));

  assert.equal(Object.keys(assets).length, 20);
  assert.equal(fetchStub.stats.maxInFlight, 6);
});

test("the concurrency limit can be configured", async () => {
  /** @type {Record<string, any>} */
  const routes = {};
  for (let index = 0; index < 8; index += 1) {
    routes[`https://site.example/img/${index}.png`] = { body: "x", delayMs: 10 };
  }
  const fetchStub = useFetch(routes);

  await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({ resources: imageResources(8) }), {
    constants: { ASSET_FETCH_CONCURRENCY: 2 }
  });

  assert.equal(fetchStub.stats.maxInFlight, 2);
});

test("asset names and order do not depend on which download finishes first", async () => {
  const cssBody = [0, 1, 2, 3, 4, 5].map((index) => `.i${index}{background:url(/same/name.png?v=${index})}`).join("\n");
  /** @param {() => number} delayFor */
  function routesWithDelays(delayFor) {
    /** @type {Record<string, any>} */
    const routes = {
      "https://site.example/css/style.css": { body: cssBody, headers: CSS, delayMs: delayFor() }
    };
    for (let index = 0; index < 6; index += 1) {
      routes[`https://site.example/same/name.png?v=${index}`] = { body: `V${index}`, delayMs: delayFor() };
      routes[`https://site.example/img/${index}.png`] = { body: `P${index}`, delayMs: delayFor() };
    }
    return routes;
  }
  const resources = [...imageResources(3), styleResource("style.css"), ...imageResources(6).slice(3)];

  /** @type {Array<Array<[string, string]>>} */
  const runs = [];
  for (const delayFor of [() => 1, () => Math.floor(Math.random() * 20), () => Math.floor(Math.random() * 20)]) {
    const fetchStub = installFetch(routesWithDelays(delayFor));
    try {
      const { htmlPackage } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({ resources }));
      runs.push(await Promise.all(htmlPackage.assets.map(async (/** @type {any} */ asset) => /** @type {[string, string]} */ ([asset.fileName, await asset.blob.text()]))));
    } finally {
      fetchStub.restore();
    }
  }

  assert.deepEqual(runs[1], runs[0]);
  assert.deepEqual(runs[2], runs[0]);
  assert.deepEqual(runs[0].map(([fileName]) => fileName), [
    "0.png", "1.png", "2.png", "style.css",
    "name.png", "name (1).png", "name (2).png", "name (3).png", "name (4).png", "name (5).png",
    "3.png", "4.png", "5.png"
  ]);
  assert.equal(runs[0].find(([fileName]) => fileName === "name (3).png")?.[1], "V3");
});

test("stopping mid-capture rejects with AbortError and starts no new downloads", async () => {
  /** @type {Record<string, any>} */
  const routes = {};
  for (let index = 0; index < 20; index += 1) {
    routes[`https://site.example/img/${index}.png`] = { body: "x", delayMs: 40 };
  }
  const fetchStub = useFetch(routes);
  const context = createFakeContext({ mode: constants.HTML_RELEVANT_ASSETS_MODE, pages: { 1: capturedPage({ resources: imageResources(20) }) } });
  const plan = makePlan(context, { groups: { Research: ["One"] } });
  const file = plan.groups[0].files[0];

  const capturePromise = context.htmlCapture.createCompleteHtmlPackage(plan.groups[0], file, file.assetFolderName, constants.HTML_RELEVANT_ASSETS_MODE);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const startedBeforeStop = fetchStub.calls.length;
  context.state.stopRequested = true;
  context.state.exportAbortController.abort();

  await assert.rejects(withTimeout(capturePromise), { name: "AbortError" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(startedBeforeStop, 6);
  assert.equal(fetchStub.calls.length, startedBeforeStop);
});

test("@import url() without a .css extension is still followed as a stylesheet", async () => {
  useFetch({
    "https://site.example/css/style.css": { body: "@import url(https://fonts.example/css?family=Sans);", headers: CSS },
    "https://fonts.example/css?family=Sans": { body: "@font-face{src:url(https://fonts.example/sans.woff2)}", headers: CSS },
    "https://fonts.example/sans.woff2": "FONT"
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [styleResource("style.css")]
  }));

  assert.equal(assets["sans.woff2"], "FONT");
  assert.equal(assets["css.css"], "@font-face{src:url(\"sans.woff2\")}");
  assert.equal(assets["style.css"], "@import url(\"css.css\");");
});

test("a leaf asset that turns out to be CSS keeps its references online", async () => {
  useFetch({
    "https://site.example/data/theme": { body: "p{background:url(bg.png)}", headers: CSS }
  });

  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/data/theme", fileName: "theme", kind: "asset" }]
  }));

  assert.equal(assets.theme, "p{background:url(\"https://site.example/data/bg.png\")}");
});

test("asset requests carry cookies only to the page's own origin and never reach private hosts", async () => {
  const fetchStub = useFetch({
    "https://site.example/own.png": "OWN",
    "https://cdn.example/lib.png": "CDN",
    "http://localhost:8080/admin.png": "SECRET",
    "http://192.168.1.1/config.bin": "SECRET"
  });

  const { assets, html, htmlPackage } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    url: "https://site.example/page.html",
    html: "<!DOCTYPE html>\n<html><body><img src=\"./1_files/admin.png\"><img src=\"./1_files/own.png\"></body></html>\n",
    resources: [
      { url: "https://site.example/own.png", fileName: "own.png", kind: "image" },
      { url: "https://cdn.example/lib.png", fileName: "lib.png", kind: "image" },
      { url: "http://localhost:8080/admin.png", fileName: "admin.png", kind: "image" },
      { url: "http://192.168.1.1/config.bin", fileName: "config.bin", kind: "asset" }
    ]
  }));

  assert.deepEqual(fetchStub.calls.map((call) => [call.url, call.init.credentials]), [
    ["https://site.example/own.png", "include"],
    ["https://cdn.example/lib.png", "omit"]
  ]);
  assert.deepEqual(Object.keys(assets).sort(), ["lib.png", "own.png"]);
  assert.deepEqual(htmlPackage.failures.map((/** @type {any} */ failure) => failure.fileName), ["admin.png", "config.bin"]);
  assert.ok(htmlPackage.failures.every((/** @type {any} */ failure) => /private-network/.test(failure.error)));
  // The blocked image keeps its online URL in the HTML.
  assert.match(html, /src="http:\/\/localhost:8080\/admin\.png"/);
});

test("stylesheet-nested private-network assets are blocked too", async () => {
  const fetchStub = useFetch({
    "https://site.example/style.css": { body: "a{background:url(http://10.0.0.5/x.png)}", headers: CSS }
  });

  const { assets, htmlPackage } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/style.css", fileName: "style.css", kind: "style" }]
  }));

  assert.equal(fetchStub.calls.length, 1);
  assert.equal(assets["style.css"], "a{background:url(\"http://10.0.0.5/x.png\")}");
  assert.match(htmlPackage.failures[0].error, /private-network/);
});

test("a same-origin redirect is followed without cookies", async () => {
  const fetchStub = useFetch({
    "https://site.example/go/logo.png": { redirectTo: "https://tracker.example/logo.png" },
    "https://tracker.example/logo.png": "LOGO"
  });

  const { assets } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/go/logo.png", fileName: "logo.png", kind: "image" }]
  }));

  assert.equal(assets["logo.png"], "LOGO");
  assert.deepEqual(fetchStub.calls.map((call) => [call.url, call.init.credentials, call.init.redirect]), [
    ["https://site.example/go/logo.png", "include", "manual"],
    ["https://site.example/go/logo.png", "omit", "follow"],
    ["https://tracker.example/logo.png", "omit", "follow"]
  ]);
});

test("an asset that redirects to a private-network address is discarded", async () => {
  useFetch({
    "https://cdn.example/x.png": { redirectTo: "http://192.168.0.10/x.png" },
    "http://192.168.0.10/x.png": "PRIVATE"
  });

  const { assets, htmlPackage } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://cdn.example/x.png", fileName: "x.png", kind: "image" }]
  }));

  assert.deepEqual(Object.keys(assets), []);
  assert.equal(htmlPackage.failures[0].error, "Skipped: asset redirected to a private-network address");
});

test("a page on a private host may load assets from private hosts", async () => {
  const fetchStub = useFetch({ "http://192.168.1.20/a.png": "A" });

  const { assets } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    url: "http://intranet/home",
    resources: [{ url: "http://192.168.1.20/a.png", fileName: "a.png", kind: "image" }]
  }));

  assert.equal(assets["a.png"], "A");
  assert.equal(fetchStub.calls[0].init.credentials, "omit");
});

test("a hostile page title can't end the metadata comment or expand replacement patterns", async () => {
  const context = createFakeContext({ mode: constants.HTML_PAGE_MODE });
  const title = "---><script>alert(1)</script> $' $& $`";
  const plan = makePlan(context, { groups: { "Group--!>": [title] } });
  const group = plan.groups[0];
  const file = group.files[0];

  const htmlPackage = await withTimeout(context.htmlCapture.createCompleteHtmlPackage(group, file, file.referenceAssetFolderName, constants.HTML_PAGE_MODE));
  const html = await htmlPackage.htmlBlob.text();
  const comment = /<!--\n([\s\S]*?)-->/.exec(html);

  assert.ok(comment, "metadata comment present");
  assert.equal(comment[1].includes("--"), false);
  assert.match(comment[1], /Original title: - - -><script>alert\(1\)<\/script>/);
  assert.match(comment[1], /\$' \$& \$`/);
  // The comment closes exactly once, right before the page's own markup.
  assert.match(html.slice(comment.index + comment[0].length), /^<head><\/head><body>Captured<\/body><\/html>/);
});

test("CSS url() rewriting stays fast on hostile whitespace and unterminated url( runs", async () => {
  const hostileCss = `a{background:url(${" ".repeat(20000)}}\n${"url(a".repeat(20000)}\nb{background:url( "ok.png" )}`;
  useFetch({
    "https://site.example/css/style.css": { body: hostileCss, headers: CSS },
    "https://site.example/css/ok.png": "PNG"
  });

  const started = Date.now();
  const { assets } = await capture(constants.HTML_ALL_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/css/style.css", fileName: "style.css", kind: "style" }]
  }));

  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  assert.equal(assets["ok.png"], "PNG");
  assert.match(assets["style.css"], /url\("ok\.png"\)/);
});

test("a response without content-length stops being read once it passes the per-asset limit", async () => {
  let pulls = 0;
  let cancelled = false;
  useFetch({
    "https://site.example/endless.bin": () => ({
      body: /** @type {any} */ (new ReadableStream({
        pull(controller) {
          pulls += 1;
          controller.enqueue(new Uint8Array(64));
        },
        cancel() {
          cancelled = true;
        }
      }, { highWaterMark: 0 }))
    })
  });

  const { assets, htmlPackage } = await capture(constants.HTML_RELEVANT_ASSETS_MODE, capturedPage({
    resources: [{ url: "https://site.example/endless.bin", fileName: "endless.bin", kind: "asset" }]
  }), { constants: { MAX_ASSET_BYTES: 1000 } });

  assert.deepEqual(Object.keys(assets), []);
  assert.equal(cancelled, true);
  assert.ok(pulls <= 20, `read ${pulls} chunks`);
  assert.equal(htmlPackage.failures[0].skipped, true);
  assert.match(htmlPackage.failures[0].error, /^Skipped: asset is larger than/);
});
