import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { getPref, setPref } from "../utils/prefs";
import { Utils } from "../utils/utils";
import { isValidResolverURL, sciHubCustomResolver } from "./CustomResolver";
import { CustomResolverManager } from "./CustomResolverManager";

export async function registerPrefsScripts(_window: Window) {
  // This function is called when the prefs window is opened
  // See addon/content/preferences.xhtml onpaneload
  if (!addon.data.prefs) {
    addon.data.prefs = {
      window: _window,
    };
  } else {
    addon.data.prefs.window = _window;
  }
  const autoDownloadCheckbox = _window.document.querySelector(`#zotero-prefpane-${config.addonRef}-autoDownload`) as XUL.Checkbox;
  const urlInput = _window.document.querySelector(`#zotero-prefpane-${config.addonRef}-scihubUrl`) as HTMLTextAreaElement;
  const useInZoteroCheckbox = _window.document.querySelector(`#zotero-prefpane-${config.addonRef}-useInZotero`) as XUL.Checkbox;
  const publisherFirstCheckbox = _window.document.querySelector(`#zotero-prefpane-${config.addonRef}-publisherFirst`) as XUL.Checkbox;

  const resolver = CustomResolverManager.shared.customResolvers;
  autoDownloadCheckbox.checked = resolver.length > 0 && resolver[0].automatic !== false;
  urlInput.value = resolver.map((e) => e.url).join('\n');
  useInZoteroCheckbox.checked = CustomResolverManager.shared.useInZotero;
  autoDownloadCheckbox.disabled = !useInZoteroCheckbox.checked;
  publisherFirstCheckbox.checked = !!getPref("publisherFirst");

  const updateResolver = () => {
    const urls = urlInput.value.split(/[;,，；、\s]+/).filter(Boolean);
    CustomResolverManager.shared.removeAllCustomResolversInZotero();
    const setedURLs: string[] = [];
    for (const url of new Set(urls)) {
      const resolver = sciHubCustomResolver(url, autoDownloadCheckbox.checked);
      if (isValidResolverURL(resolver.url)) {
        CustomResolverManager.shared.appendCustomResolversInZotero([resolver]);
        setedURLs.push(resolver.url);
      } else {
        Utils.showPopWin(
          config.addonName,
          getString("popwin-invalidurl", { args: { url } }),
          "fail",
        );
      }
    }
    urlInput.value = setedURLs.join('\n');
  }
  useInZoteroCheckbox.addEventListener("command", () => {
    CustomResolverManager.shared.useInZotero = useInZoteroCheckbox.checked;
    autoDownloadCheckbox.disabled = !useInZoteroCheckbox.checked;
  });
  publisherFirstCheckbox.addEventListener("command", () => {
    setPref("publisherFirst", publisherFirstCheckbox.checked);
  });
  autoDownloadCheckbox.addEventListener("command", () => {
    updateResolver();
  });

  urlInput.addEventListener("change", () => {
    updateResolver();
  });
}
