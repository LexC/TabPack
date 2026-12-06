// @ts-check
"use strict";

(function exposeConstants(root) {
  root.TabPackConstants = Object.freeze({
    EXPORT_PAGE_PATH: "export/export.html",
    ROOT_FOLDER_NAME: "TabPack",
    MAX_FOLDER_NAME_LENGTH: 80,
    MAX_ASSET_FILE_NAME_LENGTH: 120,
    HTML_PAGE_MODE: "html",
    HTML_LOCAL_ASSET_PATHS_MODE: "html-local",
    HTML_RELEVANT_ASSETS_MODE: "html-relevant",
    HTML_ALL_ASSETS_MODE: "html-all",
    CSV_MODE: "csv",
    MHTML_MODE: "mhtml",
    HTML_ASSET_NONE: "none",
    HTML_ASSET_RELEVANT: "relevant",
    HTML_ASSET_ALL: "all",
    CSV_FILE_NAME: "tab-groups.csv",
    TITLE_FILENAME_LIMIT: 80,
    // All-assets and relevant-assets limits, per captured page. Assets past a
    // limit keep their online URL and are logged as asset warnings.
    MAX_ASSETS_PER_PAGE: 500,
    MAX_ASSET_BYTES: 50 * 1024 * 1024,
    MAX_PAGE_ASSET_BYTES: 300 * 1024 * 1024,
    MAX_CSS_NESTING_DEPTH: 8,
    // Leaf assets (images, fonts, media, scripts) downloaded at once per page.
    ASSET_FETCH_CONCURRENCY: 6
  });
})(globalThis);
