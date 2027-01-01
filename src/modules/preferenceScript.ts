import { config } from "../../package.json";
import { sciHubCustomResolver } from "./CustomResolver";
import { CustomResolverManager } from "./CustomResolverManager";

export async function registerPrefsScripts(_window: Window) {
  // This function is called when the prefs window is opened
  // See addon/content/preferences.xhtml onload
  if (!addon.data.prefs) {
    addon.data.prefs = {
      window: _window,
    };
  } else {
    addon.data.prefs.window = _window;
  }
  const autoDownloadCheckbox = _window.document.querySelector(
    `#zotero-prefpane-${config.addonRef}-autoDownload`,
  ) as XUL.Checkbox;
  const urlInput = _window.document.querySelector(
    `#zotero-prefpane-${config.addonRef}-scihubUrl`,
  ) as HTMLInputElement;

  const resolver = CustomResolverManager.shared.customResolvers;
  autoDownloadCheckbox.checked =
    resolver.length > 0 && resolver[0].automatic !== false;
  urlInput.value = resolver.map((e) => e.url).join(";");

  const updateResolver = () => {
    const urls = urlInput.value.split(/[;,，；、\s]+/).filter(Boolean);
    const manager = CustomResolverManager.shared;
    manager.setResolvers(
      urls.map((url) =>
        sciHubCustomResolver(url, autoDownloadCheckbox.checked),
      ),
    );
    urlInput.value = manager.customResolvers.map((r) => r.url).join(";");
  };
  autoDownloadCheckbox.addEventListener("command", () => {
    updateResolver();
  });

  urlInput.addEventListener("change", () => {
    updateResolver();
  });
}
