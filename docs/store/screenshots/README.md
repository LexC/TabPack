# Store Screenshots

Run this command before submission:

```text
npm run capture:store-assets
```

Generated screenshots:

- `popup-summary.png`
- `export-preview.png`
- `csv-report-preview.png`

All three are 1280x800 24-bit PNGs without alpha, the size and format the
Chrome Web Store requires; `npm run validate` checks this. The popup is drawn
at twice its size and placed on a 1280x800 canvas with a short caption, since
the popup itself is smaller than any accepted screenshot size.

The popup and export preview screenshots use the dark theme, which matches the
Lex brand; the CSV report screenshot uses the light theme, so both themes are
shown.

Suggested captures:

- Popup with the **Open TabPack** button.
- Export page after scanning grouped tabs.
- CSV report preview with selected grouped tabs.
- Optional manual capture: export result folder showing group folders and numbered files.
