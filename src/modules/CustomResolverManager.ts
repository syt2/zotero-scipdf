import { config } from "../../package.json";
import {
  CustomResolver,
  isCustomResolverEqual,
} from "./CustomResolver";

export class CustomResolverManager {
  private static _shared?: CustomResolverManager;
  private static zoteroCustomResolversPrefKey: Readonly<string> = 'extensions.zotero.findPDFs.resolvers';
  // The name (without a dot) under which earlier versions stored the list.
  private static customResolversPrefKey: Readonly<string> = `${config.prefsPrefix}resolvers`;
  private static useInZoteroPrefKey: Readonly<string> = `${config.prefsPrefix}.useInZotero`;
  static get shared() {
    if (!this._shared) { this._shared = new CustomResolverManager(); }
    return this._shared;
  }

  // user custom resolvers
  get customResolvers(): CustomResolver[] {
    return this.read(CustomResolverManager.customResolversPrefKey);
  }
  private set customResolvers(value: CustomResolver[]) {
    Zotero.Prefs.set(CustomResolverManager.customResolversPrefKey, JSON.stringify(value), true);
  }

  // system custom resolvers
  // Whether Zotero's own lookups may use the plugin's sites. An entry with
  // automatic: false is not enough: Zotero 10 uses it when saving items, too.
  get useInZotero(): boolean {
    return Zotero.Prefs.get(CustomResolverManager.useInZoteroPrefKey, true) !== false;
  }
  set useInZotero(value: boolean) {
    Zotero.Prefs.set(CustomResolverManager.useInZoteroPrefKey, value, true);
    if (value) this.appendCustomResolversInZotero(this.customResolvers);
    else this.detachFromZotero();
  }

  appendCustomResolversInZotero(resolvers: CustomResolver[] | Readonly<CustomResolver[]>) {
    if (this.useInZotero) this.customResolversInZotero = this.customResolversInZotero.concat(resolvers.filter(value => this.customResolversInZotero.findIndex(e => isCustomResolverEqual(e, value)) < 0))
    this.customResolvers = this.customResolvers.concat(resolvers.filter(value => this.customResolvers.findIndex(e => isCustomResolverEqual(e, value)) < 0))
  }
  removeCustomResolversInZotero(resolvers: CustomResolver[]) {
    this.customResolversInZotero = this.customResolversInZotero.filter(value => !resolvers.find(e => isCustomResolverEqual(e, value)));
    this.customResolvers = this.customResolvers.filter(value => !resolvers.find(e => isCustomResolverEqual(e, value)));
  }
  removeAllCustomResolversInZotero() {
    this.removeCustomResolversInZotero(this.customResolvers);
  }
  // Take the plugin's entries out of Zotero but remember them, for disabling and
  // uninstalling: Zotero would go on using them without the plugin.
  detachFromZotero() {
    const own = this.customResolvers;
    this.customResolversInZotero = this.customResolversInZotero.filter(value => !own.some(e => isCustomResolverEqual(e, value)));
  }
  private get customResolversInZotero(): CustomResolver[] {
    return this.read(CustomResolverManager.zoteroCustomResolversPrefKey);
  }
  private read(key: string): CustomResolver[] {
    const values = Zotero.Prefs.get(key, true);
    if (typeof values !== 'string') { return []; }
    if (!values.trim()) { return []; }
    try {
      const result = JSON.parse(values);
      return (Array.isArray(result) ? result : [result]).filter(r => r && typeof r === 'object') as CustomResolver[];
    } catch (e) {
      // Same as Zotero, which ignores a value it cannot parse.
      Zotero.debug(`[Sci-PDF] ignoring malformed ${key}: ${values}`);
      Zotero.logError(e as Error);
      return [];
    }
  }
  private set customResolversInZotero(resolvers: CustomResolver[]) {
    Zotero.Prefs.set(CustomResolverManager.zoteroCustomResolversPrefKey, JSON.stringify(resolvers), true);
  }

}
