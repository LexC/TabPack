// @ts-check
import { test, expect, chromium } from "@playwright/test";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const serializerPath = path.join(repoRoot, "extension/export/page-serializer.js");

test("local asset path serialization does not trigger live page asset requests", async () => {
  /** @type {string[]} */
  const requests = [];
  const server = http.createServer((request, response) => {
    const pathName = new URL(request.url || "/", "http://127.0.0.1").pathname;
    requests.push(pathName);
    response.setHeader("cache-control", "no-store, max-age=0");

    if (pathName === "/page.html") {
      response.writeHead(200, {
        "content-type": "text/html;charset=utf-8"
      });
      response.end(`<!doctype html>
        <html>
          <head>
            <title>Serializer Probe</title>
            <link rel="stylesheet" href="/style.css">
          </head>
          <body>
            <button type="button" aria-label="Upload from mobile">Upload from mobile</button>
            <img src="/image.png" alt="">
            <iframe src="/frame.html"></iframe>
            <script src="/script.js"></script>
          </body>
        </html>`);
      return;
    }

    if (pathName === "/style.css") {
      response.writeHead(200, {
        "content-type": "text/css;charset=utf-8"
      });
      response.end("body { background-image: url('/background.png'); }");
      return;
    }

    if (pathName === "/script.js") {
      response.writeHead(200, {
        "content-type": "application/javascript;charset=utf-8"
      });
      response.end("window.__tabPackSerializerProbe = true;");
      return;
    }

    response.writeHead(200, {
      "content-type": "text/plain;charset=utf-8"
    });
    response.end("ok");
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The local serializer test server did not return a TCP address.");
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}/page.html`, {
      waitUntil: "networkidle"
    });
    await page.waitForTimeout(300);
    requests.length = 0;

    await page.addScriptTag({
      path: serializerPath
    });
    const capturedPage = await page.evaluate(() => {
      return /** @type {any} */ (window).serializeCompleteHtmlInPage({
        assetMode: "relevant",
        assetFolderName: "x_files"
      });
    });
    await page.waitForTimeout(700);

    expect(capturedPage.html).toContain("./x_files/image.png");
    expect(capturedPage.html).toContain("Upload from mobile");
    expect(capturedPage.html).toContain("aria-label=\"Upload from mobile\"");
    expect(requests.filter((pathName) => pathName !== "/favicon.ico")).toEqual([]);
  } finally {
    await browser.close();
    await new Promise((resolve) => {
      server.close(() => resolve(undefined));
    });
  }
});

const constantsPath = path.join(repoRoot, "extension/shared/constants.js");
const helpersPath = path.join(repoRoot, "extension/shared/export-helpers.js");

/**
 * Serve `routes` (path -> HTML/CSS/text body or { body, type }) on 127.0.0.1,
 * open `pagePath` in a fresh browser, inject the serializer and the shared
 * helpers, and run `fn` with the page.
 *
 * @template T
 * @param {Record<string, string | { body: string | Buffer, type?: string }>} routes
 * @param {string} pagePath
 * @param {(page: import("@playwright/test").Page, baseUrl: string) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withSerializerPage(routes, pagePath, fn) {
  const server = http.createServer((request, response) => {
    const pathName = new URL(request.url || "/", "http://127.0.0.1").pathname;
    const route = routes[pathName];
    if (route === undefined) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("missing");
      return;
    }
    const spec = typeof route === "string" ? { body: route } : route;
    const type = spec.type || (pathName.endsWith(".css") ? "text/css" : "text/html;charset=utf-8");
    response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    response.end(spec.body);
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The local serializer test server did not return a TCP address.");
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${baseUrl}${pagePath}`, { waitUntil: "networkidle" });
    await page.addScriptTag({ path: serializerPath });
    await page.addScriptTag({ path: constantsPath });
    await page.addScriptTag({ path: helpersPath });
    return await fn(page, baseUrl);
  } finally {
    await browser.close();
    await new Promise((resolve) => {
      server.close(() => resolve(undefined));
    });
  }
}

test("serializer asset file names match the shared TabPackExportHelpers names", async () => {
  const assetPaths = [
    "/a/CON.png",
    "/a/..leading.png",
    "/a/trailing%20%20",
    "/a/in%3Avalid%3F.png",
    `/a/${"L".repeat(130)}.png`,
    "/x/logo.png",
    "/y/logo.png",
    "/z/Logo.PNG",
    "/a/",
    "/b/"
  ];
  const pageHtml = `<!doctype html><html><head><title>Parity</title></head><body>
    ${assetPaths.map((assetPath) => `<img src="${assetPath}" alt="">`).join("\n")}
  </body></html>`;

  const { actual, expected } = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", (page) => {
    return page.evaluate((paths) => {
      const win = /** @type {any} */ (window);
      const capturedPage = win.serializeCompleteHtmlInPage({ assetMode: "relevant", assetFolderName: "p_files" });
      const helpers = win.TabPackExportHelpers;
      const used = new Set();
      const expectedNames = paths.map((assetPath) => {
        const pathname = new URL(assetPath, window.location.href).pathname;
        const segment = decodeURIComponent(pathname.slice(pathname.lastIndexOf("/") + 1));
        const candidate = helpers.sanitizeAssetFileName(segment) || "asset";
        return helpers.uniquifyAssetFileName(helpers.trimAssetFileName(candidate), used);
      });
      return {
        actual: capturedPage.resources.map((/** @type {any} */ resource) => resource.fileName),
        expected: expectedNames
      };
    }, assetPaths);
  });

  expect(actual).toEqual(expected);
  expect(actual).toContain("CON.png_asset");
  expect(actual).toContain("logo (1).png");
  expect(actual).toContain("Logo (2).PNG");
  expect(actual).toContain("asset (1)");
});

test("serializer returns distinct names for long colliding asset names", async () => {
  const segment = `${"s".repeat(121)}.png`;
  expect(segment.length).toBe(125);
  const pageHtml = `<!doctype html><html><body>
    <img src="/img/${segment}?v=1" alt=""><img src="/img/${segment}?v=2" alt="">
  </body></html>`;

  const names = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", (page) => {
    return page.evaluate(() => {
      const capturedPage = /** @type {any} */ (window).serializeCompleteHtmlInPage({ assetMode: "relevant", assetFolderName: "p_files" });
      return capturedPage.resources.map((/** @type {any} */ resource) => resource.fileName);
    });
  });

  expect(names).toHaveLength(2);
  expect(new Set(names).size).toBe(2);
  for (const name of names) {
    expect(name.length).toBeLessThanOrEqual(120);
  }
  expect(names[1].endsWith(" (1).png")).toBe(true);
});

test("local references are URL-encoded per segment while resource names stay unencoded", async () => {
  const pageHtml = `<!doctype html><html><head>
    <style>body { background: url("/100%25.png"); }</style>
  </head><body>
    <img id="plain" src="/a%20b.png" alt="">
    <img id="hash" src="/x%23y.png" alt="">
    <img id="set" src="/a%20b.png" srcset="/a%20b.png 1x, /x%23y.png 2x" alt="">
  </body></html>`;

  const result = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", (page) => {
    return page.evaluate(() => {
      const capturedPage = /** @type {any} */ (window).serializeCompleteHtmlInPage({
        assetMode: "all",
        assetFolderName: "C# Tips (1)_files"
      });
      const parsed = new DOMParser().parseFromString(capturedPage.html, "text/html");
      return {
        plain: parsed.getElementById("plain")?.getAttribute("src"),
        hash: parsed.getElementById("hash")?.getAttribute("src"),
        srcset: parsed.getElementById("set")?.getAttribute("srcset"),
        style: parsed.querySelector("style")?.textContent,
        names: capturedPage.resources.map((/** @type {any} */ resource) => resource.fileName)
      };
    });
  });

  expect(result.plain).toBe("./C%23%20Tips%20(1)_files/a%20b.png");
  expect(result.hash).toBe("./C%23%20Tips%20(1)_files/x%23y.png");
  expect(result.style).toContain("url(\"./C%23%20Tips%20(1)_files/100%25.png\")");
  const candidates = (result.srcset || "").split(", ");
  expect(candidates).toHaveLength(2);
  for (const candidate of candidates) {
    expect(candidate.split(" ")).toHaveLength(2);
  }
  expect(result.names.sort()).toEqual(["100%.png", "a b.png", "x#y.png"]);
});

test("a saved page whose asset folder name contains # and spaces loads its assets from disk", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  // 1x1 transparent PNG.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const pageHtml = `<!doctype html><html><head><title>C# Tips</title></head><body>
    <img id="logo" src="/img/logo%20mark.png" alt="">
  </body></html>`;
  const folder = "C# Tips 100%_files";

  const capturedPage = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", (page) => {
    return page.evaluate((assetFolderName) => {
      return /** @type {any} */ (window).serializeCompleteHtmlInPage({ assetMode: "relevant", assetFolderName });
    }, folder);
  });

  const outputDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "tabpack-encoded-"));
  try {
    await fs.mkdir(path.join(outputDirectory, folder));
    for (const resource of capturedPage.resources) {
      await fs.writeFile(path.join(outputDirectory, folder, resource.fileName), png);
    }
    const htmlPath = path.join(outputDirectory, "C# Tips 100%.html");
    await fs.writeFile(htmlPath, capturedPage.html);

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(pathToFileURL(htmlPath).href);
      const width = await page.locator("#logo").evaluate((image) => {
        const img = /** @type {HTMLImageElement} */ (image);
        return img.decode().then(() => img.naturalWidth, () => 0);
      });
      expect(width).toBe(1);
    } finally {
      await browser.close();
    }
  } finally {
    await fs.rm(outputDirectory, { recursive: true, force: true });
  }
});

/**
 * Serialize the page at `/page.html` and parse the result back.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} assetMode
 */
function serializeInPage(page, assetMode = "relevant") {
  return page.evaluate((mode) => {
    return /** @type {any} */ (window).serializeCompleteHtmlInPage({ assetMode: mode, assetFolderName: "p_files" });
  }, assetMode);
}

test("A: rules added with insertRule to an empty <style> are saved", async () => {
  const pageHtml = `<!doctype html><html><head><style id="css-in-js"></style></head><body>
    <script>
      const sheet = document.getElementById("css-in-js").sheet;
      sheet.insertRule("body{background:rgb(1,2,3)}");
      sheet.insertRule(".hero{background-image:url(img.png)}", 1);
    </script>
  </body></html>`;

  const pages = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    return {
      relevant: await serializeInPage(page, "relevant"),
      all: await serializeInPage(page, "all")
    };
  });

  expect(pages.relevant.html).toContain("rgb(1, 2, 3)");
  // Recovered rules go through the same URL rewriting as the rest of the page.
  expect(pages.all.html).toContain("url(\"./p_files/img.png\")");
  expect(pages.all.resources.map((/** @type {any} */ resource) => resource.fileName)).toContain("img.png");
});

test("A: an unchanged <style> keeps its original text exactly", async () => {
  const cssText = ".box{-webkit-box-flex:1;display:-webkit-box}\n::-moz-selection{color:red}\n.box{color:blue}";
  const pageHtml = `<!doctype html><html><head><style id="plain">${cssText}</style></head><body></body></html>`;

  const text = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    const capturedPage = await serializeInPage(page, "none");
    return page.evaluate((html) => {
      return new DOMParser().parseFromString(html, "text/html").getElementById("plain")?.textContent;
    }, capturedPage.html);
  });

  expect(text).toBe(cssText);
});

test("B: document adoptedStyleSheets are saved as <style data-tabpack-adopted>", async () => {
  const pageHtml = `<!doctype html><html><head></head><body>
    <script>
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("p{color:rgb(4,5,6)}");
      document.adoptedStyleSheets = [sheet];
    </script>
  </body></html>`;

  const adopted = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    const capturedPage = await serializeInPage(page);
    return page.evaluate((html) => {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      return Array.from(parsed.head.querySelectorAll("style[data-tabpack-adopted]"), (style) => style.textContent);
    }, capturedPage.html);
  });

  expect(adopted).toHaveLength(1);
  expect(adopted[0]).toContain("rgb(4, 5, 6)");
});

test("C: typed form values are saved, but never passwords or payment fields", async () => {
  const pageHtml = `<!doctype html><html><body><form>
    <input id="name" type="text" value="default">
    <input id="search" type="search">
    <textarea id="notes">old</textarea>
    <input id="agree" type="checkbox">
    <input id="opt-in" type="checkbox" checked>
    <select id="size"><option value="s" selected>S</option><option value="m">M</option></select>
    <input id="secret" type="password">
    <input id="card" type="text" autocomplete="cc-number">
    <input id="code" type="text" autocomplete="one-time-code">
  </form></body></html>`;

  const state = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    await page.fill("#name", "Ada Lovelace");
    await page.fill("#search", "tab groups");
    await page.fill("#notes", "typed notes");
    await page.check("#agree");
    await page.uncheck("#opt-in");
    await page.selectOption("#size", "m");
    await page.fill("#secret", "hunter2");
    await page.fill("#card", "4111111111111111");
    await page.fill("#code", "123456");
    const capturedPage = await serializeInPage(page);
    return page.evaluate((html) => {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const byId = (/** @type {string} */ id) => /** @type {HTMLElement} */ (parsed.getElementById(id));
      return {
        html,
        name: byId("name").getAttribute("value"),
        search: byId("search").getAttribute("value"),
        notes: byId("notes").textContent,
        agree: byId("agree").hasAttribute("checked"),
        optIn: byId("opt-in").hasAttribute("checked"),
        selected: Array.from(byId("size").querySelectorAll("option[selected]"), (option) => option.getAttribute("value")),
        secret: byId("secret").getAttribute("value"),
        card: byId("card").getAttribute("value"),
        code: byId("code").getAttribute("value")
      };
    }, capturedPage.html);
  });

  expect(state.name).toBe("Ada Lovelace");
  expect(state.search).toBe("tab groups");
  expect(state.notes).toBe("typed notes");
  expect(state.agree).toBe(true);
  expect(state.optIn).toBe(false);
  expect(state.selected).toEqual(["m"]);
  expect(state.secret).toBeNull();
  expect(state.card).toBeNull();
  expect(state.code).toBeNull();
  expect(state.html).not.toContain("hunter2");
  expect(state.html).not.toContain("4111111111111111");
  expect(state.html).not.toContain("123456");
});

test("C: passwords mirrored into value attributes or shown as text are never saved", async () => {
  const pageHtml = `<!doctype html><html><body><form>
    <input id="mirrored" type="password" value="attr-secret-1">
    <input id="shown" type="text" autocomplete="current-password">
    <input id="fresh" type="text" autocomplete="section-signup new-password" value="attr-secret-2">
    <div id="host"></div>
  </form>
  <script>
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = '<input id="shadow-secret" type="password">';
    // Built at run time so the secret is not in this script's own source.
    root.firstChild.setAttribute("value", ["attr", "secret", "3"].join("-"));
  </script></body></html>`;

  const state = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    await page.fill("#shown", "typed-secret-4");
    const capturedPage = await serializeInPage(page);
    return capturedPage.html;
  });

  expect(state).toContain("shadowrootmode");
  for (const secret of ["attr-secret-1", "attr-secret-2", "attr-secret-3", "typed-secret-4"]) {
    expect(state).not.toContain(secret);
  }
});

test("CSS: inline url() rewriting stays fast on hostile whitespace", async () => {
  const pageHtml = `<!doctype html><html><head><style>a{background:url(${" ".repeat(20000)}}</style></head>
    <body><div id="x" style="background:url( 'img/ok.png' )"></div></body></html>`;

  const started = Date.now();
  const html = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    const capturedPage = await serializeInPage(page);
    return capturedPage.html;
  });

  expect(Date.now() - started).toBeLessThan(10000);
  expect(html).toMatch(/style="background:url\(&quot;http:\/\/127\.0\.0\.1:\d+\/img\/ok\.png&quot;\)"/);
});

test("D: a full HTML 4.01 Transitional doctype is kept", async () => {
  const doctype = "<!DOCTYPE HTML PUBLIC \"-//W3C//DTD HTML 4.01 Transitional//EN\" \"http://www.w3.org/TR/html4/loose.dtd\">";
  const pageHtml = `${doctype}<html><head><title>Old</title></head><body><p>old page</p></body></html>`;

  const capturedPage = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", (page) => serializeInPage(page));

  expect(capturedPage.html.split("\n")[0]).toBe(
    "<!DOCTYPE html PUBLIC \"-//W3C//DTD HTML 4.01 Transitional//EN\" \"http://www.w3.org/TR/html4/loose.dtd\">"
  );
});

test("E: a drawn canvas becomes a PNG image; a cross-origin-tainted canvas stays a canvas", async () => {
  // 1x1 transparent PNG.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const pageHtml = `<!doctype html><html><body>
    <canvas id="chart" class="plot" width="40" height="20" aria-label="Sales chart">fallback text</canvas>
    <canvas id="tainted" width="10" height="10"></canvas>
    <script>
      const context = document.getElementById("chart").getContext("2d");
      context.fillStyle = "red";
      context.fillRect(0, 0, 40, 20);
    </script>
  </body></html>`;

  const result = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    await page.route("http://cross-origin.test/**", (route) => {
      return route.fulfill({ status: 200, contentType: "image/png", body: png });
    });
    await page.evaluate(() => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("tainted"));
        /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d")).drawImage(image, 0, 0);
        resolve(undefined);
      };
      image.onerror = reject;
      image.src = "http://cross-origin.test/pixel.png";
    }));
    const capturedPage = await serializeInPage(page);
    return page.evaluate((html) => {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const chart = /** @type {HTMLElement} */ (parsed.getElementById("chart"));
      const tainted = /** @type {HTMLElement} */ (parsed.getElementById("tainted"));
      return {
        chartTag: chart.tagName,
        chartSrc: chart.getAttribute("src") || "",
        chartClass: chart.getAttribute("class"),
        chartSize: [chart.getAttribute("width"), chart.getAttribute("height")],
        chartAlt: chart.getAttribute("alt"),
        taintedTag: tainted.tagName,
        fallbackKept: html.includes("fallback text")
      };
    }, capturedPage.html);
  });

  expect(result.chartTag).toBe("IMG");
  expect(result.chartSrc.startsWith("data:image/png")).toBe(true);
  expect(result.chartClass).toBe("plot");
  expect(result.chartSize).toEqual(["40", "20"]);
  expect(result.chartAlt).toBe("Sales chart");
  expect(result.fallbackKept).toBe(false);
  expect(result.taintedTag).toBe("CANVAS");
});

test("F: open shadow roots are saved as declarative shadow DOM with localized assets", async () => {
  const pageHtml = `<!doctype html><html><body>
    <outer-card id="host"><span slot="title">Light child</span></outer-card>
    <script>
      class InnerBadge extends HTMLElement {
        constructor() {
          super();
          const root = this.attachShadow({ mode: "open" });
          root.innerHTML = '<img id="badge" src="/img/badge.png" alt="">';
        }
      }
      class OuterCard extends HTMLElement {
        constructor() {
          super();
          const root = this.attachShadow({ mode: "open" });
          root.innerHTML = '<slot name="title"></slot><img id="inner" src="/img/inner.png" alt=""><inner-badge></inner-badge>';
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(":host{color:rgb(7,8,9)}");
          root.adoptedStyleSheets = [sheet];
        }
      }
      customElements.define("inner-badge", InnerBadge);
      customElements.define("outer-card", OuterCard);
    </script>
  </body></html>`;

  const result = await withSerializerPage({ "/page.html": pageHtml }, "/page.html", async (page) => {
    const capturedPage = await serializeInPage(page);
    return page.evaluate((html) => {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const host = /** @type {HTMLElement} */ (parsed.getElementById("host"));
      const template = /** @type {HTMLTemplateElement | null} */ (host.firstElementChild);
      const content = template ? template.content : null;
      const nested = content ? /** @type {HTMLTemplateElement | null} */ (content.querySelector("inner-badge > template")) : null;
      return {
        templateMode: template ? template.getAttribute("shadowrootmode") : null,
        innerSrc: content ? content.getElementById("inner")?.getAttribute("src") : null,
        adopted: content ? content.querySelector("style[data-tabpack-adopted]")?.textContent : null,
        nestedMode: nested ? nested.getAttribute("shadowrootmode") : null,
        badgeSrc: nested ? nested.content.getElementById("badge")?.getAttribute("src") : null,
        lightChild: host.querySelector("span[slot='title']")?.textContent
      };
    }, capturedPage.html).then((parsed) => ({
      ...parsed,
      names: capturedPage.resources.map((/** @type {any} */ resource) => resource.fileName)
    }));
  });

  expect(result.templateMode).toBe("open");
  expect(result.innerSrc).toBe("./p_files/inner.png");
  expect(result.adopted).toContain("rgb(7, 8, 9)");
  expect(result.nestedMode).toBe("open");
  expect(result.badgeSrc).toBe("./p_files/badge.png");
  expect(result.lightChild).toBe("Light child");
  expect(result.names.sort()).toEqual(["badge.png", "inner.png"]);
});
