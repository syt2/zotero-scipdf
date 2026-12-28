import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { SciHubFetcher } from "./SciHubFetcher";

export class Common {
  private static readonly itemMenuID = "scipdf-itemmenu-scihub-fetch";
  private static readonly legacyMenuID = "zotero-itemmenu-scihub-fetch";

  private static readonly legacyCleanups = new Map<Window, () => void>();

  static async registerPrefs() {
    const prefOptions = {
      pluginID: config.addonID,
      src: rootURI + "content/preferences.xhtml",
      scripts: [rootURI + "content/preferences.js"],
      label: getString("prefs-title"),
      image: `chrome://${config.addonRef}/content/icons/sci-hub-logo.svg`,
      defaultXUL: true,
    };
    await Zotero.PreferencePanes.register(prefOptions);
  }

  static registerRightClickMenuItem(win: _ZoteroTypes.MainWindow) {
    const menuIcon = `chrome://${config.addonRef}/content/icons/sci-hub-logo.svg`;
    if (Zotero.MenuManager) {
      // registerMenu() returns a namespaced ID, so compare by count.
      if (addon.data.registeredMenuIDs.length) {
        return;
      }
      const registeredMenuID = Zotero.MenuManager.registerMenu({
        menuID: this.itemMenuID,
        pluginID: config.addonID,
        target: "main/library/item",
        menus: [
          {
            menuType: "menuitem",
            icon: menuIcon,
            onShowing: (_event, context) => {
              context.menuElem.setAttribute(
                "label",
                getString("menuitem-fetch"),
              );
              context.setIcon(menuIcon);
              const items =
                context.items ??
                Zotero.getActiveZoteroPane().getSelectedItems();
              context.setVisible(items.some((item) => item.isRegularItem()));
            },
            onCommand: (_event, context) => {
              const items =
                context.items ??
                Zotero.getActiveZoteroPane().getSelectedItems();
              SciHubFetcher.updateItems(items).catch((e) => Zotero.logError(e));
            },
          },
        ],
      });
      if (registeredMenuID) {
        addon.data.registeredMenuIDs.push(registeredMenuID);
      }
      return;
    }

    // Zotero 7 has no MenuManager.
    const doc = win.document;
    const menu = doc.getElementById("zotero-itemmenu");
    if (!menu || doc.getElementById(this.legacyMenuID)) return;
    const menuitem = doc.createXULElement("menuitem") as XUL.MenuItem;
    menuitem.id = this.legacyMenuID;
    menuitem.setAttribute("class", "menuitem-iconic");
    menuitem.setAttribute("label", getString("menuitem-fetch"));
    menuitem.setAttribute("image", menuIcon);
    menuitem.addEventListener("command", () => {
      SciHubFetcher.updateItems(win.ZoteroPane.getSelectedItems()).catch((e) =>
        Zotero.logError(e),
      );
    });
    menu.appendChild(menuitem);
    const onShowing = (event: Event) => {
      if (event.target !== menu) return;
      menuitem.hidden = !win.ZoteroPane.getSelectedItems().some((item) =>
        item.isRegularItem(),
      );
    };
    menu.addEventListener("popupshowing", onShowing);
    this.legacyCleanups.set(win, () => {
      menu.removeEventListener("popupshowing", onShowing);
      menuitem.remove();
    });
  }

  static removeMenuItem(win: Window) {
    this.legacyCleanups.get(win)?.();
    this.legacyCleanups.delete(win);
  }

  static unregisterMenus() {
    for (const menuID of addon.data.registeredMenuIDs) {
      Zotero.MenuManager?.unregisterMenu(menuID);
    }
    addon.data.registeredMenuIDs = [];
    for (const win of Zotero.getMainWindows()) this.removeMenuItem(win);
  }
}
