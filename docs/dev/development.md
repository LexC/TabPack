# TabPack Developer Guide

TabPack is a plain Manifest V3 extension. Runtime files are loaded directly by
Chrome/Edge with script tags; there is no bundler and no compiled output for
extension code. There is no background context (no service worker): the popup
and the export page do all the work.

## Runtime Architecture

- `extension/shared/tokens.css` holds the design tokens (the Lex brand palette,
  light and dark) and the styles shared by both pages: buttons, segmented
  controls, the wordmark stripe and the focus ring. Page stylesheets only lay
  things out with these tokens.
- `extension/shared/theme.js` applies the Light / Dark / System theme. It loads
  in `<head>` on both pages, before the stylesheets, so the theme is set before
  the first paint. It keeps the choice in `localStorage` (key `tabpack.theme`)
  because that can be read synchronously, and sets `data-theme` on `<html>`.
- `extension/shared/constants.js` owns cross-page constants and mode names.
- `extension/shared/browser-api.js` is the callback-to-Promise boundary for
  browser APIs. Extension pages should call this wrapper instead of using
  callback-style `chrome.*` APIs directly.
- `extension/shared/export-helpers.js` contains pure export planning, filename,
  path, CSV, and tab-eligibility logic. Keep browser, DOM, and filesystem side
  effects out of this file so it stays easy to unit test. It is the single home
  of the asset file-name helpers (`sanitizeAssetFileName`, `trimAssetFileName`,
  `uniquifyAssetFileName`) and of the asset fetch policy
  (`getAssetFetchPolicy`, `isPrivateNetworkHost`).
- `extension/popup/` is the small summary surface that opens the export page.
- `extension/export/export.js` is the export page entrypoint. It owns page state,
  bootstrapping, preferences, scanning, and high-level export orchestration.
- `extension/export/export-renderer.js` owns preview, skipped-tab rendering,
  progress, counters, and log output.
- `extension/export/export-destination.js` owns folder selection, remembered
  directory handles (including the **Restore access** flow), File System Access
  permission checks, and Downloads fallback visibility. The folder-handle store
  defaults to IndexedDB; tests inject `context.directoryStore` instead.
- `extension/export/export-writer.js` owns selected-folder writes, Downloads
  fallback downloads, conflict handling, CSV blobs, and export result records.
- `extension/export/html-capture.js` owns HTML serialization, asset fetching,
  stylesheet URL rewriting, MHTML capture, and asset warning reporting. It runs
  the serializer only through `chrome.scripting.executeScript`. Asset fetches
  follow the fetch policy (cookies only for the page's own origin, no
  private-network fetches from public pages), the per-page limits in
  `constants.js`, and a small concurrency pool for leaf assets.
- `extension/export/page-serializer.js` is injected into exported pages. It must
  stay self-contained because the browser serializes the function body into tabs.
  It keeps its own copy of the asset file-name helpers; the e2e parity test
  fails if that copy drifts from `export-helpers.js`.

## Script Load Order

Both pages load `../shared/theme.js` in `<head>`, then `../shared/tokens.css`,
then their own stylesheet. The export page then loads scripts at the end of
`<body>` in dependency order:

```html
../shared/constants.js
../shared/browser-api.js
../shared/export-helpers.js
page-serializer.js
html-capture.js
export-renderer.js
export-destination.js
export-writer.js
export.js
```

The shared public globals are `TabPackConstants`, `TabPackBrowserApi`,
`TabPackExportHelpers`, and `TabPackTheme`. Export-page-only modules expose internal `TabPack...`
factory globals so the entrypoint can compose them without a build step.

## Coding Conventions

- Add `// @ts-check` to JavaScript and document cross-file shapes in
  `extension/types/tabpack-globals.d.ts`.
- Keep pure logic in `shared/export-helpers.js`; keep DOM writes in renderer
  modules; keep browser/filesystem effects behind focused modules.
- Prefer small named functions over inline branching in event handlers.
- Add comments where they explain browser-extension constraints or non-obvious
  failure handling. Avoid comments that restate obvious assignments.
- Keep permissions minimal and document any permission change in README.
- `manifest.json` declares `minimum_chrome_version`. If you use a browser API
  newer than that version, raise it and note why in the changelog.
- Do not commit generated `node_modules/`, `dist/*.zip`, Playwright reports, or
  `test-results/`.

## Related Guides

- [Documentation Guide](documentation.md)
- [Testing and Release Checks](testing.md)
