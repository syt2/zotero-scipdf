import { LargePrefHelper } from "zotero-plugin-toolkit";
import { config } from "../../package.json";
import { CustomResolver, isCustomResolverEqual } from "./CustomResolver";

const globalKey = "extensions.zotero.findPDFs.resolvers";
const ownedKey = `${config.prefsPrefix}.registeredResolvers`;

function isResolver(entry: unknown): entry is CustomResolver {
  return (
    !!entry &&
    typeof entry === "object" &&
    "url" in entry &&
    typeof entry.url === "string" &&
    entry.url.includes("{doi}")
  );
}

// A broken preference must not abort startup or get overwritten as an empty list.
function readList(key: string): CustomResolver[] | undefined {
  const raw = Zotero.Prefs.get(key, true);
  if (raw === undefined || raw === "") return [];
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      const parsed = JSON.parse(raw);
      const values = Array.isArray(parsed) ? parsed : [parsed];
      if (values.every(isResolver)) return values;
    } catch {
      // Do not log resolver URLs, which can contain private keys.
    }
  }
  Zotero.debug(`[Sci-PDF] Leaving invalid preference ${key} unchanged`);
  return undefined;
}

export class CustomResolverManager {
  private static _shared?: CustomResolverManager;
  static get shared() {
    return (this._shared ??= new CustomResolverManager());
  }

  private prefs = new LargePrefHelper(
    "userCustomResolvers",
    config.prefsPrefix,
    "parser",
  );

  get customResolvers(): CustomResolver[] {
    const saved = this.prefs.getValue("resolvers");
    return Array.isArray(saved) ? saved.filter(isResolver) : [];
  }

  setResolvers(resolvers: readonly CustomResolver[]) {
    const unique = resolvers.filter(
      (r, i) =>
        resolvers.findIndex((other) => isCustomResolverEqual(other, r)) === i,
    );
    const previous = this.customResolvers;
    this.prefs.setValue("resolvers", unique);
    this.sync(unique, previous);
  }

  restore() {
    const saved = this.customResolvers;
    this.sync(saved, saved);
  }

  detachFromZotero() {
    this.sync([], this.customResolvers);
  }

  private sync(desired: CustomResolver[], previous: CustomResolver[]) {
    const current = readList(globalKey);
    if (!current) return;
    // Older versions kept only the saved list. Migrate exact matches once.
    const owned =
      Zotero.Prefs.get(ownedKey, true) === undefined
        ? previous
        : readList(ownedKey);
    if (!owned) return;
    const next = [...current];
    const registered: CustomResolver[] = [];
    for (const resolver of owned) {
      const index = next.findIndex(
        (r) => JSON.stringify(r) === JSON.stringify(resolver),
      );
      if (index < 0) continue;
      if (desired.some((r) => isCustomResolverEqual(r, resolver))) {
        registered.push(resolver);
      } else {
        next.splice(index, 1);
      }
    }
    for (const resolver of desired) {
      // Identical entries already present on first install belong to the user.
      if (!next.some((r) => isCustomResolverEqual(r, resolver))) {
        next.push(resolver);
        registered.push(resolver);
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      Zotero.Prefs.set(globalKey, JSON.stringify(next), true);
    }
    Zotero.Prefs.set(ownedKey, JSON.stringify(registered), true);
  }
}
