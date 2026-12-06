# Export Modes

## HTML Online Assets

- [ ] Select HTML page, online assets.
- [ ] Export selected grouped tabs to a custom folder.
- [ ] Confirm each selected tab writes only `N.html`.
- [ ] Confirm deselected tabs do not write files.
- [ ] Turn on Also save a report CSV and confirm `tab-groups.csv` is written at the export root.

## HTML Relevant Assets

- [ ] Select HTML page + relevant assets.
- [ ] Export pages with scripts, stylesheets, images, and icons.
- [ ] Confirm selected tabs write `N.html` plus matching `N_files/`.
- [ ] Confirm stylesheet-internal `url(...)` and `@import` references may remain online URLs.
- [ ] Turn on Also save a report CSV and confirm `tab-groups.csv` contains only selected page rows.
- [ ] On a page with a form, type into a text field, tick a checkbox, pick a select option, and type into a password field. Export and open the saved HTML: the text, checkbox and option are kept, and the password field is empty.
- [ ] Export a page styled by a CSS-in-JS library (for example a React or web-component site) and a page with a chart drawn on a canvas. Confirm the saved HTML keeps the styling and shows the chart as an image.
- [ ] Export a public page that references an image on another site and confirm it still saves. Check the progress log: a reference to a `localhost` or `192.168.x.x` address from a public page is reported as blocked, not fetched.

## HTML All Assets

- [ ] Select HTML page + all assets.
- [ ] Export the same complex page used for relevant assets.
- [ ] Confirm the `_files/` folder may contain additional recursively fetched stylesheet assets.

## MHTML

- [ ] Select MHTML page archives.
- [ ] Export a simple public webpage.
- [ ] Open the `.mhtml` file in Edge.
- [ ] Retry with a complex page and confirm capture failures increment Failed while later tabs continue.
- [ ] Turn on Also save a report CSV and confirm selected MHTML pages are listed.

## CSV Index And Report

- [ ] Select CSV page index.
- [ ] Confirm Also save a report CSV is checked, locked, and shows the "Always on in CSV page index mode" note.
- [ ] Choose another mode and confirm the checkbox returns to its previous setting and unlocks. Choose CSV page index again.
- [ ] Deselect at least one eligible tab.
- [ ] Export `tab-groups.csv`.
- [ ] Confirm `tab-groups.csv` includes selected pages only.
- [ ] Confirm `tab-groups.csv` does not include `selected_for_export`, `skip_reason`, or `group_folder`.
- [ ] Name a tab group `=1+1` (or open a page whose title starts with `=`) and export the CSV. Open it in a spreadsheet app and confirm the cell shows the text `=1+1`, not the result `2`.
- [ ] Confirm a title such as `AND/OR guide ( draft )` appears in the CSV exactly as the browser shows it.

## Filename Modes

- [ ] Keep Numbers selected under Filenames and confirm files use compact numbers.
- [ ] Enable Keep original scan numbers, deselect the first tab in a group, and confirm the next selected file keeps its original number such as `2.html`.
- [ ] Select Page titles under Filenames.
- [ ] Export pages with duplicate, long, and invalid-character titles.
- [ ] Confirm title filenames are sanitized, trimmed, and uniquified.
- [ ] Confirm HTML asset folders use the same title base with `_files`.
- [ ] In Page titles mode with HTML + relevant assets, export a page whose title contains `#`, `%` and spaces (for example `C# Tips 100%`). Open the saved HTML from disk and confirm its images and styles load.

## Close And Retry

- [ ] Enable Close tabs after successful export and confirm successfully exported source tabs close.
- [ ] Confirm failed, deselected, skipped, and CSV-only tabs stay open.
- [ ] With the Downloads fallback and closing on, make a download fail (for example, pause and cancel it in the browser's downloads list while the export waits). Confirm that tab stays open, its page is reported as failed, and Retry failed tabs appears.
- [ ] Export a page with an asset that cannot be fetched (for example, an image URL that returns 404) with closing on. Confirm its tab stays open and the log says `Kept tab open for ...: N asset(s) could not be saved.`
- [ ] Cause at least one page export failure and confirm Retry failed tabs appears after the run, with the failed count in brackets.
- [ ] Click Retry failed tabs (N) and confirm only failed page exports are attempted again.
- [ ] Confirm retry does not write a new `tab-groups.csv` report.
- [ ] Retry after a failure in the middle of a group: export a group of three tabs where the third fails (for example, close or discard it just before exporting), then click Retry failed tabs. Confirm the retry writes `3.html` (and `3_files/`), and leaves `1.html`, `2.html` and their folders untouched, in both Keep both and Overwrite modes.
- [ ] Change the export mode, filename mode or Create TabPack folder after a failed run, then retry. Confirm the retry still writes to the path the failed run planned (the one in its CSV).

## Notes

```text

```
