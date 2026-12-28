const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

const root = `${__dirname}/..`;
const KEY = "extensions.zotero.findPDFs.resolvers";

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(
    readFileSync(`${root}/src/modules/${file}.ts`, "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  runInNewContext(outputText, {
    exports,
    require: (id) => imports[id],
    URL,
    ...globals,
  });
  return exports;
}
const resolver = load("CustomResolver");
const pkg = { config: { prefsPrefix: "p", addonRef: "scipdf", addonName: "S" } };

function manager(zotero, own) {
  const prefs = { [KEY]: zotero, presolvers: JSON.stringify(own) };
  const { CustomResolverManager } = load(
    "CustomResolverManager",
    {
      "../../package.json": pkg,
      "./CustomResolver": resolver,
    },
    {
      Zotero: {
        Prefs: {
          get: (key) => prefs[key],
          set: (key, value) => (prefs[key] = value),
        },
        debug() {},
        logError() {},
      },
    },
  );
  return {
    shared: CustomResolverManager.shared,
    zotero: () => JSON.parse(prefs[KEY]),
    own: () => JSON.parse(prefs.presolvers),
  };
}
const foreign = {
  name: "Library",
  method: "GET",
  url: "https://lib.example/{doi}",
  mode: "html",
  selector: "#pdf",
  attribute: "href",
  automatic: true,
};

test("detaching removes only own resolvers from Zotero and remembers them", () => {
  const own = resolver.sciHubCustomResolver("https://a.example");
  const m = manager(JSON.stringify([foreign, own]), [own]);
  m.shared.detachFromZotero();
  assert.deepEqual(m.zotero(), [foreign]);
  assert.equal(m.own().length, 1);
  m.shared.appendCustomResolversInZotero(m.shared.customResolvers);
  assert.equal(m.zotero().length, 2);
});
test("empty or malformed Zotero preference does not throw", () => {
  for (const value of ["", "{bad", "null", undefined]) {
    const m = manager(value, []);
    m.shared.appendCustomResolversInZotero([foreign]);
    assert.deepEqual(m.zotero(), [foreign]);
  }
});
test("settings pane: separators are fine, a URL without scheme is refused", async () => {
  const saved = resolver.sciHubCustomResolver("https://old.example");
  const m = manager(JSON.stringify([saved]), [saved]);
  const listeners = {};
  let errors = 0;
  const saved2 = {};
  const { registerPrefsScripts } = load(
    "preferenceScript",
    {
      "../../package.json": pkg,
      "../utils/locale": { getString: (key) => key },
      "../utils/utils": { Utils: { showPopWin: () => errors++ } },
      "../utils/prefs": {
        getPref: (key) => saved2[key],
        setPref: (key, value) => (saved2[key] = value),
      },
      "./CustomResolver": resolver,
      "./CustomResolverManager": {
        CustomResolverManager: { shared: m.shared },
      },
    },
    {
      addon: { data: {} },
    },
  );
  const element = (name) => ({
    checked: true,
    value: "",
    addEventListener: (_type, fn) => (listeners[name] = fn),
  });
  const box = element("box");
  const input = element("input");
  const use = element("use");
  const publisher = element("publisher");
  await registerPrefsScripts({
    document: {
      querySelector: (s) =>
        s.includes("auto")
          ? box
          : s.includes("useIn")
            ? use
            : s.includes("publisher")
              ? publisher
              : input,
    },
  });
  input.value = "https://a.example/; https://b.example;";
  listeners.input();
  assert.equal(errors, 0);
  assert.equal(m.own().length, 2);
  use.checked = false;
  listeners.use();
  assert.equal(m.zotero().length, 0);
  assert.equal(m.own().length, 2);
  assert.equal(box.disabled, true);
  input.value = "https://c.example/";
  listeners.input();
  assert.equal(m.zotero().length, 0);
  assert.equal(m.own().length, 1);
  use.checked = true;
  listeners.use();
  assert.equal(m.zotero().length, 1);
  publisher.checked = true;
  listeners.publisher();
  assert.equal(saved2.publisherFirst, true);
  input.value = "b.example";
  listeners.input();
  assert.equal(errors, 1);
  input.value = "";
  listeners.input();
  assert.equal(errors, 1);
  assert.deepEqual(m.zotero(), []);
});
test("every message used exists in every language", () => {
  const source = ["Common", "SciHubFetcher", "preferenceScript"]
    .map((f) => readFileSync(`${root}/src/modules/${f}.ts`, "utf8"))
    .join("");
  const used = new Set(source.match(/(?<=")(?:popwin|menuitem|prefs)-[a-z]+(?=")/g));
  used.delete("menuitem-iconic"); // a CSS class
  const page = readFileSync(`${root}/addon/content/preferences.xhtml`, "utf8");
  const paneIDs = Array.from(page.matchAll(/data-l10n-id="([^"]+)"/g), (m) => m[1]);
  assert.doesNotMatch(page, /\son[a-z]+=/);
  assert.ok(used.size > 10);
  for (const lang of readdirSync(`${root}/addon/locale`)) {
    const ftl = readFileSync(`${root}/addon/locale/${lang}/addon.ftl`, "utf8");
    for (const id of used) assert.match(ftl, new RegExp(`^${id}\\s*=`, "m"), `${lang} ${id}`);
    const pane = readFileSync(`${root}/addon/locale/${lang}/preferences.ftl`, "utf8");
    for (const id of paneIDs) assert.match(pane, new RegExp(`^${id}\\s*=`, "m"), `${lang} ${id}`);
  }
});
test("no code from outside: no runtime dependency, eval or zotero:// handler", () => {
  assert.equal(require("../package.json").dependencies, undefined);
  for (const file of readdirSync(`${root}/src`, { recursive: true })) {
    if (!file.endsWith(".ts")) continue;
    const text = readFileSync(`${root}/src/${file}`, "utf8");
    assert.doesNotMatch(
      text,
      /\beval\(|Function\(|loadSubScript|getProtocolHandler|AddonManager|from "[^."]/,
      file,
    );
  }
});
