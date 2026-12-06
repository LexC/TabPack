// @ts-check
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const extensionDir = path.join(repoRoot, "extension");
const changelogPath = path.join(repoRoot, "CHANGELOG.md");
const ciWorkflowPath = path.join(repoRoot, ".github", "workflows", "ci.yml");
const gitignorePath = path.join(repoRoot, ".gitignore");
const packageLockPath = path.join(repoRoot, "package-lock.json");
const sourceIconPath = path.join(repoRoot, "scripts", "assets", "iconMain.png");
const extensionTypesPath = path.join(extensionDir, "types", "tabpack-globals.d.ts");
const repositoryUrl = "https://github.com/LexC/TabPack";

const expectedFiles = [
  "manifest.json",
  "popup/popup.html",
  "popup/popup.css",
  "popup/popup.js",
  "export/export.html",
  "export/export.css",
  "export/export.js",
  "export/page-serializer.js",
  "shared/constants.js",
  "shared/theme.js",
  "shared/tokens.css",
  "shared/browser-api.js",
  "shared/export-helpers.js",
  "assets/icons/icon16.png",
  "assets/icons/icon32.png",
  "assets/icons/icon48.png",
  "assets/icons/icon128.png"
];

const rootRuntimeFiles = [
  "manifest.json",
  "background.js",
  "popup.html",
  "popup.js",
  "archive.html",
  "archive.js",
  "export.html",
  "export.js",
  "page-serializer.js"
];

const requiredPackageScripts = [
  "check",
  "test",
  "test:unit",
  "test:e2e",
  "validate",
  "capture:store-assets",
  "build",
  "build:edge",
  "build:chrome"
];

// Chrome Web Store rules: screenshots are exactly 1280x800 (or 640x400), promo
// tiles 440x280 and 1400x560, and every image is a 24-bit PNG without alpha.
const requiredStoreImages = [
  {
    relativePath: "docs/store/screenshots/popup-summary.png",
    width: 1280,
    height: 800
  },
  {
    relativePath: "docs/store/screenshots/export-preview.png",
    width: 1280,
    height: 800
  },
  {
    relativePath: "docs/store/screenshots/csv-report-preview.png",
    width: 1280,
    height: 800
  },
  {
    relativePath: "docs/store/promo-images/promo-440x280.png",
    width: 440,
    height: 280
  },
  {
    relativePath: "docs/store/promo-images/promo-1400x560.png",
    width: 1400,
    height: 560
  }
];

const requiredCiCommands = [
  "npm ci",
  "npm run check"
];

const requiredGitignoreEntries = [
  "dist/*.zip",
  "dist/*.crx",
  "node_modules/",
  "test-results/",
  "playwright-report/"
];

const allowedZipRootEntries = new Set([
  "manifest.json",
  "popup",
  "export",
  "shared",
  "assets"
]);

const forbiddenReleaseReferences = [
  ["tabpack", "export-report"].join("-") + ".json",
  ["EXPORT", "REPORT", "FILE", "NAME"].join("_"),
  ["generate", "Export", "Report"].join("")
];

const forbiddenPackageEntries = new Set([
  "assets/icons/iconMain.png"
]);

const textFileExtensions = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".md",
  ".mjs",
  ".txt",
  ".yml",
  ".yaml"
]);

const scanRoots = [
  ".github",
  "CHANGELOG.md",
  "README.md",
  "docs",
  "dist/README.md",
  "extension",
  "package.json",
  "scripts",
  "tests"
];

export function validateExtension() {
  const errors = [];

  for (const relativePath of expectedFiles) {
    assertFile(relativePath, errors);
  }

  for (const relativePath of rootRuntimeFiles) {
    if (existsSync(path.join(repoRoot, relativePath))) {
      errors.push(`Runtime file should not remain at repo root: ${relativePath}`);
    }
  }

  const manifest = readJson("manifest.json", errors);
  if (manifest) {
    validateManifest(manifest, errors);
  }

  validateReleaseMetadata(manifest, errors);
  validateRepositoryMetadata(manifest, errors);
  validatePackageScripts(errors);
  validatePackageLock(errors);
  validateCiWorkflow(errors);
  validateGitignore(errors);
  validateNoForbiddenReleaseReferences(errors);
  validateHtmlReferences("popup/popup.html", errors);
  validateHtmlReferences("export/export.html", errors);
  validatePngSignature("assets/icons/icon16.png", errors);
  validatePngSignature("assets/icons/icon32.png", errors);
  validatePngSignature("assets/icons/icon48.png", errors);
  validatePngSignature("assets/icons/icon128.png", errors);

  if (!existsSync(sourceIconPath)) {
    errors.push("Source icon is missing: scripts/assets/iconMain.png.");
  }

  if (!existsSync(extensionTypesPath)) {
    errors.push("Extension type declarations are missing: extension/types/tabpack-globals.d.ts.");
  }

  if (!existsSync(path.join(repoRoot, "dist", "README.md"))) {
    errors.push("dist/README.md is missing.");
  }

  validateStoreImages(errors);
  validatePackageEntries(collectExtensionPackageEntries(), errors);

  if (errors.length) {
    const message = errors.map((error) => `- ${error}`).join("\n");
    throw new Error(`Extension validation failed:\n${message}`);
  }
}

function assertFile(relativePath, errors) {
  const absolutePath = path.join(extensionDir, relativePath);
  if (!existsSync(absolutePath)) {
    errors.push(`Missing expected file: extension/${relativePath}`);
    return;
  }

  if (!statSync(absolutePath).isFile()) {
    errors.push(`Expected a file: extension/${relativePath}`);
  }
}

function readJson(relativePath, errors) {
  try {
    return JSON.parse(readFileSync(path.join(extensionDir, relativePath), "utf8"));
  } catch (error) {
    errors.push(`Could not parse extension/${relativePath}: ${error.message}`);
    return null;
  }
}

function readRepoJson(relativePath, errors) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, relativePath), "utf8"));
  } catch (error) {
    errors.push(`Could not parse ${relativePath}: ${error.message}`);
    return null;
  }
}

function validateReleaseMetadata(manifest, errors) {
  const packageJson = readRepoJson("package.json", errors);
  if (!manifest || !packageJson) {
    return;
  }

  if (manifest.version !== packageJson.version) {
    errors.push(`Version mismatch: extension/manifest.json is ${manifest.version}, package.json is ${packageJson.version}.`);
  }

  const changelog = readFileSync(changelogPath, "utf8");
  const latestVersionMatch = changelog.match(/^##\s+([0-9]+\.[0-9]+\.[0-9]+)\b/m);
  if (!latestVersionMatch) {
    errors.push("CHANGELOG.md is missing a latest version heading like `## 1.1.0`.");
  } else if (latestVersionMatch[1] !== manifest.version) {
    errors.push(`CHANGELOG.md latest version is ${latestVersionMatch[1]}, but manifest version is ${manifest.version}.`);
  }
}

function validateRepositoryMetadata(manifest, errors) {
  if (!manifest) {
    return;
  }

  if (manifest.homepage_url !== repositoryUrl) {
    errors.push(`manifest.json homepage_url must be ${repositoryUrl}.`);
  }
}

function validatePackageScripts(errors) {
  const packageJson = readRepoJson("package.json", errors);
  if (!packageJson) {
    return;
  }

  for (const scriptName of requiredPackageScripts) {
    if (!packageJson.scripts?.[scriptName]) {
      errors.push(`package.json is missing required script: ${scriptName}`);
    }
  }
}

function validatePackageLock(errors) {
  if (!existsSync(packageLockPath)) {
    errors.push("package-lock.json is missing; CI uses npm ci.");
  }
}

function validateCiWorkflow(errors) {
  if (!existsSync(ciWorkflowPath)) {
    errors.push(".github/workflows/ci.yml is missing.");
    return;
  }

  const workflow = readFileSync(ciWorkflowPath, "utf8");
  for (const command of requiredCiCommands) {
    if (!workflow.includes(command)) {
      errors.push(`CI workflow must run \`${command}\`.`);
    }
  }
}

function validateGitignore(errors) {
  if (!existsSync(gitignorePath)) {
    errors.push(".gitignore is missing.");
    return;
  }

  const gitignore = readFileSync(gitignorePath, "utf8");
  for (const entry of requiredGitignoreEntries) {
    if (!gitignore.split(/\r?\n/).includes(entry)) {
      errors.push(`.gitignore is missing generated artifact entry: ${entry}`);
    }
  }
}

function validateManifest(manifest, errors) {
  if (manifest.manifest_version !== 3) {
    errors.push("manifest.json must use manifest_version 3.");
  }

  // TabPack has no background context. If one is added later, its script
  // must exist and its folder must be allowed in the release ZIP.
  if (manifest.background) {
    validateManifestFile(manifest.background.service_worker, "background.service_worker", errors);
  }

  if (!/^\d+(\.\d+){0,3}$/.test(String(manifest.minimum_chrome_version || ""))) {
    errors.push("manifest.json must declare minimum_chrome_version so the browser APIs TabPack uses are guaranteed to exist.");
  }
  validateManifestFile(manifest.action?.default_popup, "action.default_popup", errors);

  for (const [size, relativePath] of Object.entries(manifest.icons || {})) {
    validateManifestFile(relativePath, `icons.${size}`, errors);
  }

  for (const [size, relativePath] of Object.entries(manifest.action?.default_icon || {})) {
    validateManifestFile(relativePath, `action.default_icon.${size}`, errors);
  }

  for (const permission of ["tabs", "tabGroups", "scripting", "storage"]) {
    if (!manifest.permissions?.includes(permission)) {
      errors.push(`manifest.json is missing required permission: ${permission}`);
    }
  }

  for (const permission of ["pageCapture", "downloads"]) {
    if (manifest.permissions?.includes(permission)) {
      errors.push(`manifest.json should request ${permission} as an optional permission, not an install-time permission.`);
    }

    if (!manifest.optional_permissions?.includes(permission)) {
      errors.push(`manifest.json is missing optional permission: ${permission}`);
    }
  }

  for (const hostPermission of ["http://*/*", "https://*/*"]) {
    if (manifest.host_permissions?.includes(hostPermission)) {
      errors.push(`manifest.json should not request broad install-time host permission: ${hostPermission}`);
    }

    if (!manifest.optional_host_permissions?.includes(hostPermission)) {
      errors.push(`manifest.json is missing optional host permission: ${hostPermission}`);
    }
  }
}

function validateManifestFile(relativePath, label, errors) {
  if (!relativePath || typeof relativePath !== "string") {
    errors.push(`manifest.json is missing ${label}.`);
    return;
  }

  if (!existsSync(path.join(extensionDir, relativePath))) {
    errors.push(`manifest.json ${label} points to missing file: ${relativePath}`);
  }
}

function validateHtmlReferences(relativePath, errors) {
  const htmlPath = path.join(extensionDir, relativePath);
  const html = readFileSync(htmlPath, "utf8");
  const directory = path.dirname(htmlPath);

  if (/<style[\s>]/i.test(html)) {
    errors.push(`Inline <style> block remains in extension/${relativePath}.`);
  }

  const referencePattern = /<(script|link)\b[^>]*(?:src|href)="([^"]+)"/gi;
  let match = referencePattern.exec(html);
  while (match) {
    const reference = match[2];
    if (!isExternalReference(reference)) {
      const targetPath = path.resolve(directory, reference);
      if (!targetPath.startsWith(extensionDir) || !existsSync(targetPath)) {
        errors.push(`extension/${relativePath} points to missing asset: ${reference}`);
      }
    }

    match = referencePattern.exec(html);
  }
}

function validateNoForbiddenReleaseReferences(errors) {
  for (const filePath of collectTextFilesForReleaseScan()) {
    const content = readFileSync(filePath, "utf8");
    const relativePath = path.relative(repoRoot, filePath).replaceAll(path.sep, "/");

    for (const forbiddenReference of forbiddenReleaseReferences) {
      if (content.includes(forbiddenReference)) {
        errors.push(`Removed report artifact reference remains in ${relativePath}: ${forbiddenReference}`);
      }
    }
  }
}

function collectTextFilesForReleaseScan() {
  const files = [];

  for (const scanRoot of scanRoots) {
    const absolutePath = path.join(repoRoot, scanRoot);
    if (!existsSync(absolutePath)) {
      continue;
    }

    collectTextFiles(absolutePath, files);
  }

  return files;
}

function collectTextFiles(absolutePath, files) {
  const stats = statSync(absolutePath);

  if (stats.isDirectory()) {
    for (const entry of readdirSync(absolutePath).sort()) {
      if (entry === "node_modules") {
        continue;
      }

      collectTextFiles(path.join(absolutePath, entry), files);
    }
    return;
  }

  if (!stats.isFile()) {
    return;
  }

  if (textFileExtensions.has(path.extname(absolutePath))) {
    files.push(absolutePath);
  }
}

function collectExtensionPackageEntries(directory = extensionDir, baseDirectory = extensionDir) {
  const entries = [];

  for (const name of readdirSync(directory).sort()) {
    const absolutePath = path.join(directory, name);
    const stats = statSync(absolutePath);

    if (stats.isDirectory()) {
      entries.push(...collectExtensionPackageEntries(absolutePath, baseDirectory));
      continue;
    }

    if (!stats.isFile()) {
      continue;
    }

    const packagePath = path.relative(baseDirectory, absolutePath).replaceAll(path.sep, "/");
    if (!isSourceOnlyExtensionFile(packagePath)) {
      entries.push(packagePath);
    }
  }

  return entries;
}

function isSourceOnlyExtensionFile(packagePath) {
  return packagePath.endsWith(".d.ts");
}

export function validatePackageEntries(entries, errors = []) {
  for (const entry of entries) {
    const rootEntry = entry.split("/")[0];
    if (!allowedZipRootEntries.has(rootEntry)) {
      errors.push(`Unexpected release package entry: ${entry}`);
    }

    if (entry.includes("..") || path.isAbsolute(entry)) {
      errors.push(`Unsafe release package entry path: ${entry}`);
    }

    if (entry.endsWith(".map")) {
      errors.push(`Source map should not be packaged: ${entry}`);
    }

    if (entry.endsWith(".d.ts")) {
      errors.push(`Type declaration should not be packaged: ${entry}`);
    }

    if (entry.includes("__tests__") || entry.includes(".test.")) {
      errors.push(`Test file should not be packaged: ${entry}`);
    }

    if (forbiddenPackageEntries.has(entry)) {
      errors.push(`Source-only asset should not be packaged: ${entry}`);
    }

    for (const forbiddenReference of forbiddenReleaseReferences) {
      if (entry.includes(forbiddenReference)) {
        errors.push(`Removed report artifact should not be packaged: ${entry}`);
      }
    }
  }

  if (!entries.includes("manifest.json")) {
    errors.push("Release package must include manifest.json at the ZIP root.");
  }

  return errors;
}

function isExternalReference(reference) {
  return /^(?:[a-z]+:)?\/\//i.test(reference) ||
    reference.startsWith("data:") ||
    reference.startsWith("#");
}

function validatePngSignature(relativePath, errors) {
  const absolutePath = path.join(extensionDir, relativePath);
  const signature = readFileSync(absolutePath).subarray(0, 8);
  if (signature.toString("hex") !== "89504e470d0a1a0a") {
    errors.push(`Icon is not a PNG file: extension/${relativePath}`);
  }
}

function validateStoreImages(errors) {
  for (const image of requiredStoreImages) {
    const absolutePath = path.join(repoRoot, image.relativePath);
    if (!existsSync(absolutePath)) {
      errors.push(`Missing generated store image: ${image.relativePath}. Run npm run capture:store-assets.`);
      continue;
    }

    const data = readFileSync(absolutePath);
    if (data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
      errors.push(`Store image is not a PNG file: ${image.relativePath}`);
      continue;
    }

    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (width !== image.width || height !== image.height) {
      errors.push(`Store image has unexpected dimensions: ${image.relativePath} is ${width}x${height}, expected ${image.width}x${image.height}.`);
    }

    // IHDR bit depth 8 with colour type 2 is 24-bit RGB; the store rejects alpha.
    const bitDepth = data.readUInt8(24);
    const colorType = data.readUInt8(25);
    if (bitDepth !== 8 || colorType !== 2) {
      errors.push(`Store image must be a 24-bit PNG without alpha: ${image.relativePath} has bit depth ${bitDepth}, colour type ${colorType}.`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    validateExtension();
    console.log("Extension validation passed.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
