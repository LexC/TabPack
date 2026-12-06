# TabPack Privacy Policy

TabPack is designed as a local-only browser extension.

## Data Collection

TabPack does not collect, transmit, sell, rent, or share personal data.

The extension does not use analytics, telemetry, tracking pixels, remote logging, advertising SDKs, or external application servers.

## Local Browser Access

TabPack reads tab metadata when you open the popup or scan grouped tabs. It reads page content only when you explicitly export selected grouped tabs in an HTML mode. This access is used to create files on your device.

The extension can read:

- URLs and titles of tabs in the current browser window.
- Microsoft Edge or Chromium tab group metadata.
- Page HTML and referenced page assets for supported export modes.
- The text currently typed into visible form fields on pages exported in an HTML mode, so the saved page shows what you saw. Password fields, payment card fields and one-time codes are never saved.
- Export preferences stored locally by the browser, such as mode and conflict behavior, and the chosen light, dark or system theme.

## File Exports

Exports are written to the folder you choose with the File System Access API, or to the clearly labeled Downloads fallback when selected-folder export is unavailable.

When the browser allows it, TabPack stores a local folder handle so the same output folder can be restored later. If the browser no longer grants write permission, TabPack asks you to choose the folder again.

TabPack does not upload exported files anywhere.

## Network Requests

HTML asset export modes may fetch assets that are already referenced by the open page so they can be saved into local `_files` folders. The extension does not refetch the page URL itself for export.

Asset requests send your cookies only to the page's own site (the exact origin of the page, such as `https://www.example.com`). Assets on any other site, including CDNs, are fetched without cookies, and a redirect from the page's own site is followed without cookies. A page on a public site cannot make TabPack fetch addresses on your local or private network (such as `localhost`, `192.168.x.x` or `.local` names); those references are skipped and keep their online URL.

HTTP/HTTPS host access is requested at runtime for HTML export modes. CSV and MHTML exports do not need that optional host access.

## Contact

For privacy questions, use the support contact listed on the store listing or open an issue at https://github.com/LexC/TabPack.
