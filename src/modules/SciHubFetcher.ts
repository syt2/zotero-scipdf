import { getString } from "../utils/locale";
import { AttachmentSaveError, FetchState, Utils } from "../utils/utils";
import { CustomResolverManager } from "./CustomResolverManager";

class PDFNotFoundError extends Error {}
class VerificationError extends Error {}

// A regular 403 is not enough to mark a whole mirror as blocked.
const verificationMarkers = [
  /altcha-widget|captcha\/challenge|проверка\s+на\s+робота/i,
  /ddg-(?:l10n|origin)|<title[^>]*>\s*DDoS-Guard/i,
  /__cf_chl|cf-challenge|verify-turnstile|cf-turnstile/i,
];

export class SciHubFetcher {
  private static readonly active = new Set<number>();
  private static readonly batches = new Set<FetchState>();

  static cancelAll() {
    for (const state of this.batches) {
      state.cancelled = true;
      state.cancelRequest?.();
    }
  }

  static async updateItems(items: Zotero.Item[]) {
    const state: FetchState = { cancelled: false };
    const claimed: Zotero.Item[] = [];
    this.batches.add(state);
    try {
      for (const item of items) {
        if (!item.isRegularItem() || this.active.has(item.id)) continue;
        this.active.add(item.id);
        claimed.push(item);
      }
      const pending: Zotero.Item[] = [];
      let readOnly = 0,
        existing = 0;
      for (const item of claimed) {
        if (state.cancelled) return;
        const library = Zotero.Libraries.get(item.libraryID);
        if (!library || !library.editable || !library.filesEditable) {
          readOnly++;
          continue;
        }
        let attachments;
        try {
          attachments = await item.getBestAttachments();
        } catch (error) {
          // Don't risk adding a duplicate if this item's attachments cannot be read.
          Zotero.debug(
            `[Sci-PDF] Cannot read attachments for ${item.id}: ${String(error)}`,
          );
          Utils.showPopWin(
            getString("popwin-fetchfailed"),
            item.getDisplayTitle(),
            "fail",
          );
          continue;
        }
        if (
          attachments.some((a) => a.isPDFAttachment() || a.isEPUBAttachment?.())
        ) {
          existing++;
        } else {
          pending.push(item);
        }
      }
      for (const [key, count] of [
        ["popwin-readonly", readOnly],
        ["popwin-existing", existing],
      ] as const) {
        if (count) Utils.showPopWin(getString(key), String(count));
      }
      if (pending.length) await this.fetchItems(pending, state);
    } finally {
      this.batches.delete(state);
      for (const item of claimed) this.active.delete(item.id);
    }
  }

  private static async fetchItems(items: Zotero.Item[], state: FetchState) {
    const unavailable = new Map<string, unknown>();
    const mirrors = CustomResolverManager.shared.customResolvers;
    if (!mirrors.length) {
      Utils.showPopWin(
        getString("popwin-nosites"),
        getString("prefs-title"),
        "fail",
      );
      return;
    }
    for (const [itemIndex, item] of items.entries()) {
      if (state.cancelled) break;
      const title = item.getDisplayTitle();
      const [doi] = Utils.extractDOIs(item);
      if (!doi) {
        Utils.showPopWin(getString("popwin-doimissing"), title, "fail");
        continue;
      }
      const encodedDOI = encodeURIComponent(doi).replace(/%2F/g, "/");
      const urls: URL[] = [];
      for (const mirror of mirrors) {
        try {
          const url = new URL(mirror.url.replace("{doi}", encodedDOI));
          if (["http:", "https:"].includes(url.protocol)) urls.push(url);
        } catch {
          // Skip invalid URLs without interrupting the other mirrors.
        }
      }
      if (!urls.length) {
        Utils.showPopWin(getString("popwin-nosites"), title, "fail");
        continue;
      }
      const win = Utils.showPopWin(
        getString("popwin-fetching"),
        title,
        "default",
        0,
      );
      win.addDescription(getString("popwin-cancelhint"));
      const close = win.win.close.bind(win.win);
      win.win.close = () => {
        state.cancelled = true;
        state.cancelRequest?.();
        close();
      };
      let success = false;
      const errors: unknown[] = [];
      try {
        for (const [mirrorIndex, url] of urls.entries()) {
          if (state.cancelled) break;
          const skipped = unavailable.get(url.host);
          if (skipped) {
            errors.push(skipped);
            continue;
          }
          win.changeLine({
            text: getString("popwin-fetchprogress", {
              args: {
                item: itemIndex + 1,
                items: items.length,
                mirror: mirrorIndex + 1,
                mirrors: urls.length,
                host: url.host,
                title,
              },
            }),
            progress: (mirrorIndex / urls.length) * 100,
          });
          let host = url.host;
          try {
            const pdf = await this.resolvePDF(url, state);
            if (!pdf || state.cancelled) break;
            // A mirror can serve different papers from different file hosts.
            host = pdf.host;
            if (unavailable.has(host)) {
              errors.push(unavailable.get(host));
              continue;
            }
            await Utils.attachRemotePDF(pdf, item, state);
            success = !state.cancelled;
            break;
          } catch (error) {
            if (state.cancelled) break;
            errors.push(error);
            Zotero.debug(`[Sci-PDF] ${host}: ${String(error)}`);
            if (error instanceof AttachmentSaveError) break;
            if (
              error instanceof VerificationError ||
              [429, 503].includes(this.status(error))
            ) {
              unavailable.set(host, error);
            }
          } finally {
            state.cancelRequest = undefined;
          }
        }
      } finally {
        win.win.close = close;
        close();
      }
      if (state.cancelled) {
        Utils.showPopWin(getString("popwin-cancelled"), title);
        break;
      }
      if (success) {
        Utils.showPopWin(
          getString("popwin-fetchsuccess"),
          title,
          "success",
          5000,
        );
      } else if (errors.every((e) => e instanceof VerificationError)) {
        const blocked = Utils.showPopWin(
          getString("popwin-mirrorblocked"),
          title,
          "fail",
          0,
        );
        blocked.addDescription(urls[0].href);
        // All remaining items use the same unavailable mirrors.
        break;
      } else if (errors.every((e) => e instanceof PDFNotFoundError)) {
        Utils.showPopWin(
          getString("popwin-pdfnotavaliable"),
          title,
          "fail",
          5000,
        );
      } else {
        const saveFailed = errors.at(-1) instanceof AttachmentSaveError;
        const failed = Utils.showPopWin(
          getString(saveFailed ? "popwin-savefailed" : "popwin-fetchfailed"),
          title,
          "fail",
          5000,
        );
        const status = errors.map((e) => this.status(e)).find(Boolean);
        if (!saveFailed && status) failed.addDescription(`HTTP ${status}`);
      }
    }
  }

  private static status(error: unknown) {
    return (error as { status?: number } | null)?.status ?? 0;
  }

  private static async resolvePDF(url: URL, state: FetchState) {
    const xhr = await Zotero.HTTP.request("GET", url.href, {
      responseType: "document",
      timeout: 15000,
      errorDelayMax: 0,
      successCodes: false,
      cancellerReceiver: (cancel: () => void) => {
        state.cancelRequest = cancel;
        if (state.cancelled) cancel();
      },
      headers: {
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 11_3_1 like Mac OS X) AppleWebKit/603.1.30 (KHTML, like Gecko) Version/10.0 Mobile/14E304 Safari/602.1",
      },
    });
    state.cancelRequest = undefined;
    if (state.cancelled) return;
    const doc = xhr.responseXML;
    const src = doc?.querySelector("#pdf")?.getAttribute("src");
    if (xhr.status === 200 && src) {
      const pdf = new URL(src, url.href);
      if (!["http:", "https:"].includes(pdf.protocol))
        throw new Error("Invalid PDF URL");
      pdf.protocol = "https:";
      return pdf;
    }
    const html = String(doc?.documentElement?.innerHTML || "");
    if (verificationMarkers.some((marker) => marker.test(html))) {
      throw new VerificationError(url.host);
    }
    if (xhr.status !== 200) {
      throw Object.assign(new Error(`HTTP ${xhr.status}`), {
        status: xhr.status,
      });
    }
    const body = String(doc?.querySelector("body")?.innerHTML || "");
    if (
      !body.trim() ||
      /Please try to search again using DOI|статья не найдена в базе/i.test(
        body,
      )
    ) {
      throw new PDFNotFoundError(url.host);
    }
    throw new Error("No PDF link");
  }
}
