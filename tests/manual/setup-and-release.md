# Setup And Release Checks

## Browser Setup

- [ ] Open `edge://extensions`.
- [ ] Enable Developer mode.
- [ ] Click Load unpacked and select this repository's `extension/` folder.
- [ ] Pin or open the TabPack extension action.
- [ ] Click Open TabPack and confirm `export/export.html` opens.

## Static Checks

- [ ] Run `npm run capture:store-assets`.
- [ ] Run `npm run check`.
- [ ] Confirm generated store screenshots and promotional images exist under `docs/store/`.
- [ ] Confirm `dist/tabpack-<version>.zip` exists.
- [ ] Inspect the ZIP and confirm `manifest.json` is at the ZIP root.
- [ ] Confirm generated ZIP files are not staged for commit.

## Notes

```text

```
