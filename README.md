<p align="center">
  <a href="https://chromewebstore.google.com/detail/tabpack/ggmonodgelioeccmkbcpniaojnciifno"><img src="https://img.shields.io/chrome-web-store/v/ggmonodgelioeccmkbcpniaojnciifno?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white&labelColor=001722&color=007a80" alt="Chrome Web Store version"></a>
  <a href="https://github.com/LexC/TabPack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/LexC/TabPack/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white&labelColor=001722" alt="CI status"></a>
  <img src="https://img.shields.io/badge/Manifest-V3-007a80?labelColor=001722" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chromium-98%2B-007a80?labelColor=001722" alt="Chromium 98 or later">
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/telemetry-none-007a80?labelColor=001722" alt="No telemetry"></a>
</p>

<p align="center">
  <img src="docs/store/promo-images/promo-1400x560.png" alt="TabPack: save browser tab groups as local HTML, MHTML, and CSV files." width="100%">
</p>

# TabPack

**Save browser tab groups as local files.**

TabPack is a free and open-source Chromium extension for people who use browser
tab groups as working sets: research sessions, project references, reading
queues, investigations, documentation trails, and anything else worth keeping
outside the browser.

It exports grouped tabs from the current window as local HTML snapshots, HTML
asset folders, MHTML archives, or selected-page CSV indexes. No account, no
backend, no analytics, no telemetry.

<p align="center">
  <a href="https://chromewebstore.google.com/detail/tabpack/ggmonodgelioeccmkbcpniaojnciifno"><img src="https://img.shields.io/badge/Install%20from-Chrome%20Web%20Store-007a80?style=for-the-badge&logo=googlechrome&logoColor=white&labelColor=001722" alt="Install from the Chrome Web Store"></a>
</p>

[User Guide](docs/user-guide.md) · [Privacy Policy](PRIVACY.md) · [Developer Docs](docs/dev/) · [Changelog](CHANGELOG.md)

## Highlights

- Local-first export: files stay on your device.
- Group-aware workflow: ungrouped tabs are skipped by design.
- Selected-by-default review: deselect groups or individual tabs before export.
- Multiple formats: HTML, HTML + `_files`, MHTML, and CSV.
- Predictable output: numbered files, optional page-title filenames, and
  deterministic group folders.
- Runtime-scoped access: broad HTTP/HTTPS access is optional and requested only
  for HTML export modes.

## Screenshots

| Popup Summary | Export Preview |
| --- | --- |
| ![TabPack popup summary](docs/store/screenshots/popup-summary.png) | ![TabPack export preview](docs/store/screenshots/export-preview.png) |

| CSV Preview |
| --- |
| ![TabPack CSV report preview](docs/store/screenshots/csv-report-preview.png) |

## Install

TabPack is a Manifest V3 extension for Chromium-based browsers (Chrome, Edge,
Brave, Vivaldi and others), version 98 or later.

### Chrome Web Store

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/tabpack/ggmonodgelioeccmkbcpniaojnciifno). Most Chromium-based
browsers can install from there; some, like Edge, first ask you to allow
extensions from other stores.

### From a ZIP

1. Download `tabpack-<version>.zip` from the
   [latest release](https://github.com/LexC/TabPack/releases/latest) and unzip it into a folder you keep.
2. Open your browser's extensions page, such as `chrome://extensions`.
3. Enable **Developer mode**, choose **Load unpacked**, and select the unzipped
   folder.

ZIP installs don't update automatically; use the store version to get updates.

To run it from source, do the same with the `extension/` folder of this
repository.

For the full walkthrough, export modes, folder behavior, permissions, and
troubleshooting, read the [User Guide](docs/user-guide.md).

## Output Shape

By default, TabPack writes grouped exports inside a `TabPack/` folder:

```text
Selected output folder/
  TabPack/
    Research/
      1.html
      1_files/
      2.html
      2_files/
    Reading Queue/
      1.html
      1_files/
    tab-groups.csv
```

The CSV file is written at the export root when CSV output or the optional
report is enabled.

## Documentation

| Area | Link |
| --- | --- |
| Use the extension | [User Guide](docs/user-guide.md) |
| Privacy and data handling | [Privacy Policy](PRIVACY.md) |
| Runtime architecture and conventions | [Developer Docs](docs/dev/) |
| Testing and release checks | [Testing Guide](docs/dev/testing.md) |
| Manual QA | [Manual Checklists](tests/manual/) |
| Store listing and images | [Store Docs](docs/store/) |

## Development

Runtime extension files live in `extension/`. Repository-level files support
documentation, validation, testing, asset generation, and release packaging.

```text
npm install
npm run check
```

Useful commands:

```text
npm test
npm run validate
npm run capture:store-assets
npm run build
```

`npm run build` writes ZIP packages under `dist/`; generated ZIPs are ignored
by git.

Validation, Playwright smoke tests, store asset generation, and release ZIP
builds all run as part of `npm run check`.

## Contributing

Issues, fixes, documentation improvements, and careful feature ideas are
welcome. Please keep changes aligned with TabPack's core promise: local-first
tab-group export with clear user control over what gets written and where.

Read the [Contributing Guide](.github/CONTRIBUTING.md) before opening a pull request.
Pull requests need a one-time signature of the
[Contributor License Agreement](.github/CLA.md).

## License

TabPack is free and open-source software released under the [MIT License](LICENSE).

Copyright (c) 2026 Lex. "Lex" is the name TabPack is developed and published
under.
