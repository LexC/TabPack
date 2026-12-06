# Output, Destinations, And Conflicts

## Selected Folder

- [ ] Choose a writable folder outside Downloads.
- [ ] Keep Create TabPack folder enabled and export.
- [ ] Confirm output appears under `Selected folder/TabPack/`.
- [ ] Turn on Also save a report CSV and confirm `tab-groups.csv` appears at the export root.
- [ ] Disable Create TabPack folder and export again.
- [ ] Confirm group folders are written directly inside the selected folder.
- [ ] Confirm `tab-groups.csv` moves with the selected export root.

## Remembered Folder

- [ ] Choose a folder, close TabPack, reopen TabPack.
- [ ] Confirm the folder is restored if Edge still grants write permission.
- [ ] If permission is not granted, confirm the UI asks you to choose the folder again.
- [ ] Choose a folder, restart the browser, and open TabPack again.
- [ ] Confirm the status says the saved folder needs access again and **Restore access** appears next to **Choose folder**.
- [ ] Click **Restore access** once and allow access in the browser prompt.
- [ ] Confirm the folder is selected, the button disappears, and an export writes to that folder.
- [ ] Repeat, but block access in the prompt: confirm the button stays and the status says to choose a folder again.
- [ ] Repeat, but click **Choose folder** and pick another folder: confirm the button disappears.

## Conflict Behavior

- [ ] Export once with Keep both.
- [ ] Export again with Keep both.
- [ ] Confirm existing files remain and new files use suffixes such as `1 (1).html`.
- [ ] Export again with Overwrite.
- [ ] Confirm matching files and `_files/` folders are replaced.
- [ ] Export a group with Overwrite, then make one page fail to capture (for example, close or discard its tab just before exporting) and export again with Overwrite. Confirm the previous `N.html` and `N_files/` for the failed page are still there, unchanged.

## Downloads Fallback

- [ ] Simulate or use a browser context where `showDirectoryPicker` is unavailable or denied.
- [ ] Confirm the Downloads fallback is clearly shown and must be explicitly checked.
- [ ] Export and confirm files are written under `Downloads/TabPack/`.
- [ ] Turn on Also save a report CSV and confirm the fallback also queues `Downloads/TabPack/tab-groups.csv`.

## Notes

```text

```
