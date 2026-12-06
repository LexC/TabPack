# TabPack Manual Testing

Run these files for store-release confidence after automated tests pass.

- `setup-and-release.md`: unpacked install, validation, store assets, build, ZIP inspection.
- `selection.md`: scan preview, selected-by-default behavior, compact numbering.
- `export-modes.md`: HTML, asset, MHTML, optional CSV report, and filename behavior.
- `destinations-and-conflicts.md`: output controls, selected folder, Downloads fallback, Keep both and Overwrite.
- `permissions.md`: optional host permission prompts and denied-access behavior.
- `popup.md`: current-window popup counts.
- `theme-and-layout.md`: Light / Dark / System theme, header actions, layout and keyboard focus.
- `store-regression.md`: docs, privacy, and store packaging checks.

Do not mark browser testing complete unless the unpacked extension has been loaded and tested in Microsoft Edge.

`npm run test:release` automates most prompt-driven steps (see `docs/dev/testing.md`). It stubs the folder picker and permission prompts, so still click through the folder choice, permission prompts and one real export by hand.
