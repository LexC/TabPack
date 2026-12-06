# TabPack User Guide

TabPack is a Manifest V3 extension for Chromium-based browsers such as
Google Chrome, Microsoft Edge and Brave. It exports the tab groups in your current
browser window as local files.

## Install

TabPack needs a Chromium-based browser, version 98 or later.

### From the Chrome Web Store

Open the [Chrome Web Store listing](https://chromewebstore.google.com/detail/tabpack/ggmonodgelioeccmkbcpniaojnciifno) and click
**Add to Chrome**. Most other Chromium-based browsers can install from the
same page; some, like Edge, first ask you to allow extensions from other stores.

### From a ZIP

1. Download `tabpack-<version>.zip` from the
   [latest release](https://github.com/LexC/TabPack/releases/latest).
2. Unzip it into a folder you will keep. The browser loads the extension from
   that folder, so deleting it removes TabPack.
3. Open your browser's extensions page, such as `chrome://extensions`.
4. Enable **Developer mode**.
5. Click **Load unpacked** and select the unzipped folder.

ZIP installs don't update automatically. To get new versions, use the store
version, or download the new ZIP and replace the folder's contents.

To run it from source, clone this repository and select its `extension/`
folder in step 5 instead.

## Quick Start

1. Put the tabs you want to export into browser tab groups.
2. Click the TabPack extension button.
3. Click **Open TabPack**.
4. Choose an export mode.
5. Click **Choose folder** and grant read/write access.
6. Click **Scan grouped tabs**.
7. Review the preview, deselect any groups or tabs you do not want, and inspect
   skipped tabs.
8. Click the Export button. After a scan it shows how many tabs are selected,
   for example **Export 3 tabs**.

While an export runs, **Stop export** takes the Export button's place. Click it
to stop before the next queued page begins. In-flight browser operations and asset fetches are stopped when the
browser allows it.

When an export ends, the pages it saved are unselected in the preview, so the
tabs still selected are the ones left to do. To save failed pages, use **Retry
failed tabs**: it keeps their planned file names, while exporting again
renumbers the remaining selected tabs. Scan again to select every tab.

In the progress log, each page starts below a dashed divider, and a green
**DONE** badge marks each page that was saved.

## Theme

The three buttons in the footer of the export page (sun, moon and monitor)
choose a **Light**, **Dark** or **System** theme. **System**, the default,
follows your operating system and switches when it does. The popup uses the
same choice. The choice is saved in the extension's local browser storage.

## Example Output

By default, TabPack creates a `TabPack` folder inside the output folder you
choose:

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
```

MHTML mode uses the same group folders with `.mhtml` files. When the report
option is enabled, TabPack writes `tab-groups.csv` at the export root.

## Export Modes

| Mode | Output | Best For |
| --- | --- | --- |
| HTML, online assets | `1.html` | Lightweight page snapshots that may still load live web assets when opened online. |
| HTML, local asset paths | `1.html` | Comparing root HTML against asset-folder modes. References point at local folders, but asset folders are not created. |
| HTML + relevant assets | `1.html` + `1_files/` | The default mode. Saves direct page resources such as scripts, stylesheets, images, icons, media, frames, and `srcset` entries. |
| HTML + all assets | `1.html` + `1_files/` | A deeper archive that also follows stylesheet `url(...)` and `@import` references recursively. May save many files on large sites. |
| MHTML archive | `1.mhtml` | Single-file page archives using Chromium's official `chrome.pageCapture.saveAsMHTML` API. |
| CSV page index | `tab-groups.csv` | A selected-page index without saving page content. |

The checkbox **Also save a report CSV** controls whether `tab-groups.csv` is written.
It is off by default. In CSV page index mode the checkbox is always on and
locked, because the CSV is the export output; your own setting comes back when
you choose another mode.

In the relevant-assets mode, stylesheet-internal `url(...)` and `@import`
references are kept as absolute web URLs instead of being followed recursively.
The all-assets mode follows those references and can therefore save many more
files.

HTML snapshot modes are best-effort because Chromium does not expose the
browser's exact native "Save Page Complete" pipeline to extensions. MHTML is the
most official single-file capture path, but it can still fail or produce
imperfect archives on complex or restricted pages.

## What Gets Exported

- Only tabs in the current browser window are scanned.
- Only selected tabs inside browser tab groups are exported; all eligible
  grouped tabs start selected.
- Ungrouped tabs are ignored.
- Only `http://` and `https://` tabs are exported.
- `edge://`, `chrome://`, extension pages, `file://`, `about:blank`, and other
  unsupported URLs are skipped.
- Collapsed tab groups are included when their tabs exist in the current window.

CSV exports include export timestamp, export mode, group order, group name,
group ID, selected order, tab order, tab index, tab ID, page title, page URL,
file path, and asset folder path. The page title is the title as the browser
shows it, with encoding glitches repaired, curly quotes straightened and line
breaks collapsed to spaces. Cells that start with `=`, `+`, `-` or
`@` are prefixed with `'` so spreadsheet apps don't run them as formulas.

## Destination Folders

The main export flow uses the File System Access API. Click **Choose folder**
and grant read/write access to the folder where TabPack should write files.
Browsers expose the selected folder name to the extension, but not the full
absolute path. Once a folder is in use, the button reads **Change folder**.

The checkbox **Create TabPack folder** is enabled by default. When enabled,
group folders are created inside `TabPack/`. When disabled, group folders are
written directly inside the selected folder.

TabPack remembers export mode, filename mode, report CSV preference,
filename-conflict behavior, fallback preference, and the root-folder checkbox
with extension local storage. When the browser allows it, TabPack also remembers
the selected output folder handle. Browsers often expire write access between
sessions. When that happens, TabPack says the saved folder needs access again
and shows **Restore access** next to **Choose folder**. One click asks the
browser for access to that same folder, so you don't have to find it again. If
the browser blocks access, or you'd rather use another folder, click **Choose
folder**.

If `window.showDirectoryPicker()` is unavailable, blocked, or write permission
is denied, TabPack shows a clearly labeled fallback option. The fallback writes
to:

```text
Downloads/TabPack/
```

The fallback is never silent. For HTML asset modes, selected-folder export keeps
`N.html` and `N_files/` pairs together more reliably than browser-download
fallback handling.

## File Naming

Group folder names come from visible browser tab group names. Untitled groups
use `Group_<groupId>`. Folder names are sanitized for Windows compatibility, and
duplicate sanitized group names get a deterministic suffix such as
`__group_<groupId>`.

Page files are numbered by selected tab order inside each group by default. If a
tab is deselected, remaining selected tabs are compactly renumbered:

```text
1.html
2.html
3.html
```

Enable **Keep original scan numbers** to preserve the numbering shown at scan
time. If the first tab is deselected, the next selected tab can remain `2.html`
instead of becoming `1.html`.

Under **Filenames**, choose **Page titles** instead of **Numbers** to name files
after page titles. Title filenames are sanitized for
Windows compatibility, trimmed to 80 characters before the extension, and
uniquified inside each group:

```text
Example Page.html
Example Page (1).html
```

HTML asset modes create paired folders:

```text
1.html
1_files/
2.html
2_files/
```

Enable **Close tabs after successful export** to close only source tabs whose
files are confirmed written. With the Downloads fallback, TabPack then waits for
the browser to report each download (the page and its assets) as finished
before it closes the tab, so exports take a little longer; with closing off,
downloads are only queued. A page with asset warnings keeps its tab open, since
the saved copy is incomplete and the open tab is the only full copy; the
progress log says why. Failed, deselected, skipped, and CSV-only tabs stay open.
If page exports fail, **Retry failed tabs** appears, with the number of failed
pages in brackets. It retries only those failed page rows from the most recent run without rescanning. A retry writes each page to the
exact path the failed run planned for it, with that run's mode and folder
settings, even if you changed the options since.

MHTML mode writes:

```text
1.mhtml
2.mhtml
3.mhtml
```

CSV mode writes the selected-page index instead of page content:

```text
tab-groups.csv
```

Under **Existing files**, **Keep both** is the default: existing files are not
overwritten. If `1.html` or `1_files/` already exists, TabPack writes
`1 (1).html` and `1 (1)_files/`. Choose **Overwrite** to replace existing files
instead.

## Privacy

TabPack is designed to stay local.

- No uploads.
- No TabPack backend service.
- No analytics.
- No telemetry.
- No login.
- No export-time refetch of the page URL itself.
- HTML exports include text typed into visible form fields, except passwords,
  payment card fields and one-time codes.

HTML asset modes fetch asset URLs referenced by the already-open page so
TabPack can write local `N_files/` folders. Those asset requests may contact the
sites and CDNs already referenced by the page. They send cookies only to the
page's own site; assets on other sites are fetched without cookies. Pages on
public sites can't make TabPack fetch local-network addresses such as
`localhost` or `192.168.x.x`.

See the [Privacy Policy](../PRIVACY.md) for the full policy text.

## Permissions

TabPack requests only the permissions needed to inspect grouped tabs and save
exports.

| Permission | Why It Is Needed |
| --- | --- |
| `tabs` | Read tab titles, URLs, indexes, and window membership for export planning. |
| `tabGroups` | Read browser tab group names, IDs, and ordering. |
| `scripting` | Run the HTML serializer inside exported HTTP/HTTPS tabs. |
| `storage` | Remember export settings. |
| Optional `pageCapture` | Requested at runtime only when exporting MHTML archives. |
| Optional `downloads` | Requested at runtime only when using the explicit `Downloads/TabPack/` fallback. |
| Optional `http://*/*`, `https://*/*` | Requested at runtime for HTML export modes so TabPack can serialize selected web pages and fetch referenced assets. |

HTML export runs its serializer in each exported HTTP/HTTPS tab through the
standard `scripting` API. TabPack has no background service worker. CSV and
MHTML modes do not request optional HTTP/HTTPS host access. Selected-folder
exports do not request the optional `downloads` permission.

## Known Limitations

- HTML snapshot and asset modes are best-effort.
- HTML modes save what the page currently shows where they can: styles added
  by scripts, the text typed into form fields, checkbox and select choices,
  canvas drawings (as images) and open shadow DOM. Password fields, payment
  card fields and one-time codes are never saved.
- Dynamic resources, protected assets, canvases drawn with images from other
  sites, WebGL canvases, closed shadow DOM, service-worker state, cross-origin
  frames, late-loaded data, or blocked requests may not be captured.
- If some assets fail, the `.html` file is still written and the progress log
  reports asset warnings.
- CSV mode is an index only; it does not save page content.
- MHTML capture depends on Chromium support and may fail for restricted,
  internal, or complex pages.
- The browser shows only the chosen folder name to the extension, not its full
  path.
- File System Access support depends on the Edge/Chromium extension page
  context.
- The Downloads fallback always writes below `Downloads/TabPack/`.

## Troubleshooting

- If the Export button is disabled, scan grouped tabs and choose an output
  folder first.
- If every tab is deselected, select at least one tab before exporting.
- If folder selection is canceled, click **Choose folder** again.
- If write permission is denied, choose the folder again or select another
  folder.
- If selected-folder export is unavailable, use the clearly labeled Downloads
  fallback.
- If an HTML export asks for page access, grant the runtime HTTP/HTTPS
  permission so TabPack can serialize selected pages.
- If an HTML asset mode reports asset warnings, inspect the exported `N_files/`
  folder and retry with MHTML mode for a single-file archive.
- If asset warnings say an asset was **skipped**, TabPack hit one of its
  per-page limits. These keep a runaway page from filling memory or disk:
  at most 500 assets per page, 50 MB per asset and 300 MB of assets per page,
  and stylesheet `@import` / `url(...)` chains are followed at most 8 levels
  deep in the all-assets mode. Skipped assets keep their online URL, so the
  saved page still loads them when you are online. MHTML mode has no such
  limits.
- If an asset from another site stays an online reference with an HTTP 401 or
  403 warning, it probably needs a login. TabPack sends cookies only to the
  page's own site, so such assets (rare) aren't saved locally. MHTML mode
  captures them through the browser itself.
- If a warning says a page on a public site referenced a private-network
  address, the page pointed at something on your local network (such as
  `localhost` or a router address). TabPack skips those on purpose.
- If HTML export says it needs the scripting API, reload the unpacked extension
  from the browser extensions page, approve any new permissions, and reopen
  TabPack.
- If MHTML capture fails for some pages, retry with an HTML mode or export a CSV
  index.
