// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

await import(new URL("../../extension/shared/constants.js", import.meta.url).href);
await import(new URL("../../extension/shared/export-helpers.js", import.meta.url).href);

const helpers = globalThis.TabPackExportHelpers;
const constants = globalThis.TabPackConstants;

function sampleTabs() {
  return [
    { id: 1, groupId: 10, index: 0, title: "Alpha", url: "https://example.com/a" },
    { id: 2, groupId: 10, index: 1, title: "Beta", url: "https://example.com/b" },
    { id: 3, groupId: -1, index: 2, title: "Loose", url: "https://example.com/loose" },
    { id: 4, groupId: 11, index: 3, title: "Gamma", url: "https://example.org/g" },
    { id: 5, groupId: 11, index: 4, title: "Settings", url: "chrome://settings" }
  ];
}

function sampleGroups() {
  return new Map([
    [10, { id: 10, title: "Research" }],
    [11, { id: 11, title: "Research" }]
  ]);
}

test("builds a default all-selected plan with unique folders", () => {
  const plan = helpers.buildExportPlanFromTabs(sampleTabs(), sampleGroups(), {
    noGroupId: -1,
    mode: constants.HTML_RELEVANT_ASSETS_MODE,
    createRootFolder: true,
    downloadsFallback: false
  });

  assert.equal(plan.totalEligibleTabs, 3);
  assert.equal(plan.totalSelectedTabs, 3);
  assert.equal(plan.skippedTabs.length, 2);
  assert.equal(plan.groups[0].sanitizedFolderName, "Research");
  assert.equal(plan.groups[1].sanitizedFolderName, "Research__group_11");
  assert.equal(plan.groups[0].files[0].fileName, "1.html");
  assert.equal(plan.groups[0].files[1].fileName, "2.html");
  assert.equal(plan.groups[0].files[0].plannedAssetFolderPath, "TabPack/Research/1_files/");
});

test("deselected tabs are compactly renumbered within each group", () => {
  const selectedKeys = new Set([
    helpers.makeSelectionKey(10, 2),
    helpers.makeSelectionKey(11, 4)
  ]);
  const plan = helpers.buildExportPlanFromTabs(sampleTabs(), sampleGroups(), {
    noGroupId: -1,
    mode: constants.MHTML_MODE,
    createRootFolder: false,
    selectedKeys
  });

  assert.equal(plan.totalSelectedTabs, 2);
  assert.equal(plan.totalDeselectedTabs, 1);
  assert.equal(plan.groups[0].files[0].selected, false);
  assert.equal(plan.groups[0].files[0].fileName, "");
  assert.equal(plan.groups[0].files[1].selectedOrderInGroup, 1);
  assert.equal(plan.groups[0].files[1].fileName, "1.mhtml");
  assert.equal(plan.groups[0].files[1].plannedRelativePath, "Research/1.mhtml");
});

test("preserved original numbers keep filename gaps while selected order stays compact", () => {
  const selectedKeys = new Set([helpers.makeSelectionKey(10, 2)]);
  const plan = helpers.buildExportPlanFromTabs(sampleTabs(), sampleGroups(), {
    noGroupId: -1,
    mode: constants.MHTML_MODE,
    createRootFolder: false,
    selectedKeys,
    preserveOriginalNumbers: true
  });

  assert.equal(plan.totalSelectedTabs, 1);
  assert.equal(plan.groups[0].files[0].selected, false);
  assert.equal(plan.groups[0].files[1].selectedOrderInGroup, 1);
  assert.equal(plan.groups[0].files[1].order, 2);
  assert.equal(plan.groups[0].files[1].fileName, "2.mhtml");
  assert.equal(plan.groups[0].files[1].plannedRelativePath, "Research/2.mhtml");

  const csv = helpers.generateCsvIndex(plan, {
    exportedAt: "2026-06-14T00:00:00.000Z"
  });
  assert.match(csv, /"mhtml","1","Research","10","1","2","1","2","Beta","https:\/\/example.com\/b","Research\/2.mhtml",""/);
});

test("CSV index includes only selected rows in a readable order", () => {
  const selectedKeys = new Set([helpers.makeSelectionKey(10, 2)]);
  const plan = helpers.buildExportPlanFromTabs(sampleTabs(), sampleGroups(), {
    noGroupId: -1,
    mode: constants.MHTML_MODE,
    selectedKeys
  });
  const csv = helpers.generateCsvIndex(plan, {
    exportedAt: "2026-06-14T00:00:00.000Z",
    pageResults: [
      {
        selectionKey: helpers.makeSelectionKey(10, 2),
        finalRelativePath: "TabPack/Research/1.mhtml"
      }
    ]
  });
  const lines = csv.trim().split("\r\n");

  assert.equal(lines.length, 2);
  assert.equal(lines[0], "\"exported_at\",\"export_mode\",\"group_order\",\"group_name\",\"group_id\",\"selected_order_in_group\",\"tab_order_in_group\",\"tab_index\",\"tab_id\",\"page_title\",\"page_url\",\"file_path\",\"asset_folder_path\"");
  assert.match(lines[1], /"2026-06-14T00:00:00.000Z","mhtml","1","Research","10","1","2","1","2","Beta","https:\/\/example.com\/b","TabPack\/Research\/1.mhtml",""/);
  assert.doesNotMatch(csv, /selected_for_export|skip_reason|group_folder|deselected|ungrouped|unsupported URL/);
  assert.equal(helpers.getSelectedCsvRowCount(plan), 1);
});

test("formatCsvCell neutralizes cells that spreadsheets would run as formulas", () => {
  for (const value of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) {
    assert.equal(helpers.formatCsvCell(value), `"'${value}"`, JSON.stringify(value));
  }
  assert.equal(helpers.formatCsvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");

  for (const value of ["Normal title", "https://x", "12", "", "a=b", "x-1"]) {
    assert.equal(helpers.formatCsvCell(value), `"${value}"`, JSON.stringify(value));
  }
  assert.equal(helpers.formatCsvCell(null), "\"\"");
  assert.equal(helpers.formatCsvCell(undefined), "\"\"");
});

test("CSV index neutralizes formula-like page titles and group names only", () => {
  const plan = helpers.buildExportPlanFromTabs([
    { id: 7, groupId: 20, index: 0, title: "=HYPERLINK(\"x\")", url: "https://example.com/f" }
  ], new Map([[20, { id: 20, title: "+Group" }]]), {
    noGroupId: -1,
    mode: constants.MHTML_MODE,
    createRootFolder: false
  });
  const csv = helpers.generateCsvIndex(plan, {
    exportedAt: "2026-06-14T00:00:00.000Z"
  });
  const row = csv.trim().split("\r\n")[1];
  const folder = plan.groups[0].sanitizedFolderName;

  assert.equal(
    row,
    `"2026-06-14T00:00:00.000Z","mhtml","1","'+Group","20","1","1","0","7","'=HYPERLINK(""x"")","https://example.com/f","'${folder}/1.mhtml",""`
  );
});

test("cleanCsvPageTitle keeps wording and spacing (no AND/OR or bracket rewriting)", () => {
  assert.equal(
    helpers.cleanCsvPageTitle("Price ( approx ) , today AND tomorrow"),
    "Price ( approx ) , today AND tomorrow"
  );
  assert.equal(helpers.cleanCsvPageTitle("AND/OR guide"), "AND/OR guide");
  assert.equal(helpers.cleanCsvPageTitle("Tom  AND   Jerry"), "Tom AND Jerry");
});

test("cleanCsvPageTitle still repairs mojibake and straightens quotes", () => {
  assert.equal(helpers.cleanCsvPageTitle("Itâ€™s"), "It's");
  assert.equal(helpers.cleanCsvPageTitle("“Quoted” ‘title’"), "\"Quoted\" 'title'");
});

test("cleanCsvPageTitle turns control characters and line breaks into single spaces", () => {
  assert.equal(helpers.cleanCsvPageTitle("  Line one\r\nLine\ttwo\u0000three\u007f  "), "Line one Line two three");
  assert.equal(helpers.cleanCsvPageTitle(null), "");
});

test("title filename mode sanitizes, trims, falls back, and uniquifies names", () => {
  const longTitle = "A".repeat(90);
  const plan = helpers.buildExportPlanFromTabs([
    { id: 1, groupId: 10, index: 0, title: "Bad<Name>... ", url: "https://example.com/a" },
    { id: 2, groupId: 10, index: 1, title: "Bad<Name>... ", url: "https://example.com/b" },
    { id: 3, groupId: 10, index: 2, title: "   ...", url: "https://example.com/c" },
    { id: 4, groupId: 10, index: 3, title: longTitle, url: "https://example.com/d" }
  ], new Map([[10, { id: 10, title: "Research" }]]), {
    noGroupId: -1,
    mode: constants.HTML_RELEVANT_ASSETS_MODE,
    filenameMode: "title"
  });

  assert.equal(plan.groups[0].files[0].baseFileName, "Bad_Name_");
  assert.equal(plan.groups[0].files[0].fileName, "Bad_Name_.html");
  assert.equal(plan.groups[0].files[0].assetFolderName, "Bad_Name__files");
  assert.equal(plan.groups[0].files[1].fileName, "Bad_Name_ (1).html");
  assert.equal(plan.groups[0].files[2].fileName, "3.html");
  assert.equal(plan.groups[0].files[3].baseFileName.length, 80);
  assert.equal(plan.groups[0].files[3].fileName, `${"A".repeat(80)}.html`);
});

test("title filename mode keeps the selected export extension", () => {
  const plan = helpers.buildExportPlanFromTabs(sampleTabs(), sampleGroups(), {
    noGroupId: -1,
    mode: constants.MHTML_MODE,
    filenameMode: "title"
  });

  assert.equal(plan.groups[0].files[0].fileName, "Alpha.mhtml");
});

test("sanitizes reserved and invalid folder names", () => {
  assert.equal(helpers.sanitizeFolderName("CON", 1), "CON_group");
  assert.equal(helpers.sanitizeFolderName(" Bad<Name>... ", 1), "Bad_Name_");
  assert.equal(helpers.sanitizeFolderName("", 44), "Group_44");
});

test("summarizes popup tab counts", () => {
  const summary = helpers.summarizeTabs(sampleTabs(), {
    noGroupId: -1
  });

  assert.equal(summary.groupCount, 2);
  assert.equal(summary.eligibleGroupedTabs, 3);
  assert.equal(summary.unsupportedGroupedTabs, 1);
  assert.equal(summary.ungroupedTabs, 1);
  assert.equal(summary.skippedTabs, 2);
});

test("host access is only required for HTML serialization modes", () => {
  assert.equal(helpers.modeRequiresHostAccess(constants.HTML_PAGE_MODE), true);
  assert.equal(helpers.modeRequiresHostAccess(constants.HTML_RELEVANT_ASSETS_MODE), true);
  assert.equal(helpers.modeRequiresHostAccess(constants.MHTML_MODE), false);
  assert.equal(helpers.modeRequiresHostAccess(constants.CSV_MODE), false);
  assert.deepEqual(helpers.getOptionalHostOrigins(), ["http://*/*", "https://*/*"]);
});

test("splitFileName splits at the last dot and keeps a leading dot in the base", () => {
  assert.deepEqual(helpers.splitFileName("logo.min.png"), { baseName: "logo.min", extension: ".png" });
  assert.deepEqual(helpers.splitFileName(".hidden"), { baseName: ".hidden", extension: "" });
  assert.deepEqual(helpers.splitFileName("README"), { baseName: "README", extension: "" });
});

test("sanitizeAssetFileName replaces invalid characters, trims dots and spaces, and guards reserved names", () => {
  assert.equal(helpers.sanitizeAssetFileName("in:valid?.png"), "in_valid_.png");
  assert.equal(helpers.sanitizeAssetFileName("..leading.png"), "leading.png");
  assert.equal(helpers.sanitizeAssetFileName("trailing. . "), "trailing");
  assert.equal(helpers.sanitizeAssetFileName("tab\there.png"), "tab_here.png");
  assert.equal(helpers.sanitizeAssetFileName("CON"), "CON_asset");
  assert.equal(helpers.sanitizeAssetFileName("con.png"), "con.png_asset");
  assert.equal(helpers.isReservedWindowsName("LPT1"), true);
  assert.equal(helpers.isReservedWindowsName("CONSOLE"), false);
});

test("trimAssetFileName keeps a short extension and trims the base", () => {
  const longName = `${"a".repeat(130)}.png`;
  const trimmed = helpers.trimAssetFileName(longName);
  assert.equal(trimmed.length, 120);
  assert.ok(trimmed.endsWith(".png"));
  assert.equal(helpers.trimAssetFileName("short.png"), "short.png");
  assert.equal(helpers.trimAssetFileName("abcdef.png", 8), "abcd.png");
});

test("trimAssetFileName drops an extension that is not near the end", () => {
  const name = `x.${"b".repeat(130)}`;
  const trimmed = helpers.trimAssetFileName(name);
  assert.equal(trimmed.length, 120);
  assert.equal(trimmed, name.slice(0, 120));
  assert.equal(helpers.trimAssetFileName(`${"c".repeat(118)}  ${"d".repeat(5)}`, 120), "c".repeat(118));
});

test("uniquifyAssetFileName adds (n) before the extension and compares case-insensitively", () => {
  const used = new Set();
  assert.equal(helpers.uniquifyAssetFileName("logo.png", used), "logo.png");
  assert.equal(helpers.uniquifyAssetFileName("Logo.PNG", used), "Logo (1).PNG");
  assert.equal(helpers.uniquifyAssetFileName("logo.png", used), "logo (2).png");
  assert.equal(helpers.uniquifyAssetFileName("", used), "asset");
  assert.deepEqual([...used], ["logo.png", "logo (1).png", "logo (2).png", "asset"]);
});

test("uniquifyAssetFileName gives colliding 120-character names distinct names within the limit", { timeout: 2000 }, () => {
  const used = new Set();
  const longName = `${"n".repeat(116)}.png`;
  assert.equal(longName.length, 120);
  const first = helpers.uniquifyAssetFileName(longName, used);
  const second = helpers.uniquifyAssetFileName(longName, used);
  assert.equal(first, longName);
  assert.notEqual(second, first);
  assert.ok(second.length <= 120);
  assert.ok(second.endsWith(" (1).png"));
});

test("uniquifyAssetFileName handles 50 collisions of one long name without hanging", { timeout: 2000 }, () => {
  const used = new Set();
  const longName = `${"h".repeat(200)}.webp`;
  const names = Array.from({ length: 50 }, () => helpers.uniquifyAssetFileName(longName, used));
  assert.equal(new Set(names).size, 50);
  assert.ok(names.every((name) => name.length <= 120 && name.endsWith(".webp")));
  assert.ok(names[49].endsWith(" (49).webp"));
});

test("uniquifyAssetFileName handles long names without an extension or with a far-away dot", { timeout: 2000 }, () => {
  const used = new Set();
  const noExtension = "z".repeat(150);
  const a = helpers.uniquifyAssetFileName(noExtension, used);
  const b = helpers.uniquifyAssetFileName(noExtension, used);
  assert.equal(a, "z".repeat(120));
  assert.equal(b, `${"z".repeat(116)} (1)`);

  const farDot = `v1.${"q".repeat(140)}`;
  const c = helpers.uniquifyAssetFileName(farDot, used);
  const d = helpers.uniquifyAssetFileName(farDot, used);
  assert.equal(c.length, 120);
  assert.ok(d.length <= 120);
  assert.ok(d.endsWith(" (1)"));
  assert.notEqual(c, d);
});

test("uniquifyAssetFileName treats a long dotted tail as part of the base", () => {
  const used = new Set(["x.abcdefghijklmnopq"]);
  assert.equal(helpers.uniquifyAssetFileName("x.abcdefghijklmnopq", used), "x.abcdefghijklmnopq (1)");
});

test("uniquifyAssetFileName fails clearly instead of looping when no name is left", () => {
  const used = new Set(["a"]);
  for (let counter = 1; counter <= 10001; counter += 1) {
    used.add(`a (${counter})`);
  }
  assert.throws(() => helpers.uniquifyAssetFileName("a", used), /Could not allocate a unique asset file name/);
});

function threeTabPlan(options = {}) {
  return helpers.buildExportPlanFromTabs([
    { id: 1, groupId: 10, index: 0, title: "Alpha", url: "https://example.com/a" },
    { id: 2, groupId: 10, index: 1, title: "Beta", url: "https://example.com/b" },
    { id: 3, groupId: 10, index: 2, title: "Gamma", url: "https://example.com/g" }
  ], new Map([[10, { id: 10, title: "Research" }]]), {
    noGroupId: -1,
    mode: constants.HTML_RELEVANT_ASSETS_MODE,
    ...options
  });
}

test("selectFilesKeepingPaths selects the failed file without renaming it", () => {
  const plan = threeTabPlan();
  const retryPlan = helpers.selectFilesKeepingPaths(plan, new Set([helpers.makeSelectionKey(10, 3)]));
  const [first, second, third] = retryPlan.groups[0].files;

  assert.equal(third.selected, true);
  assert.equal(third.fileName, "3.html");
  assert.equal(third.assetFolderName, "3_files");
  assert.equal(third.plannedRelativePath, "TabPack/Research/3.html");
  assert.equal(first.selected, false);
  assert.equal(second.selected, false);
  assert.equal(first.fileName, "1.html");
  assert.equal(retryPlan.groups[0].selectedCount, 1);
  assert.equal(retryPlan.totalSelectedTabs, 1);
  assert.equal(retryPlan.totalDeselectedTabs, 2);
  // The source plan is not modified.
  assert.equal(plan.groups[0].files[0].selected, true);
  assert.equal(plan.totalSelectedTabs, 3);
});

test("selectFilesKeepingPaths keeps snapshot names in every filename mode", () => {
  const variants = [
    { preserveOriginalNumbers: false },
    { preserveOriginalNumbers: true },
    { filenameMode: "title" }
  ];
  for (const options of variants) {
    // Tab 1 deselected, so compact numbering, preserved numbering and title
    // names all differ from a fresh 1, 2, 3 numbering.
    const plan = threeTabPlan({
      ...options,
      selectedKeys: [helpers.makeSelectionKey(10, 2), helpers.makeSelectionKey(10, 3)]
    });
    const snapshotNames = plan.groups[0].files.map((file) => [file.fileName, file.assetFolderName, file.plannedRelativePath]);
    const retryPlan = helpers.selectFilesKeepingPaths(plan, [helpers.makeSelectionKey(10, 3)]);
    const retryNames = retryPlan.groups[0].files.map((file) => [file.fileName, file.assetFolderName, file.plannedRelativePath]);

    assert.deepEqual(retryNames, snapshotNames, JSON.stringify(options));
    assert.equal(retryPlan.groups[0].files[2].selected, true);
  }
});

test("selectFilesKeepingPaths never selects a file that had no output in the plan", () => {
  const plan = threeTabPlan({ selectedKeys: [helpers.makeSelectionKey(10, 2)] });
  const retryPlan = helpers.selectFilesKeepingPaths(plan, [helpers.makeSelectionKey(10, 1), helpers.makeSelectionKey(10, 2)]);
  assert.deepEqual(retryPlan.groups[0].files.map((file) => file.selected), [false, true, false]);
  assert.equal(retryPlan.totalSelectedTabs, 1);
});

test("applyModeAndPaths records the destination layout on the plan", () => {
  const plan = threeTabPlan({ createRootFolder: false, downloadsFallback: false });
  assert.equal(plan.createRootFolder, false);
  assert.equal(plan.downloadsFallback, false);
  helpers.applyModeAndPaths(plan, { mode: constants.HTML_PAGE_MODE, createRootFolder: true, downloadsFallback: true });
  assert.equal(plan.createRootFolder, true);
  assert.equal(plan.downloadsFallback, true);
});

test("isPrivateNetworkHost recognizes local and private hosts, and not public lookalikes", () => {
  const cases = [
    ["localhost", true],
    ["LOCALHOST.", true],
    ["app.localhost", true],
    ["intranet", true],
    ["printer.local", true],
    ["db.internal", true],
    ["nas.lan", true],
    ["router.home.arpa", true],
    ["wiki.corp", true],
    ["0.0.0.0", true],
    ["10.1.2.3", true],
    ["127.0.0.1", true],
    ["127.255.0.9", true],
    ["169.254.169.254", true],
    ["172.16.0.1", true],
    ["172.31.255.255", true],
    ["192.168.1.1", true],
    ["100.64.0.1", true],
    ["100.127.255.1", true],
    ["[::1]", true],
    ["[fc00::1]", true],
    ["[fd12:3456::1]", true],
    ["[fe80::1]", true],
    ["[::ffff:192.168.0.1]", true],
    ["[::ffff:7f00:1]", true],
    ["example.com", false],
    ["10.example.com", false],
    ["172.32.0.1", false],
    ["172.15.0.1", false],
    ["192.169.0.1", false],
    ["100.128.0.1", false],
    ["8.8.8.8", false],
    ["[2606:4700::1111]", false],
    ["[::ffff:8.8.8.8]", false],
    ["localhost.example.com", false]
  ];
  for (const [hostname, expected] of cases) {
    assert.equal(helpers.isPrivateNetworkHost(String(hostname)), expected, String(hostname));
  }
});

test("isPrivateNetworkHost agrees with how URL normalizes hostnames", () => {
  assert.equal(helpers.isPrivateNetworkHost(new URL("http://[::ffff:10.0.0.1]/").hostname), true);
  assert.equal(helpers.isPrivateNetworkHost(new URL("http://0x7f.1/").hostname), true);
  assert.equal(helpers.isPrivateNetworkHost(new URL("http://2130706433/").hostname), true);
});

test("isPrivateNetworkHost sees through IPv6 forms that carry an IPv4 address, and special-purpose ranges", () => {
  const cases = [
    ["http://[::127.0.0.1]/", true],
    ["http://[::10.0.0.1]/", true],
    ["http://[64:ff9b::192.168.1.1]/", true],
    ["http://[2002:7f00:1::1]/", true],
    ["http://[2002:c0a8:101::1]/", true],
    ["http://[0:0:0:0:0:ffff:7f00:1]/", true],
    ["http://[fec0::1]/", true],
    ["http://[ff02::1]/", true],
    ["http://198.18.0.1/", true],
    ["http://192.0.0.8/", true],
    ["http://224.0.0.1/", true],
    ["http://255.255.255.255/", true],
    ["http://[::8.8.8.8]/", false],
    ["http://[64:ff9b::8.8.8.8]/", false],
    ["http://[2002:808:808::1]/", false],
    ["http://[2606:4700::1111]/", false],
    ["http://198.20.0.1/", false],
    ["http://192.0.2.1/", false]
  ];

  for (const [url, expected] of cases) {
    assert.equal(helpers.isPrivateNetworkHost(new URL(String(url)).hostname), expected, String(url));
  }
});

test("getAssetFetchPolicy sends cookies only to the page's origin and blocks private assets from public pages", () => {
  const page = "https://www.example.com/article";
  assert.deepEqual(helpers.getAssetFetchPolicy("https://www.example.com/logo.png", page), { allowed: true, credentials: "include" });
  assert.deepEqual(helpers.getAssetFetchPolicy("https://cdn.example.net/logo.png", page), { allowed: true, credentials: "omit" });
  assert.deepEqual(helpers.getAssetFetchPolicy("https://static.example.com/logo.png", page), { allowed: true, credentials: "omit" });
  assert.deepEqual(helpers.getAssetFetchPolicy("http://www.example.com/logo.png", page), { allowed: true, credentials: "omit" });
  assert.equal(helpers.getAssetFetchPolicy("http://192.168.1.1/config.bin", page).allowed, false);
  assert.match(helpers.getAssetFetchPolicy("http://localhost:8080/admin", page).reason, /private-network/);
});

test("getAssetFetchPolicy lets pages on private hosts load private assets", () => {
  assert.deepEqual(helpers.getAssetFetchPolicy("http://192.168.1.20/a.png", "http://intranet/home"), { allowed: true, credentials: "omit" });
  assert.deepEqual(helpers.getAssetFetchPolicy("http://intranet/a.png", "http://intranet/home"), { allowed: true, credentials: "include" });
  // An unknown page URL counts as public.
  assert.equal(helpers.getAssetFetchPolicy("http://127.0.0.1/a.png", "").allowed, false);
  assert.deepEqual(helpers.getAssetFetchPolicy("https://cdn.example.net/a.png", ""), { allowed: true, credentials: "omit" });
});
