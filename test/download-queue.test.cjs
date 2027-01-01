const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { URL } = require("node:url");
const ts = require("typescript");
function load(path, imports = {}, globals = {}) {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { exports, require: (id) => imports[id], URL, ...globals },
  );
  return exports;
}
const identifiers = load("../src/utils/identifierPatterns.ts");
const { Utils, AttachmentSaveError } = load("../src/utils/utils.ts", {
  "./identifierPatterns": identifiers,
});
let nextID = 1;
const item = (doi = "10.1038/s41567-025-02822-y") => ({
  id: nextID++,
  libraryID: 1,
  isRegularItem: () => true,
  getDisplayTitle: () => "Test article",
  getField: (field) => (field === "DOI" ? doi : "10.1016/j.scib.2023.01.001"),
  getBestAttachments: async () => [],
});
test("issue 85: full DOI, URL and DOI label never produce truncated candidates", () => {
  const doi = "10.1038/s41567-025-02822-y";
  for (const text of [
    doi,
    `http://dx.doi.org/${doi}`,
    `https://doi.org/${doi}`,
    `DOI: ${doi}`,
  ]) {
    assert.deepEqual(Array.from(identifiers.matchDOIs(text)), [doi]);
  }
});
test("explicit DOI wins over other identifiers and case variants deduplicate", async () => {
  assert.deepEqual(Array.from(Utils.extractDOIs(item())), [
    "10.1038/s41567-025-02822-y",
  ]);
  assert.equal(
    identifiers.matchDOIs("10.48550/ARXIV.2205.11462 10.48550/arxiv.2205.11462")
      .length,
    1,
  );
});
test("missing DOI still falls back to URL and preserves complete letter suffixes", async () => {
  const doi = "10.1038/s41567-025-02822-y";
  const entry = item("");
  entry.getField = (field) => (field === "url" ? `https://doi.org/${doi}` : "");
  assert.deepEqual(Array.from(Utils.extractDOIs(entry)), [doi]);
});
function harness(request, opts = {}) {
  const windows = [],
    calls = [],
    imports = [];
  const ui = {
    ...Utils,
    extractDOIs: Utils.extractDOIs,
    attachRemotePDF:
      opts.attachRemotePDF ?? (async (url) => imports.push(url.href)),
    showPopWin: (title, text, type, closeTime) => {
      const w = {
        title,
        closeTime,
        closed: false,
        updates: [],
        descriptions: [],
        addDescription(description) {
          this.descriptions.push(description);
        },
        changeLine(line) {
          this.updates.push(line);
        },
      };
      w.win = {
        close() {
          w.closed = true;
        },
      };
      windows.push(w);
      return w;
    },
  };
  const { SciHubFetcher } = load(
    "../src/modules/SciHubFetcher.ts",
    {
      "../utils/locale": {
        getString: (key, options) =>
          options ? JSON.stringify(options.args) : key,
      },
      "../utils/utils": { Utils: ui, AttachmentSaveError },
      "./CustomResolverManager": {
        CustomResolverManager: {
          shared: {
            customResolvers: opts.mirrors ?? [
              { url: "https://a.example/{doi}" },
              { url: "https://b.example/{doi}" },
            ],
          },
        },
      },
    },
    {
      Zotero: {
        debug() {},
        Libraries: {
          get: (id) => ({ editable: true, filesEditable: id === 1 }),
        },
        HTTP: {
          request: async (method, url, options) => {
            calls.push({ url, options });
            return request({ url, options, windows, calls });
          },
        },
      },
      ztoolkit: { log() {} },
    },
  );
  return {
    run: (items) => SciHubFetcher.updateItems(items),
    windows,
    calls,
    imports,
  };
}
const page = (status, found = false) => ({
  status,
  statusText: String(status),
  responseXML: {
    querySelector: (selector) =>
      selector === "#pdf"
        ? found
          ? { getAttribute: () => "https://pdf.example/test.pdf" }
          : null
        : { innerHTML: "Please try to search again using DOI" },
  },
});
test("502 advances to the next mirror with bounded requests and persistent progress", async () => {
  const h = harness(({ calls, options }) => {
    assert.equal(options.timeout, 15000);
    assert.equal(options.errorDelayMax, 0);
    assert.equal(options.successCodes, false);
    return calls.length === 1 ? page(502) : page(200, true);
  });
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every((c) => c.url.endsWith("02822-y")));
  assert.equal(h.windows[0].closeTime, 0);
  assert.equal(h.windows[0].updates.length, 2);
  assert.equal(h.windows[0].closed, true);
  assert.equal(h.windows.at(-1).title, "popwin-fetchsuccess");
  assert.equal(h.imports.length, 1);
});
test("click cancellation aborts the request and stops remaining mirrors and items", async () => {
  let aborted = false;
  const h = harness(
    ({ options, windows }) =>
      new Promise((resolve, reject) => {
        options.cancellerReceiver(() => {
          aborted = true;
          reject(new Error("cancelled"));
        });
        windows[0].win.close();
      }),
  );
  await h.run([item(), item()]);
  assert.equal(aborted, true);
  assert.equal(h.calls.length, 1);
  assert.equal(h.imports.length, 0);
  assert.equal(h.windows.at(-1).title, "popwin-cancelled");
});
test("throttled hosts are not revisited for later items", async () => {
  const h = harness(() => page(429));
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
});
test("timeout does not block remaining mirrors and is not reported as PDF absent", async () => {
  const h = harness(({ calls }) => {
    if (calls.length === 1) throw new Error("timeout");
    return page(200);
  });
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
});
test("normal progress cleanup does not cancel the next item", async () => {
  const h = harness(() => page(200, true));
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.imports.length, 2);
  assert.equal(
    h.windows.filter((w) => w.title === "popwin-fetchsuccess").length,
    2,
  );
});
test("cancellation after response completion prevents attachment import", async () => {
  const h = harness(({ windows }) => {
    windows[0].win.close();
    return page(200, true);
  });
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.imports.length, 0);
  assert.equal(h.windows.at(-1).title, "popwin-cancelled");
});
test("all mirrors explicitly missing the PDF produce the not-found result", async () => {
  const h = harness(() => page(200));
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.windows.at(-1).title, "popwin-pdfnotavaliable");
});

// Anti-bot interstitials, copied from live responses (Oct 2026):
// sci-hub.ru answers HTTP 200 with an Altcha robot check, sci-hub.st and
// sci-hub.box answer HTTP 403 with a DDoS-Guard challenge.
const captchaPage = () => ({
  status: 200,
  statusText: "OK",
  responseXML: {
    documentElement: {
      innerHTML:
        '<head><title translate="ru:title">Sci-Hub: проверка на робота</title>' +
        '<script async defer src="/scripts/altcha.min.js" type="module"></script></head>' +
        '<body><div class="question"><altcha-widget challengeurl="/captcha/challenge/82908121"></altcha-widget></div></body>',
    },
    querySelector: () => null,
  },
});
const ddosGuardPage = () => ({
  status: 403,
  statusText: "Forbidden",
  responseXML: {
    documentElement: {
      innerHTML:
        "<html><head><title>DDoS-Guard</title>" +
        '<script src="/.well-known/ddos-guard/js-challenge/index.js"></script></head>' +
        '<body data-ddg-origin="true"><h1 id="ddg-l10n-title">Checking your browser</h1></body></html>',
    },
    querySelector: () => null,
  },
});
test("a 200 robot-check page is reported as blocked, not as a generic failure", async () => {
  const h = harness(() => captchaPage());
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.imports.length, 0);
  const last = h.windows.at(-1);
  assert.equal(last.title, "popwin-mirrorblocked");
  // Stays on screen: passing the check needs a manual action.
  assert.equal(last.closeTime, 0);
  // Carries the mirror URL so it can be opened in a browser.
  assert.equal(last.descriptions.length, 1);
  assert.ok(last.descriptions[0].startsWith("https://"));
});
test("a blocked host is not revisited for the remaining items", async () => {
  const h = harness(() => captchaPage());
  await h.run([item(), item()]);
  // Both mirrors are probed once for the first item, then skipped entirely.
  assert.equal(h.calls.length, 2);
});
test("a DDoS-Guard 403 is treated as blocking rather than a plain HTTP error", async () => {
  const h = harness(() => ddosGuardPage());
  await h.run([item()]);
  assert.equal(h.windows.at(-1).title, "popwin-mirrorblocked");
});
// sci-hub.ee serves a Cloudflare Turnstile gate with HTTP 200 when the article
// has to be fetched on demand ("Verification - Sci-Hub").
const turnstilePage = () => ({
  status: 200,
  statusText: "OK",
  responseXML: {
    documentElement: {
      innerHTML:
        "<html><head><title>Verification - Sci-Hub</title></head><body>" +
        "<p>Please complete the check to continue.</p>" +
        '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' +
        '<script>fetch("/api/verify-turnstile", { method: "POST" })</script>' +
        "</body></html>",
    },
    querySelector: () => null,
  },
});
test("a Turnstile verification page is reported as blocked", async () => {
  const h = harness(() => turnstilePage());
  await h.run([item()]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.imports.length, 0);
  assert.equal(h.windows.at(-1).title, "popwin-mirrorblocked");
});
test("mixing blocking and missing PDFs is not reported as blocked", async () => {
  const h = harness(({ calls }) =>
    calls.length === 1 ? captchaPage() : page(200),
  );
  await h.run([item()]);
  // One mirror blocked and one reporting "not found" is ambiguous, so neither
  // the blocked nor the not-found wording is accurate.
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
});

test("a failing PDF download reports the underlying error, not a generic message", async () => {
  const h = harness(() => page(200, true), {
    attachRemotePDF: async () => {
      throw Object.assign(
        new Error(
          "HTTP GET https://pdf.example/test.pdf failed with status code 403",
        ),
        { status: 403 },
      );
    },
  });
  await h.run([item()]);
  const last = h.windows.at(-1);
  assert.equal(last.title, "popwin-fetchfailed");
  assert.match(last.descriptions.join(" "), /403/);
});
test("issue 86: the .pdf extension is not duplicated in the attachment name", () => {
  assert.equal(Utils.pdfFileBaseName(new URL("https://x/paper.pdf")), "paper");
  assert.equal(
    Utils.pdfFileBaseName(new URL("https://x/a/b/2024.PDF")),
    "2024",
  );
  // Only a trailing .pdf is stripped; dots inside the name are kept.
  assert.equal(Utils.pdfFileBaseName(new URL("https://x/v1.2.pdf")), "v1.2");
  assert.equal(
    Utils.pdfFileBaseName(new URL("https://x/download")),
    "download",
  );
  // Empty URL paths fall back to a safe default name.
  assert.equal(Utils.pdfFileBaseName(new URL("https://x/")), null);
});

test("DOIs followed by sentence punctuation are still extracted in full", () => {
  const doi = "10.1038/s41567-025-02822-y";
  for (const text of [
    `see ${doi}.`,
    `${doi}, and more`,
    `(${doi})`,
    `${doi};`,
    `"${doi}"`,
    `see ${doi} for details`,
    `[${doi}]`,
  ]) {
    assert.deepEqual(Array.from(identifiers.matchDOIs(text)), [doi], text);
  }
});

test("balanced parentheses inside a DOI suffix are preserved", () => {
  const doi = "10.1016/S0022-2836(02)00001-2";
  assert.deepEqual(Array.from(identifiers.matchDOIs(`ref ${doi}.`)), [doi]);
  assert.deepEqual(Array.from(identifiers.matchDOIs(`see (${doi})`)), [doi]);
});

test("SICI and percent-encoded DOIs retain their complete suffix", async () => {
  const doi = "10.1002/(SICI)1099-0844(199912)15:4<251::AID-CEM534>3.0.CO;2-X";
  for (const text of [
    doi,
    `https://doi.org/${encodeURIComponent(doi)}?ref=1`,
  ]) {
    assert.deepEqual(Array.from(identifiers.matchDOIs(text)), [doi]);
  }
  const h = harness(() => page(200, true));
  await h.run([item(doi)]);
  assert.equal(decodeURIComponent(new URL(h.calls[0].url).pathname), "/" + doi);
});

test("only the item's own DOI, labeled Extra or item URL is used", async () => {
  const entry = item("");
  const fields = {
    title: "Related to 10.1234/other",
    extra: "see 10.1234/ref",
  };
  entry.getField = (key) => fields[key] || "";
  entry.getBestAttachments = async () => [item("10.1234/attached")];
  assert.deepEqual(Array.from(Utils.extractDOIs(entry)), []);
  fields.url = "https://publisher.example/10.1234/target/full?source=article";
  assert.deepEqual(Array.from(Utils.extractDOIs(entry)), ["10.1234/target"]);
  fields.extra += "\nDOI: 10.1234/labeled";
  assert.deepEqual(Array.from(Utils.extractDOIs(entry)), ["10.1234/labeled"]);
});

test("plain 403 does not trigger verification or suppress a later article", async () => {
  const h = harness(() => page(403));
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 4);
  assert.equal(h.windows.at(-1).title, "popwin-fetchfailed");
  assert.deepEqual(h.windows.at(-1).descriptions, ["HTTP 403"]);
});

test("all mirrors blocked reports once for the whole batch, then retries in a new batch", async () => {
  const h = harness(captchaPage);
  await h.run([item(), item(), item()]);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(
    h.windows.filter((w) => w.title !== "popwin-fetching").map((w) => w.title),
    ["popwin-mirrorblocked"],
  );
  await h.run([item()]);
  assert.equal(h.calls.length, 4);
});

test("skip an unavailable mirror while other mirrors continue working", async () => {
  const h = harness(({ url }) =>
    url.startsWith("https://a.") ? captchaPage() : page(200, true),
  );
  await h.run([item(), item()]);
  assert.equal(h.calls.length, 3);
  assert.equal(h.imports.length, 2);
});

test("no implicit fallback when all configured sites are removed", async () => {
  const h = harness(() => page(200, true), { mirrors: [] });
  await h.run([item()]);
  assert.equal(h.calls.length, 0);
  assert.equal(h.windows.at(-1).title, "popwin-nosites");
});

test("read-only libraries and items with PDF or EPUB attachments make no requests", async () => {
  const h = harness(() => page(200, true));
  const pdf = item(),
    epub = item(),
    readOnly = item();
  readOnly.libraryID = 2;
  pdf.getBestAttachments = async () => [{ isPDFAttachment: () => true }];
  epub.getBestAttachments = async () => [
    { isPDFAttachment: () => false, isEPUBAttachment: () => true },
  ];
  await h.run([pdf, epub, readOnly]);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(
    h.windows.map((w) => w.title),
    ["popwin-readonly", "popwin-existing"],
  );
});

test("an unreadable attachment list skips just that item without risking a duplicate", async () => {
  const broken = item("10.1234/unreadable");
  broken.getBestAttachments = async () => {
    throw new Error("attachment read failed");
  };
  const h = harness(() => page(200, true));
  await h.run([broken, item("10.1234/later")]);
  assert.equal(h.calls.length, 1);
  assert.ok(h.calls[0].url.endsWith("10.1234/later"));
  assert.equal(h.imports.length, 1);
  assert.equal(h.windows[0].title, "popwin-fetchfailed");
});

test("overlapping batches claim an item once and release it after failure", async () => {
  const h = harness(() => page(200));
  const entry = item();
  await Promise.all([h.run([entry, entry]), h.run([entry])]);
  assert.equal(h.calls.length, 2);
  await h.run([entry]);
  assert.equal(h.calls.length, 4);
});

test("attachment save errors do not cause a second import attempt", async () => {
  const h = harness(() => page(200, true), {
    attachRemotePDF: async () => {
      throw new AttachmentSaveError("disk full");
    },
  });
  await h.run([item()]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.windows.at(-1).title, "popwin-savefailed");
});

function attachmentFixture({
  status = 200,
  type = "application/pdf",
  rename = true,
  cancel = false,
} = {}) {
  const state = { cancelled: false };
  const saved = [];
  const directory = {
    path: "tmp",
    clone: () => ({
      append(name) {
        this.path = "tmp/" + name;
      },
    }),
    exists: () => true,
    remove() {
      this.removed = true;
    },
  };
  const Zotero = {
    getString: () => "Full Text",
    File: {
      getValidFileName: (v) => v,
      truncateFileName: (v) => v,
      getBinaryContentsAsync: async () => "sample",
    },
    MIME: { sniffForMIMEType: () => type },
    Attachments: {
      shouldAutoRenameFile: () => rename,
      isRenameAllowedForType: () => true,
      getFileBaseNameFromItem: () => "Author - Title.pdf",
      createTemporaryStorageDirectory: async () => directory,
      createURLAttachmentFromTemporaryStorageDirectory: async (o) =>
        saved.push(o),
    },
    HTTP: {
      download: async (url, path, options) => {
        assert.equal(options.errorDelayMax, 0);
        assert.equal(options.noRetryOnThrottle, true);
        assert.equal(options.successCodes, false);
        assert.equal(options.timeout, 30000);
        options.cancellerReceiver(() => {
          state.cancelled = true;
        });
        if (cancel) state.cancelRequest();
        return { status };
      },
    },
  };
  const { Utils } = load(
    "../src/utils/utils.ts",
    { "./identifierPatterns": identifiers },
    { Zotero },
  );
  return {
    directory,
    state,
    saved,
    run: () =>
      Utils.attachRemotePDF(
        new URL("https://example.org/foo%2Fbar.PDF"),
        item(),
        state,
      ),
  };
}

test("PDF import respects rename preferences and produces a single extension", async () => {
  for (const rename of [true, false]) {
    const f = attachmentFixture({ rename });
    await f.run();
    assert.equal(
      f.saved[0].filename,
      rename ? "Author - Title.pdf" : "foo_bar.pdf",
    );
    assert.equal(f.saved[0].contentType, "application/pdf");
  }
});

test("HTTP errors, non-PDF responses and cancellation remove temporary files without importing", async () => {
  for (const options of [
    { status: 429 },
    { status: 503 },
    { type: "text/html" },
    { cancel: true },
  ]) {
    const f = attachmentFixture(options);
    if (options.cancel) await f.run();
    else
      await assert.rejects(f.run(), options.status ? /HTTP/ : /Expected PDF/);
    assert.equal(f.directory.removed, true);
    assert.equal(f.saved.length, 0);
    assert.equal(f.state.cancelRequest, undefined);
  }
});

test("429 suppresses only the throttled PDF host for the current batch", async () => {
  const downloads = [];
  const h = harness(
    ({ url }) => {
      const doc = page(200, true);
      const host = url.endsWith("later")
        ? "working.example"
        : "limited.example";
      doc.responseXML.querySelector = () => ({
        getAttribute: () => `https://${host}/article.pdf`,
      });
      return doc;
    },
    {
      attachRemotePDF: async (url) => {
        downloads.push(url.host);
        if (url.host === "limited.example")
          throw Object.assign(new Error("HTTP 429"), { status: 429 });
      },
    },
  );
  await h.run([item(), item("10.1234/later")]);
  assert.deepEqual(downloads, ["limited.example", "working.example"]);
  assert.equal(h.windows.at(-1).title, "popwin-fetchsuccess");
});
