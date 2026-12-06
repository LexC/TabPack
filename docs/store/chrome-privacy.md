# Chrome Web Store Privacy Tab

Answers for the **Privacy** tab of the Chrome Web Store developer dashboard.
The justifications are shown to the review team; the data usage answers are
shown publicly on the item's page. Keep them in step with
[PRIVACY.md](../../PRIVACY.md) and `extension/manifest.json`.

## Single Purpose

Save the browser's tab groups as local files. TabPack exports the grouped tabs in the current window as HTML, MHTML or CSV files, one folder per group, written to a folder the user chooses on their own device.

## Permission Justifications

### tabs

TabPack lists the tabs in the current window to find which ones belong to tab groups, and reads their URLs and titles to build the export preview, file names and the CSV index. It opens the export page in a new tab. If the user turns on "Close tabs after successful export", it closes only the tabs whose files were confirmed saved.

### tabGroups

Each tab group becomes a folder in the export. TabPack reads each group's name to name the folder and to show the groups in the export preview. It never changes or moves groups.

### scripting

In the HTML export modes, TabPack injects its serializer into each selected tab when the user starts an export. The serializer reads the page as it is currently displayed (styles, form state, canvas drawings) so it can be saved as an HTML file. Nothing is injected until the user exports, and only into the tabs they selected.

### storage

TabPack saves the user's export settings (export mode, filename style, conflict behaviour, report option) in local extension storage so they are remembered next time. Nothing is synced or sent anywhere.

### pageCapture

Optional permission, requested only when the user picks the MHTML archive mode. TabPack uses it to save each selected tab as an .mhtml file with the browser's built-in page capture.

### downloads

Optional permission, requested only when the browser can't write to a chosen folder and the user picks the Downloads fallback. TabPack uses it to save the export files into the Downloads folder and to confirm each download finished before reporting success or closing a tab.

## Data Usage

### What user data do you plan to collect?

Leave every box unchecked.

TabPack reads tab URLs, titles and page content, but only to write files on the user's own device. None of it is sent to the developer or any server; there are no analytics, telemetry or accounts. In the HTML asset modes, the browser fetches images, styles and fonts the page already references, from the sites that host them, so they can be saved next to the page. That data never reaches the developer either.

### Certifications

Check all three:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Privacy Policy URL

```text
https://github.com/LexC/TabPack/blob/main/PRIVACY.md
```

The repository must be public for reviewers to open this link.
