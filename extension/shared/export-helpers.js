// @ts-check
"use strict";

(function exposeExportHelpers(root) {
  const constants = /** @type {Partial<TabPackConstantsApi>} */ (root.TabPackConstants || {});
  const ROOT_FOLDER_NAME = constants.ROOT_FOLDER_NAME || "TabPack";
  const MAX_FOLDER_NAME_LENGTH = constants.MAX_FOLDER_NAME_LENGTH || 80;
  const HTML_PAGE_MODE = constants.HTML_PAGE_MODE || "html";
  const HTML_LOCAL_ASSET_PATHS_MODE = constants.HTML_LOCAL_ASSET_PATHS_MODE || "html-local";
  const HTML_RELEVANT_ASSETS_MODE = constants.HTML_RELEVANT_ASSETS_MODE || "html-relevant";
  const HTML_ALL_ASSETS_MODE = constants.HTML_ALL_ASSETS_MODE || "html-all";
  const CSV_MODE = constants.CSV_MODE || "csv";
  const MHTML_MODE = constants.MHTML_MODE || "mhtml";
  const CSV_FILE_NAME = constants.CSV_FILE_NAME || "tab-groups.csv";
  const TITLE_FILENAME_LIMIT = constants.TITLE_FILENAME_LIMIT || 80;
  const MAX_ASSET_FILE_NAME_LENGTH = constants.MAX_ASSET_FILE_NAME_LENGTH || 120;
  const MAX_UNIQUE_NAME_ATTEMPTS = 10000;
  const FILENAME_MODE_NUMBERED = "numbered";
  const FILENAME_MODE_TITLE = "title";
  const OPTIONAL_HOST_ORIGINS = ["http://*/*", "https://*/*"];

  /**
   * Return unique browser tab-group IDs from a tab list, excluding the browser's
   * sentinel "not grouped" ID.
   */
  function collectTabGroupIds(tabs, options = {}) {
    const noGroupId = typeof options.noGroupId === "number" ? options.noGroupId : -1;
    const groupIds = new Set();

    for (const tab of tabs || []) {
      if (typeof tab.groupId === "number" && tab.groupId !== noGroupId) {
        groupIds.add(tab.groupId);
      }
    }

    return Array.from(groupIds);
  }

  /**
   * Build the pure export plan used by popup summaries, preview rendering,
   * file writers, and CSV generation.
   */
  function buildExportPlanFromTabs(tabs, groupMetadata, options = {}) {
    const skippedTabs = [];
    const eligibleTabs = [];
    const noGroupId = typeof options.noGroupId === "number" ? options.noGroupId : -1;
    const selectedKeys = options.selectedKeys ? new Set(options.selectedKeys) : null;
    const sortedTabs = [...(tabs || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    for (const tab of sortedTabs) {
      const metadata = getGroupMetadata(groupMetadata, tab.groupId);

      if (typeof tab.id !== "number") {
        skippedTabs.push(makeSkippedTab(tab, "missing tab ID", metadata));
        continue;
      }

      if (tab.groupId === noGroupId || typeof tab.groupId !== "number") {
        skippedTabs.push(makeSkippedTab(tab, "ungrouped", metadata));
        continue;
      }

      if (!isSupportedTabUrl(tab.url)) {
        skippedTabs.push(makeSkippedTab(tab, "unsupported URL", metadata));
        continue;
      }

      eligibleTabs.push(tab);
    }

    const groupsById = new Map();

    for (const tab of eligibleTabs) {
      const metadata = getGroupMetadata(groupMetadata, tab.groupId);
      if (!metadata) {
        skippedTabs.push(makeSkippedTab(tab, "missing group metadata", metadata));
        continue;
      }

      if (!groupsById.has(tab.groupId)) {
        const originalTitle = metadata.title || `Group_${tab.groupId}`;
        groupsById.set(tab.groupId, {
          groupId: tab.groupId,
          originalTitle,
          sanitizedFolderName: "",
          firstTabIndex: tab.index ?? 0,
          selectedCount: 0,
          files: []
        });
      }

      const selectionKey = makeSelectionKey(tab.groupId, tab.id);
      groupsById.get(tab.groupId).files.push({
        selectionKey,
        selected: selectedKeys ? selectedKeys.has(selectionKey) : true,
        tabId: tab.id,
        tabIndex: tab.index ?? 0,
        order: 0,
        selectedOrderInGroup: "",
        title: tab.title || tab.url || "Untitled page",
        url: tab.url,
        outputExtension: "",
        baseFileName: "",
        fileName: "",
        referenceAssetFolderName: "",
        assetFolderName: "",
        plannedRelativePath: "",
        plannedReferenceAssetFolderPath: "",
        plannedAssetFolderPath: ""
      });
    }

    const groups = [...groupsById.values()].sort((a, b) => a.firstTabIndex - b.firstTabIndex);
    assignUniqueFolderNames(groups);

    for (const group of groups) {
      group.files.sort((a, b) => a.tabIndex - b.tabIndex);
      group.files.forEach((file, index) => {
        file.order = index + 1;
      });
    }

    annotateSkippedGroupFolders(skippedTabs, groupsById, groupMetadata);

    const plan = {
      mode: options.mode || HTML_RELEVANT_ASSETS_MODE,
      generatedAt: options.generatedAt || new Date().toISOString(),
      groups,
      skippedTabs,
      totalEligibleTabs: groups.reduce((total, group) => total + group.files.length, 0),
      totalSelectedTabs: 0,
      totalDeselectedTabs: 0,
      csvFileName: CSV_FILE_NAME,
      csvRelativePath: "",
      filenameMode: FILENAME_MODE_NUMBERED,
      preserveOriginalNumbers: false
    };

    applyModeAndPaths(plan, options);
    return plan;
  }

  function annotateSkippedGroupFolders(skippedTabs, groupsById, groupMetadata) {
    for (const skippedTab of skippedTabs) {
      if (typeof skippedTab.groupId !== "number") {
        continue;
      }

      const eligibleGroup = groupsById.get(skippedTab.groupId);
      if (eligibleGroup) {
        skippedTab.groupName = eligibleGroup.originalTitle;
        skippedTab.groupFolder = eligibleGroup.sanitizedFolderName;
        continue;
      }

      const metadata = getGroupMetadata(groupMetadata, skippedTab.groupId);
      if (metadata) {
        skippedTab.groupName = metadata.title || `Group_${skippedTab.groupId}`;
        skippedTab.groupFolder = sanitizeFolderName(skippedTab.groupName, skippedTab.groupId);
      }
    }
  }

  function getGroupMetadata(groupMetadata, groupId) {
    if (typeof groupId !== "number" || !groupMetadata) {
      return null;
    }

    if (typeof groupMetadata.get === "function") {
      return groupMetadata.get(groupId) || groupMetadata.get(String(groupId)) || null;
    }

    return groupMetadata[groupId] || groupMetadata[String(groupId)] || null;
  }

  function makeSelectionKey(groupId, tabId) {
    return `${groupId}:${tabId}`;
  }

  /**
   * Recompute selected file names and output paths after mode, destination, or
   * selection changes. The plan object is mutated intentionally for UI reuse.
   */
  function applyModeAndPaths(plan, options = {}) {
    const mode = options.mode || plan.mode || HTML_RELEVANT_ASSETS_MODE;
    const rootFolderName = options.rootFolderName || ROOT_FOLDER_NAME;
    const createRootFolder = options.createRootFolder !== false;
    const downloadsFallback = Boolean(options.downloadsFallback);
    const filenameMode = options.filenameMode === FILENAME_MODE_TITLE
      ? FILENAME_MODE_TITLE
      : FILENAME_MODE_NUMBERED;
    const preserveOriginalNumbers = Boolean(options.preserveOriginalNumbers);
    const extension = mode === MHTML_MODE ? "mhtml" : "html";

    plan.mode = mode;
    plan.filenameMode = filenameMode;
    plan.preserveOriginalNumbers = preserveOriginalNumbers;
    // The destination layout travels with the plan, so the writer (and a
    // later retry of this plan) never has to read live UI controls.
    plan.createRootFolder = createRootFolder;
    plan.downloadsFallback = downloadsFallback;
    plan.csvFileName = CSV_FILE_NAME;
    plan.csvRelativePath = buildRootRelativePath(CSV_FILE_NAME, { rootFolderName, createRootFolder, downloadsFallback });

    let selectedTotal = 0;
    let eligibleTotal = 0;

    for (const group of plan.groups || []) {
      let selectedOrder = 0;
      const usedBaseNames = new Set();
      eligibleTotal += group.files.length;

      for (const file of group.files) {
        const isSelected = file.selected !== false;
        file.selected = isSelected;
        file.outputExtension = mode === CSV_MODE || !isSelected ? "" : extension;

        if (isSelected) {
          selectedOrder += 1;
          const fileNumber = preserveOriginalNumbers && filenameMode === FILENAME_MODE_NUMBERED
            ? file.order
            : selectedOrder;
          file.selectedOrderInGroup = selectedOrder;
          file.baseFileName = allocatePageBaseFileName(file, fileNumber, usedBaseNames, {
            filenameMode,
            titleLimit: TITLE_FILENAME_LIMIT
          });
          file.fileName = mode === CSV_MODE ? "" : `${file.baseFileName}.${extension}`;
          file.referenceAssetFolderName = mode !== CSV_MODE && (isHtmlLocalReferenceMode(mode) || isHtmlAssetMode(mode))
            ? `${file.baseFileName}_files`
            : "";
          file.assetFolderName = mode !== CSV_MODE && isHtmlAssetMode(mode)
            ? file.referenceAssetFolderName
            : "";
          file.plannedRelativePath = file.fileName
            ? buildPlannedRelativePath(group.sanitizedFolderName, file.fileName, { rootFolderName, createRootFolder, downloadsFallback })
            : "";
          file.plannedReferenceAssetFolderPath = isHtmlLocalReferenceMode(mode)
            ? buildPlannedRelativePath(group.sanitizedFolderName, `${file.referenceAssetFolderName}/`, { rootFolderName, createRootFolder, downloadsFallback })
            : "";
          file.plannedAssetFolderPath = file.assetFolderName
            ? buildPlannedRelativePath(group.sanitizedFolderName, `${file.assetFolderName}/`, { rootFolderName, createRootFolder, downloadsFallback })
            : "";
        } else {
          file.selectedOrderInGroup = "";
          file.baseFileName = "";
          file.fileName = "";
          file.referenceAssetFolderName = "";
          file.assetFolderName = "";
          file.plannedRelativePath = "";
          file.plannedReferenceAssetFolderPath = "";
          file.plannedAssetFolderPath = "";
        }
      }

      group.selectedCount = selectedOrder;
      selectedTotal += selectedOrder;
    }

    plan.totalEligibleTabs = eligibleTotal;
    plan.totalSelectedTabs = selectedTotal;
    plan.totalDeselectedTabs = Math.max(0, eligibleTotal - selectedTotal);
    return plan;
  }

  /**
   * Return a deep copy of `plan` with only the files in `selectionKeys`
   * selected, keeping every file name, asset folder and planned path exactly
   * as they were. Retry uses this on the plan that actually ran, so a failed
   * tab is written to the same path, never renumbered.
   *
   * A file that had no output in that plan (it was not selected) cannot be
   * selected here.
   *
   * @param {TabPackExportPlan} plan
   * @param {Iterable<string>} selectionKeys
   */
  function selectFilesKeepingPaths(plan, selectionKeys) {
    const keys = new Set(selectionKeys || []);
    const copy = clonePlainData(plan);
    let selectedTotal = 0;
    let eligibleTotal = 0;

    for (const group of copy.groups || []) {
      let selectedCount = 0;
      for (const file of group.files) {
        file.selected = keys.has(file.selectionKey) && Boolean(file.fileName);
        if (file.selected) {
          selectedCount += 1;
        }
      }
      group.selectedCount = selectedCount;
      selectedTotal += selectedCount;
      eligibleTotal += group.files.length;
    }

    copy.totalEligibleTabs = eligibleTotal;
    copy.totalSelectedTabs = selectedTotal;
    copy.totalDeselectedTabs = Math.max(0, eligibleTotal - selectedTotal);
    return copy;
  }

  /** Deep copy of plain plan data. */
  function clonePlainData(value) {
    return typeof structuredClone === "function"
      ? structuredClone(value)
      : JSON.parse(JSON.stringify(value));
  }

  function buildPlannedRelativePath(groupFolderName, fileName, options = {}) {
    const rootFolderName = options.rootFolderName || ROOT_FOLDER_NAME;
    if (options.downloadsFallback || options.createRootFolder !== false) {
      return `${rootFolderName}/${groupFolderName}/${fileName}`;
    }

    return `${groupFolderName}/${fileName}`;
  }

  function buildRootRelativePath(fileName, options = {}) {
    const rootFolderName = options.rootFolderName || ROOT_FOLDER_NAME;
    if (options.downloadsFallback || options.createRootFolder !== false) {
      return `${rootFolderName}/${fileName}`;
    }

    return fileName;
  }

  function allocatePageBaseFileName(file, selectedOrder, usedBaseNames, options = {}) {
    const numberedBase = String(selectedOrder);
    const filenameMode = options.filenameMode === FILENAME_MODE_TITLE
      ? FILENAME_MODE_TITLE
      : FILENAME_MODE_NUMBERED;
    const rawBaseName = filenameMode === FILENAME_MODE_TITLE
      ? sanitizePageFileBaseName(file.title, options.titleLimit || TITLE_FILENAME_LIMIT)
      : numberedBase;
    const baseName = rawBaseName || numberedBase;
    const key = baseName.toLowerCase();

    if (!usedBaseNames.has(key)) {
      usedBaseNames.add(key);
      return baseName;
    }

    let counter = 1;
    let candidate = appendFileNameSuffix(baseName, counter, options.titleLimit || TITLE_FILENAME_LIMIT);

    while (usedBaseNames.has(candidate.toLowerCase())) {
      counter += 1;
      candidate = appendFileNameSuffix(baseName, counter, options.titleLimit || TITLE_FILENAME_LIMIT);
    }

    usedBaseNames.add(candidate.toLowerCase());
    return candidate;
  }

  // Reserves room for the suffix before joining, like uniquifyAssetFileName,
  // so the suffix can never be trimmed off again.
  function appendFileNameSuffix(baseName, counter, maxLength) {
    const suffix = ` (${counter})`;
    const trimmedBase = trimPageFileBaseName(baseName, Math.max(1, maxLength - suffix.length)) || "Page";
    return `${trimmedBase}${suffix}`;
  }

  function sanitizePageFileBaseName(input, maxLength = TITLE_FILENAME_LIMIT) {
    let sanitized = String(input || "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .trimStart()
      .replace(/[.\s]+$/g, "");

    if (isReservedWindowsName(sanitized)) {
      sanitized = `${sanitized}_page`;
    }

    return trimPageFileBaseName(sanitized, maxLength);
  }

  function trimPageFileBaseName(fileName, maxLength = TITLE_FILENAME_LIMIT) {
    return String(fileName)
      .slice(0, maxLength)
      .replace(/[.\s]+$/g, "");
  }

  /**
   * Generate the selected-page CSV index from the current plan and final writer
   * results.
   */
  function generateCsvIndex(plan, options = {}) {
    const exportedAt = options.exportedAt || new Date().toISOString();
    const pageResults = new Map((options.pageResults || []).map((result) => {
      return [result.selectionKey, result];
    }));
    const rows = [[
      "exported_at",
      "export_mode",
      "group_order",
      "group_name",
      "group_id",
      "selected_order_in_group",
      "tab_order_in_group",
      "tab_index",
      "tab_id",
      "page_title",
      "page_url",
      "file_path",
      "asset_folder_path"
    ]];

    for (const [groupIndex, group] of (plan.groups || []).entries()) {
      for (const file of group.files) {
        if (!file.selected) {
          continue;
        }

        const pageResult = pageResults.get(file.selectionKey) || {};
        rows.push([
          exportedAt,
          plan.mode,
          String(groupIndex + 1),
          group.originalTitle,
          String(group.groupId),
          String(file.selectedOrderInGroup),
          String(file.order),
          String(file.tabIndex),
          String(file.tabId),
          cleanCsvPageTitle(file.title),
          file.url,
          pageResult.finalRelativePath || pageResult.requestedRelativePath || file.plannedRelativePath,
          pageResult.finalAssetFolderPath || file.plannedAssetFolderPath || file.plannedReferenceAssetFolderPath
        ]);
      }
    }

    return rows.map((row) => row.map(formatCsvCell).join(",")).join("\r\n") + "\r\n";
  }

  function getSelectedCsvRowCount(plan) {
    return (plan.groups || []).reduce((total, group) => {
      return total + group.files.filter((file) => file.selected).length;
    }, 0);
  }

  // Spreadsheet apps run a cell that starts with one of these as a formula, even
  // when it is quoted. Page titles and group names come from websites and the
  // user, so every cell is neutralized with a leading apostrophe (OWASP advice).
  const CSV_FORMULA_TRIGGER_PATTERN = /^[=+\-@\t\r]/;

  function formatCsvCell(value) {
    let text = String(value ?? "");
    if (CSV_FORMULA_TRIGGER_PATTERN.test(text)) {
      text = `'${text}`;
    }
    return `"${text.replace(/"/g, '""')}"`;
  }

  function cleanCsvPageTitle(value) {
    // Only repairs: the CSV records the title the browser showed, so wording and
    // spacing are kept (no AND/OR or bracket/comma rewriting).
    return repairMojibake(String(value || ""))
      .replace(/[\u201C\u201D\u201E\u201F]/g, "\"")
      .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
      .replace(/[\x00-\x1F\x7F]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function repairMojibake(value) {
    return String(value)
      .replace(/\u00e2\u20ac\u0153/g, "\u201C")
      .replace(/\u00e2\u20ac\u009d/g, "\u201D")
      .replace(/\u00e2\u20ac\u2122/g, "\u2019")
      .replace(/\u00e2\u20ac\u02dc/g, "\u2018")
      .replace(/\u00e2\u20ac\u201c/g, "\u2013")
      .replace(/\u00e2\u20ac\u201d/g, "\u2014")
      .replace(/\u00e2\u20ac\u00a6/g, "\u2026")
      .replace(/\u00c2\u00a0/g, " ");
  }

  /**
   * Produce the popup's current-window summary without requiring tab-group
   * metadata.
   */
  function summarizeTabs(tabs, options = {}) {
    const noGroupId = typeof options.noGroupId === "number" ? options.noGroupId : -1;
    const groupIds = new Set();
    let eligibleGroupedTabs = 0;
    let unsupportedGroupedTabs = 0;
    let ungroupedTabs = 0;
    let missingTabIds = 0;

    for (const tab of tabs || []) {
      if (typeof tab.id !== "number") {
        missingTabIds += 1;
        continue;
      }

      if (tab.groupId === noGroupId || typeof tab.groupId !== "number") {
        ungroupedTabs += 1;
        continue;
      }

      groupIds.add(tab.groupId);

      if (isSupportedTabUrl(tab.url)) {
        eligibleGroupedTabs += 1;
      } else {
        unsupportedGroupedTabs += 1;
      }
    }

    return {
      groupCount: groupIds.size,
      eligibleGroupedTabs,
      unsupportedGroupedTabs,
      ungroupedTabs,
      missingTabIds,
      skippedTabs: unsupportedGroupedTabs + ungroupedTabs + missingTabIds
    };
  }

  function assignUniqueFolderNames(groups) {
    const usedNames = new Set();

    for (const group of groups) {
      const baseName = sanitizeFolderName(group.originalTitle, group.groupId);
      let folderName = baseName;

      if (usedNames.has(folderName.toLowerCase())) {
        folderName = appendGroupSuffix(baseName, group.groupId);
      }

      while (usedNames.has(folderName.toLowerCase())) {
        folderName = appendGroupSuffix(folderName, group.groupId);
      }

      usedNames.add(folderName.toLowerCase());
      group.sanitizedFolderName = folderName;
    }
  }

  function sanitizeFolderName(input, groupId) {
    const fallbackName = `Group_${groupId}`;
    let sanitized = String(input || fallbackName)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .trimStart()
      .replace(/[.\s]+$/g, "");

    if (!sanitized) {
      sanitized = fallbackName;
    }

    if (isReservedWindowsName(sanitized)) {
      sanitized = `${sanitized}_group`;
    }

    sanitized = trimFolderName(sanitized);
    return sanitized || fallbackName;
  }

  // Reserves room for the suffix before joining (see uniquifyAssetFileName).
  function appendGroupSuffix(baseName, groupId) {
    const suffix = `__group_${groupId}`;
    const maxBaseLength = Math.max(1, MAX_FOLDER_NAME_LENGTH - suffix.length);
    const trimmedBase = trimFolderName(baseName.slice(0, maxBaseLength)) || "Group";
    return `${trimmedBase}${suffix}`;
  }

  function trimFolderName(folderName) {
    return String(folderName)
      .slice(0, MAX_FOLDER_NAME_LENGTH)
      .replace(/[.\s]+$/g, "");
  }

  function isReservedWindowsName(name) {
    return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(name);
  }

  /*
   * Asset file-name helpers, shared by HTML capture and the writer.
   *
   * page-serializer.js keeps its own copy because it is injected into the tab
   * as one self-contained function. Keep both copies in sync; the e2e parity
   * test in tests/e2e/page-serializer.spec.js checks they agree.
   */

  /** Split `name.ext` at the last dot; a leading dot is part of the base name. */
  function splitFileName(fileName) {
    const text = String(fileName);
    const dotIndex = text.lastIndexOf(".");
    if (dotIndex <= 0) {
      return { baseName: text, extension: "" };
    }

    return { baseName: text.slice(0, dotIndex), extension: text.slice(dotIndex) };
  }

  /**
   * Replace characters that are invalid in file names, drop leading dots and
   * trailing dots/spaces, and suffix reserved Windows device names.
   */
  function sanitizeAssetFileName(fileName) {
    const sanitized = String(fileName)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/^\.+/g, "")
      .replace(/[.\s]+$/g, "")
      .trim();
    return isReservedWindowsName(sanitized) ? `${sanitized}_asset` : sanitized;
  }

  /** Trim to `maxLength`, keeping an extension found in the last 16 characters. */
  function trimAssetFileName(fileName, maxLength = MAX_ASSET_FILE_NAME_LENGTH) {
    const text = String(fileName);
    if (text.length <= maxLength) {
      return text;
    }

    const dotIndex = text.lastIndexOf(".");
    if (dotIndex > 0 && dotIndex > text.length - 16) {
      const extension = text.slice(dotIndex);
      return text
        .slice(0, maxLength - extension.length)
        .replace(/[.\s]+$/g, "") + extension;
    }

    return text.slice(0, maxLength).replace(/[.\s]+$/g, "");
  }

  /**
   * Return a name not yet in `usedFileNames` (compared case-insensitively) by
   * adding ` (n)` before the extension, and reserve it in the set.
   *
   * The base is trimmed to leave room for the suffix and the extension before
   * they are joined. Trimming after joining could cut the suffix off again and
   * loop forever on names near `maxLength`.
   *
   * @param {string} fileName
   * @param {Set<string>} usedFileNames lower-cased names already taken
   * @param {number=} maxLength
   */
  function uniquifyAssetFileName(fileName, usedFileNames, maxLength = MAX_ASSET_FILE_NAME_LENGTH) {
    const trimmed = trimAssetFileName(fileName || "asset", maxLength) || "asset";
    let { baseName, extension } = splitFileName(trimmed);
    if (extension.length > 16) {
      // Same rule as trimAssetFileName: a "dot" far from the end is not an extension.
      baseName = trimmed;
      extension = "";
    }

    let candidate = trimmed;
    for (let counter = 1; usedFileNames.has(candidate.toLowerCase()); counter += 1) {
      if (counter > MAX_UNIQUE_NAME_ATTEMPTS) {
        throw new Error("Could not allocate a unique asset file name");
      }

      const suffix = ` (${counter})`;
      const room = Math.max(1, maxLength - suffix.length - extension.length);
      const base = baseName.slice(0, room).replace(/[.\s]+$/g, "") || "asset";
      candidate = `${base}${suffix}${extension}`;
    }

    usedFileNames.add(candidate.toLowerCase());
    return candidate;
  }

  function isSupportedTabUrl(url) {
    if (!url) {
      return false;
    }

    try {
      const parsedUrl = new URL(url);
      return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:";
    } catch (_error) {
      return false;
    }
  }

  function makeSkippedTab(tab, reason, metadata) {
    const groupId = typeof tab.groupId === "number" ? tab.groupId : null;
    const groupName = metadata && groupId !== null
      ? metadata.title || `Group_${groupId}`
      : "";

    return {
      reason,
      tabId: typeof tab.id === "number" ? tab.id : null,
      groupId,
      groupName,
      groupFolder: groupName ? sanitizeFolderName(groupName, groupId) : "",
      tabIndex: typeof tab.index === "number" ? tab.index : null,
      title: tab.title || "(untitled)",
      url: tab.url || "(no URL)"
    };
  }

  function isHtmlSnapshotMode(mode) {
    return mode === HTML_PAGE_MODE ||
      mode === HTML_LOCAL_ASSET_PATHS_MODE ||
      mode === HTML_RELEVANT_ASSETS_MODE ||
      mode === HTML_ALL_ASSETS_MODE;
  }

  function isHtmlLocalReferenceMode(mode) {
    return mode === HTML_LOCAL_ASSET_PATHS_MODE;
  }

  function isHtmlAssetMode(mode) {
    return mode === HTML_RELEVANT_ASSETS_MODE || mode === HTML_ALL_ASSETS_MODE;
  }

  const PRIVATE_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".corp"];

  /**
   * True for hostnames that point into a local or private network: localhost,
   * single-label names (such as `intranet`), local-only suffixes, private and
   * special IPv4 ranges, and IPv6 loopback, unique-local and link-local
   * addresses (including IPv4-mapped forms).
   *
   * Known limit: a public name that *resolves* to a private address (DNS
   * rebinding) can't be detected without DNS access. Chromium's Private
   * Network Access protections cover part of that case.
   *
   * @param {string} hostname as `URL.hostname` gives it (IPv6 keeps brackets)
   */
  function isPrivateNetworkHost(hostname) {
    const host = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host) {
      return false;
    }

    if (host.includes(":")) {
      return isPrivateIpv6(host);
    }

    const ipv4 = parseIpv4(host);
    if (ipv4) {
      return isPrivateIpv4(ipv4);
    }

    if (host === "localhost" || !host.includes(".")) {
      return true;
    }

    return PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  }

  /** @param {string} host */
  function parseIpv4(host) {
    const parts = host.split(".");
    if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) {
      return null;
    }
    const octets = parts.map(Number);
    return octets.every((octet) => octet <= 255) ? octets : null;
  }

  /**
   * Private, local and special-purpose IPv4 ranges that a public page has
   * no reason to reach: this network (0/8), private (10/8, 172.16/12,
   * 192.168/16), shared CGNAT (100.64/10), loopback (127/8), link local
   * (169.254/16), IETF protocol assignments (192.0.0/24), benchmarking
   * (198.18/15), and multicast, reserved and broadcast (224/3).
   *
   * @param {number[]} octets
   */
  function isPrivateIpv4([a, b, c]) {
    return a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 100 && b >= 64 && b <= 127);
  }

  /**
   * Expand an IPv6 address (as URL.hostname gives it, without brackets) to
   * its eight 16-bit groups, or return null when it is not one.
   *
   * @param {string} host
   * @returns {number[] | null}
   */
  function parseIpv6(host) {
    let text = host;
    /** @type {number[]} */
    let tail = [];
    // A trailing dotted IPv4 part (URL normally rewrites it to hex).
    const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
    if (dotted) {
      const ipv4 = parseIpv4(dotted[2]);
      if (!ipv4) {
        return null;
      }
      text = `${dotted[1]}0:0`;
      tail = [(ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]];
    }

    const halves = text.split("::");
    if (halves.length > 2) {
      return null;
    }
    const toGroups = (/** @type {string} */ part) => (part ? part.split(":") : []);
    const head = toGroups(halves[0]);
    const rest = halves.length === 2 ? toGroups(halves[1]) : [];
    const missing = 8 - head.length - rest.length;
    if ((halves.length === 2 && missing < 1) || (halves.length === 1 && missing !== 0)) {
      return null;
    }

    const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest];
    if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) {
      return null;
    }
    const values = groups.map((group) => parseInt(group, 16));
    if (tail.length) {
      values.splice(6, 2, ...tail);
    }
    return values;
  }

  /** @param {number} high @param {number} low */
  function ipv4FromGroups(high, low) {
    return [high >> 8, high & 255, low >> 8, low & 255];
  }

  /**
   * Loopback, unspecified, unique local (fc00::/7), link local (fe80::/10),
   * the old site local (fec0::/10) and multicast (ff00::/8), plus the forms
   * that carry an IPv4 address, judged by that address: IPv4-mapped
   * (::ffff:0:0/96), IPv4-compatible (::/96), NAT64 (64:ff9b::/96) and 6to4
   * (2002::/16).
   *
   * @param {string} host IPv6 without brackets
   */
  function isPrivateIpv6(host) {
    const groups = parseIpv6(host);
    if (!groups) {
      // Not something URL would produce; refuse rather than guess.
      return true;
    }

    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    const firstFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
    if (firstFiveZero && g5 === 0) {
      // ::, ::1, and IPv4-compatible ::a.b.c.d
      return (g6 === 0 && g7 <= 1) || isPrivateIpv4(ipv4FromGroups(g6, g7));
    }
    if (firstFiveZero && g5 === 0xffff) {
      return isPrivateIpv4(ipv4FromGroups(g6, g7));
    }
    if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return isPrivateIpv4(ipv4FromGroups(g6, g7));
    }
    if (g0 === 0x2002) {
      return isPrivateIpv4(ipv4FromGroups(g1, g2));
    }

    return (g0 & 0xfe00) === 0xfc00 ||
      (g0 & 0xffc0) === 0xfe80 ||
      (g0 & 0xffc0) === 0xfec0 ||
      (g0 & 0xff00) === 0xff00;
  }

  /**
   * Decide whether HTML capture may fetch an asset the page refers to, and
   * with which credentials. The URL list comes from the page, which may be
   * hostile, so TabPack must not act as a "confused deputy" for it:
   * - cookies are sent only to the page's own origin;
   * - a page on a public host can't make TabPack fetch private-network
   *   addresses (a page that is itself on a private host can).
   *
   * @param {string} assetUrl absolute URL
   * @param {string=} pageUrl the captured page's URL; unknown counts as public
   * @returns {TabPackAssetFetchPolicy}
   */
  function getAssetFetchPolicy(assetUrl, pageUrl) {
    let asset;
    try {
      asset = new URL(assetUrl);
    } catch (_error) {
      return { allowed: false, reason: "Skipped: not a valid URL" };
    }

    let page = null;
    try {
      page = pageUrl ? new URL(pageUrl) : null;
    } catch (_error) {
      page = null;
    }

    const pageIsPrivate = Boolean(page && isPrivateNetworkHost(page.hostname));
    if (isPrivateNetworkHost(asset.hostname) && !pageIsPrivate) {
      return { allowed: false, reason: "Skipped: page on a public site referenced a private-network address" };
    }

    return {
      allowed: true,
      credentials: page && page.origin === asset.origin ? "include" : "omit"
    };
  }

  function modeRequiresHostAccess(mode) {
    return isHtmlSnapshotMode(mode);
  }

  function getOptionalHostOrigins() {
    return [...OPTIONAL_HOST_ORIGINS];
  }

  const api = Object.freeze({
    collectTabGroupIds,
    buildExportPlanFromTabs,
    applyModeAndPaths,
    selectFilesKeepingPaths,
    clonePlainData,
    buildPlannedRelativePath,
    buildRootRelativePath,
    generateCsvIndex,
    getSelectedCsvRowCount,
    formatCsvCell,
    cleanCsvPageTitle,
    summarizeTabs,
    assignUniqueFolderNames,
    sanitizeFolderName,
    sanitizePageFileBaseName,
    isReservedWindowsName,
    splitFileName,
    sanitizeAssetFileName,
    trimAssetFileName,
    uniquifyAssetFileName,
    isSupportedTabUrl,
    makeSelectionKey,
    isHtmlSnapshotMode,
    isHtmlLocalReferenceMode,
    isHtmlAssetMode,
    modeRequiresHostAccess,
    getOptionalHostOrigins,
    isPrivateNetworkHost,
    getAssetFetchPolicy
  });

  root.TabPackExportHelpers = api;

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(globalThis);
