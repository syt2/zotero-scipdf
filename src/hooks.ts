import { initLocale } from "./utils/locale";
import { registerPrefsScripts } from "./modules/preferenceScript";
import { createZToolkit } from "./utils/ztoolkit";
import { getPref, setPref } from "./utils/prefs";
import { sciHubCustomResolver, presetSciHubCustomResolvers } from "./modules/CustomResolver";
import { CustomResolverManager } from "./modules/CustomResolverManager";
import { Common } from "./modules/Common";
import { SciHubFetcher } from "./modules/SciHubFetcher";

async function onStartup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  initLocale();

  if (!getPref("firstInstall")) {
    const url = Zotero.Prefs.get("zoteroscihub.scihub_url");
    let autoDownload = false;
    if (Zotero.Prefs.get("zoteroscihub.automatic_pdf_download")) {
      autoDownload = true;
    }
    if (url && typeof url === 'string') {
      const resolver = sciHubCustomResolver(url, autoDownload);
      CustomResolverManager.shared.setResolvers([resolver]);
    } else {
      CustomResolverManager.shared.setResolvers(presetSciHubCustomResolvers(true));
    }
    setPref("firstInstall", true);
  } else {
    // Restore saved choices without re-adding defaults or enabling downloads.
    CustomResolverManager.shared.restore();
  }

  await Common.registerPrefs();

  await Promise.all(
    Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
  );

  // Mark initialized as true to confirm plugin loading status
  // outside of the plugin (e.g. scaffold testing process)
  addon.data.initialized = true;
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  // Create ztoolkit for every window
  addon.data.ztoolkit = createZToolkit();

  Common.registerRightClickMenuItem();
}

async function onMainWindowUnload(win: Window): Promise<void> {
  ztoolkit.unregisterAll();
  addon.data.dialog?.window?.close();
}

function onShutdown(detach = false): void {
  SciHubFetcher.cancelAll();
  if (detach) CustomResolverManager.shared.detachFromZotero();
  Common.unregisterMenus();
  ztoolkit.unregisterAll();
  addon.data.dialog?.window?.close();
  // Remove addon object
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[addon.data.config.addonInstance];
}


/**
 * This function is just an example of dispatcher for Preference UI events.
 * Any operations should be placed in a function to keep this funcion clear.
 * @param type event type
 * @param data event data
 */
async function onPrefsEvent(type: string, data: { [key: string]: any }) {
  switch (type) {
    case "load":
      registerPrefsScripts(data.window);
      break;
    default:
      return;
  }
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
};
