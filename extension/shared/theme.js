// @ts-check
"use strict";

/**
 * Light / Dark / System theme for TabPack pages.
 *
 * Loaded as a plain script in <head>, before the stylesheets, so the theme is
 * set before the first paint. The choice lives in `localStorage`, not
 * `chrome.storage`: it must be read synchronously to avoid a flash of the
 * wrong theme, and the popup and export page share the extension's origin, so
 * they read the same value. It is a local, visual setting that does not need
 * to sync across devices.
 *
 * Sets on <html>:
 * - `data-theme-choice`: "light", "dark" or "system", the user's choice.
 * - `data-theme`: "light" or "dark", the theme in use. CSS reads only this.
 *
 * @param {typeof globalThis} root
 */
(function setUpTheme(root) {
  const STORAGE_KEY = "tabpack.theme";
  const CHOICES = ["light", "dark", "system"];
  const darkQuery = typeof root.matchMedia === "function"
    ? root.matchMedia("(prefers-color-scheme: dark)")
    : null;

  /** @returns {string} */
  function getChoice() {
    try {
      const value = root.localStorage.getItem(STORAGE_KEY);
      return CHOICES.includes(value) ? value : "system";
    } catch (_error) {
      // Storage can be unavailable; the system setting is a safe default.
      return "system";
    }
  }

  /** @param {string} choice */
  function resolve(choice) {
    if (choice === "light" || choice === "dark") {
      return choice;
    }

    return darkQuery && darkQuery.matches ? "dark" : "light";
  }

  /** @param {string} choice */
  function apply(choice) {
    const html = document.documentElement;
    html.dataset.theme = resolve(choice);
    html.dataset.themeChoice = choice;

    for (const button of document.querySelectorAll("[data-theme-value]")) {
      button.setAttribute("aria-pressed", String(button.getAttribute("data-theme-value") === choice));
    }
  }

  /** @param {string} choice */
  function setChoice(choice) {
    if (!CHOICES.includes(choice)) {
      return;
    }

    try {
      root.localStorage.setItem(STORAGE_KEY, choice);
    } catch (_error) {
      // Not saved, but still applied to this page.
    }
    apply(choice);
  }

  apply(getChoice());

  if (darkQuery) {
    darkQuery.addEventListener("change", () => {
      if (getChoice() === "system") {
        apply("system");
      }
    });
  }

  // Another open TabPack page changed the theme.
  root.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) {
      apply(getChoice());
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    for (const button of document.querySelectorAll("[data-theme-value]")) {
      button.addEventListener("click", () => {
        setChoice(button.getAttribute("data-theme-value"));
      });
    }
    apply(getChoice());
  });

  root.TabPackTheme = Object.freeze({
    getChoice,
    setChoice
  });
})(globalThis);
