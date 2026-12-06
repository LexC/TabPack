# Testing and Release Checks

Use these commands from the repository root.

Install dependencies from the committed lockfile:

```text
npm ci
```

## Local Checks

```text
npm run typecheck
npm test
npm run validate
npm run build
npm run check
```

`npm run check` is the full release gate. It runs type checking, unit tests, e2e
tests, extension validation, and release ZIP generation.

## Unit Tests

Unit tests use the built-in Node test runner (`npm run test:unit`, or
`node --test tests/unit/export-writer.test.js` for one file). They load the
plain-script modules into Node and replace the browser with fakes from
`tests/unit/support/`:

- `fake-file-system.js`: in-memory File System Access directory and file
  handles, with injectable write, directory, remove and permission failures.
- `fake-export-context.js`: an export context with stubbed browser APIs,
  configurable captured pages, download outcomes and a recording `fetch`.

| File | Covers |
| --- | --- |
| `export-helpers.test.js` | Planning, file names, CSV cells and titles, fetch policy |
| `html-capture.test.js` | Asset fetching, rewriting, limits, cycles, concurrency, fetch policy |
| `export-writer.test.js` | Conflicts, overwrite safety, retry paths, closing tabs, Downloads fallback |
| `browser-api.test.js` | Download completion waiting |
| `export-destination.test.js` | Remembered folder restore and **Restore access** |

## E2E Tests

Playwright tests (`npm run test:e2e`) run in Chromium:

- `extension-smoke.spec.js` loads the unpacked extension (the extension ID is
  read from `chrome://extensions`, because there is no service worker) and
  drives the popup and export page.
- `page-serializer.spec.js` runs the injected serializer against local fixture
  pages: asset names and parity with the shared helpers, URL encoding, and page
  fidelity (script-added styles, form state, doctype, canvas, shadow DOM).

Pass Playwright arguments through, for example
`node scripts/run-playwright-tests.mjs -g "shadow"`.

To smoke-test a release ZIP, unzip it and point the smoke test at it.
`TABPACK_BROWSER_CHANNEL` picks the browser (`chromium` by default, `msedge`
for installed Edge):

```text
TABPACK_EXTENSION_PATH=<unzipped folder> TABPACK_BROWSER_CHANNEL=msedge node scripts/run-playwright-tests.mjs tests/e2e/extension-smoke.spec.js
```

Use `TABPACK_BROWSER_CHANNEL=chrome` for installed Google Chrome. Chrome 137
and later ignores `--load-extension`, so for that channel the test loads the
extension with the DevTools `Extensions.loadUnpacked` command instead.

## Release Regression

`npm run test:release` (or `node scripts/release-regression.mjs [extensionDir]
[channel]`, channel `chromium`, `msedge` or `chrome`) drives the prompt-driven manual steps in a real browser: export
with a failed tab and **Retry failed tabs**, overwrite with a failed capture,
page-title filenames with `#` and `%` opened from disk, MHTML, form state and
canvas in saved HTML, the CSV formula prefix, closing tabs after a confirmed
save, the Downloads fallback with a cancelled download, and **Restore access**
after a browser restart. It prints one PASS/FAIL line per check.

It is not part of `npm run check`. Three things are stubbed because automation
can't click browser prompts: a test copy of the extension has its optional
permissions made required, the folder picker returns a folder in the
origin-private file system (real writes), and after the restart
`queryPermission` reports `"prompt"` to simulate an expired grant. Run it
against an unzipped release ZIP, for example with `msedge`, before publishing.

## WSL Notes

In WSL, Playwright and Node tooling can inherit Windows temp paths. The e2e
test runner normalizes those temp paths to `/tmp` before invoking Playwright.

Playwright e2e tests bind a local `127.0.0.1` server. Sandboxed automation may
need explicit permission for that local listener.

The e2e runner writes Playwright output under `/tmp/tabpack-playwright-results`
by default. Set `PLAYWRIGHT_OUTPUT_DIR` to keep failure artifacts elsewhere.

## Generated Artifacts

These are expected local outputs and should not be committed:

- `node_modules/`
- `dist/*.zip`
- `test-results/`
- `playwright-report/`
- `blob-report/`

The committed `package-lock.json` is source metadata and should be updated when
dependency ranges change. `scripts/assets/iconMain.png` is the source artwork
for generated extension icons. `extension/types/` contains source-only type
declarations. Both are excluded from release ZIPs.

`npm run build:edge` writes `dist/tabpack-edge-<version>.zip`.
`npm run build:chrome` writes `dist/tabpack-chrome-<version>.zip`.
`npm run capture:store-assets` writes reproducible screenshots and promotional
images under `docs/store/`.

## Before Packaging

- Run `npm run check`.
- Run `npm run capture:store-assets` when UI or store text changes.
- Confirm `git status --short` contains only intentional source, docs, test, and
  package metadata changes.
- Do not use files under `dist/` as source documentation; they are release
  outputs.
