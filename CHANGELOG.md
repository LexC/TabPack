# Changelog

## Unreleased

### Security

- Password fields are no longer saved when a site copies the typed password into the field's HTML, or when "show password" turned the field into a text field.
- A page title or URL can no longer end the TabPack note in a saved HTML file early and add markup after it.
- A hostile stylesheet can no longer freeze the export page: CSS `url(...)` references are now found in linear time.
- Assets that send no file size, or a wrong one, now stop downloading once they pass the 50 MB per-asset limit, instead of being read into memory first.
- A tab that has moved to another site since the scan fails with a message to scan again. It is not saved under the old site's name and is not closed. A tab that moves to another site while it is being saved stays open.
- More local-network addresses are recognized and blocked for pages on public sites: IPv6 addresses that embed an IPv4 address (IPv4-compatible, NAT64, 6to4), the old IPv6 site-local range, and special-purpose IPv4 ranges (benchmarking, IETF protocol, multicast, reserved).
- CI runs with a read-only token, and the CLA workflow's third-party action is pinned to a commit.

## 1.2.0

### Fixed

- **Retry failed tabs** now writes each page to the exact path the failed run planned for it, with that run's mode and folder settings, instead of renumbering it.
- Overwrite mode no longer deletes the previous `N.html`, `N_files/`, `N.mhtml` or `tab-groups.csv` before the new capture succeeds, so a failed capture keeps the old export.
- Exports no longer hang on pages with very long colliding asset names, or on stylesheets that import each other.
- Asset paths now work for page titles and folders containing `#`, `%`, spaces or commas.
- A stylesheet asset can no longer take a file name the page already uses, which could save the wrong content under that name.

### Security

- Asset requests send cookies only to the page's own site. Assets on other sites, and redirects from the page's site, are fetched without cookies.
- Pages on public sites can no longer make TabPack fetch addresses on your local or private network.
- CSV cells that start with `=`, `+`, `-`, `@`, a tab or a carriage return are prefixed with `'` so spreadsheet apps don't run them as formulas.

### Changed

- **Close tabs after successful export** closes a tab only after its files are confirmed written. With the Downloads fallback it waits for the browser to report each download as finished. Tabs whose page had asset warnings stay open.
- HTML asset modes now have per-page limits (500 assets, 50 MB per asset, 300 MB per page, 8 levels of stylesheet nesting). Skipped assets keep their online URL.
- Assets download in parallel (up to 6 at a time per page), so asset-heavy pages export much faster.
- Saved HTML is closer to what you saw: styles added by scripts, adopted style sheets, text typed into form fields (never passwords, payment fields or one-time codes), checkbox and select choices, the full doctype, canvas drawings and open shadow DOM are kept.
- CSV page titles keep their original wording and spacing. Only encoding glitches, curly quotes and line breaks are cleaned.
- When the remembered output folder needs access again, a **Restore access** button asks for it in one click instead of re-picking the folder.
- The background service worker has been removed: HTML pages are serialized only through the `scripting` API. The extension now declares a minimum browser version of 98. No action is needed when updating.

## 1.1.0

- Add an optional `tab-groups.csv` report checkbox, off by default.
- Change `tab-groups.csv` to include selected pages only with a simplified column order.
- Add numbered/page-title filename modes with sanitized title filenames.
- Merge destination, report, filename, and conflict controls into one compact Output section.
- Remember export settings and best-effort selected output folder access.
- Add selected-by-default group and tab toggles with compact selected-tab numbering.
- Move HTTP/HTTPS page access to runtime optional host permissions for HTML exports.
- Add current-window counts to the popup.
- Replace `TESTING.md` with focused manual files plus unit, Playwright, and CI coverage.

## 1.0.0

- Initial store-ready release.
- Export grouped tabs as HTML snapshots, HTML asset folders, MHTML archives, or CSV indexes.
- Support selected-folder export with an explicit Downloads fallback.
- Add store packaging structure, validation scripts, and release ZIP generation.
