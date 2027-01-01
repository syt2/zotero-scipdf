const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { dirname } = require("node:path");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

function loadModule(file, imports, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  runInNewContext(outputText, {
    exports,
    require(id) {
      assert.ok(Object.hasOwn(imports, id), `Unexpected import: ${id}`);
      return imports[id];
    },
    ...globals,
  });
  return exports;
}

const root = dirname(require.resolve("../package.json"));
const resolvers = loadModule(`${root}/src/modules/CustomResolver.ts`, {});

async function start({ installed = true, saved = [], legacy = {} } = {}) {
  const appended = [];
  const prefs = { firstInstall: installed };
  const addon = { data: {} };
  const hooks = loadModule(
    `${root}/src/hooks.ts`,
    {
      "./utils/locale": { initLocale() {} },
      "./modules/preferenceScript": {},
      "./modules/SciHubFetcher": {},
      "./utils/ztoolkit": {},
      "./utils/prefs": {
        getPref: (key) => prefs[key],
        setPref: (key, value) => (prefs[key] = value),
      },
      "./modules/CustomResolver": resolvers,
      "./modules/CustomResolverManager": {
        CustomResolverManager: {
          shared: {
            customResolvers: saved,
            setResolvers: (values) => appended.push(...values),
            restore: () => appended.push(...saved),
          },
        },
      },
      "./modules/Common": { Common: { async registerPrefs() {} } },
    },
    {
      addon,
      Zotero: {
        Prefs: { get: (key) => legacy[key] },
        getMainWindows: () => [],
      },
    },
  ).default;
  await hooks.onStartup();
  assert.equal(addon.data.initialized, true);
  return JSON.parse(JSON.stringify(appended));
}

test("restart restores only saved URLs and keeps automatic download disabled", async () => {
  const saved = [resolvers.sciHubCustomResolver("https://example.org", false)];
  assert.deepEqual(await start({ saved }), JSON.parse(JSON.stringify(saved)));
});

test("restart preserves an intentionally empty resolver list", async () => {
  assert.deepEqual(await start({ saved: [] }), []);
});

test("first installation still initializes the preset resolvers", async () => {
  assert.deepEqual(
    await start({ installed: false }),
    JSON.parse(JSON.stringify(resolvers.presetSciHubCustomResolvers(true))),
  );
});

test("first installation still migrates the legacy URL and disabled setting", async () => {
  assert.deepEqual(
    await start({
      installed: false,
      legacy: { "zoteroscihub.scihub_url": "https://example.net" },
    }),
    [
      JSON.parse(
        JSON.stringify(
          resolvers.sciHubCustomResolver("https://example.net", false),
        ),
      ),
    ],
  );
});

const globalKey = "extensions.zotero.findPDFs.resolvers";
const ownedKey = "extensions.zotero.scipdf.registeredResolvers";
const own = JSON.parse(
  JSON.stringify(
    resolvers.sciHubCustomResolver("https://mirror.example", false),
  ),
);
const foreign = {
  ...own,
  name: "Other plugin",
  url: "https://external.example/{doi}",
};

function resolverSetup(raw, saved) {
  const prefs = new Map([[globalKey, raw]]);
  class LargePrefHelper {
    getValue() {
      return saved;
    }
    setValue(key, value) {
      saved = value;
    }
  }
  const { CustomResolverManager } = loadModule(
    `${root}/src/modules/CustomResolverManager.ts`,
    {
      "zotero-plugin-toolkit": { LargePrefHelper },
      "../../package.json": require("../package.json"),
      "./CustomResolver": resolvers,
    },
    { Zotero: { Prefs: prefs, debug() {} } },
  );
  return {
    m: CustomResolverManager.shared,
    prefs,
    current: () => JSON.parse(prefs.get(globalKey)),
  };
}

test("disable removes only plugin entries and re-enable restores the saved list once", () => {
  const { m, current } = resolverSetup(JSON.stringify(foreign));
  m.setResolvers([own, own]);
  m.restore();
  assert.deepEqual(current(), [foreign, own]);
  m.detachFromZotero();
  assert.deepEqual(current(), [foreign]);
  m.restore();
  assert.deepEqual(current(), [foreign, own]);
  m.setResolvers([]);
  m.restore();
  assert.deepEqual(current(), [foreign]);
});

test("a pre-existing identical entry is not claimed on first installation", () => {
  const { m, current } = resolverSetup(JSON.stringify([own, foreign]));
  m.setResolvers([own]);
  m.restore();
  m.detachFromZotero();
  assert.deepEqual(current(), [own, foreign]);
});

test("legacy migration and preference edits preserve third-party settings and order", () => {
  const { m, current } = resolverSetup(JSON.stringify([own, foreign]), [own]);
  m.restore();
  assert.deepEqual(current(), [own, foreign]);
  const changed = { ...own, automatic: true };
  m.setResolvers([changed]);
  assert.deepEqual(current(), [foreign, changed]);
  m.detachFromZotero();
  assert.deepEqual(current(), [foreign]);
});

test("never delete a resolver another tool has edited", () => {
  const { m, prefs, current } = resolverSetup("");
  m.setResolvers([own]);
  const edited = { ...own, extensionOption: "keep" };
  prefs.set(globalKey, JSON.stringify([edited]));
  m.detachFromZotero();
  assert.deepEqual(current(), [edited]);
});

test("malformed resolver preferences survive startup, edits and disable unchanged", () => {
  for (const raw of ["{", "42", "null", "[null]", "[{}]"]) {
    const { m, prefs } = resolverSetup(raw, [own]);
    m.restore();
    m.setResolvers([own]);
    m.detachFromZotero();
    assert.equal(prefs.get(globalKey), raw);
  }
  const { m, prefs } = resolverSetup(JSON.stringify([foreign]), [own]);
  prefs.set(ownedKey, "{");
  m.restore();
  m.detachFromZotero();
  assert.equal(prefs.get(globalKey), JSON.stringify([foreign]));
  assert.equal(prefs.get(ownedKey), "{");
});

test("empty preferences can be initialized, invalid saved entries do not cause startup failure", () => {
  for (const value of [undefined, "", "  "]) {
    const { m, current } = resolverSetup(value, [null, own, {}]);
    m.restore();
    assert.deepEqual(current(), [own]);
  }
});
