// Zotero runs this before it inserts the page, then sends "load" to the page's
// top elements. An inline onload attribute would be blocked by newer Firefox.
document.addEventListener(
  "load",
  (event) => {
    if (event.target.id === "zotero-prefpane-__addonRef__") {
      Zotero.__addonInstance__.hooks.onPrefsEvent("load", { window });
    }
  },
  true,
);
