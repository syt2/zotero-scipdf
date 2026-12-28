import { FluentMessageId } from "../../typings/i10n";
import { getString } from "../utils/locale";
import { getPref } from "../utils/prefs";
import { config } from "../../package.json";
import { AttachmentSaveError, Utils } from "../utils/utils";
import { isValidResolverURL } from "./CustomResolver";
import { CustomResolverManager } from "./CustomResolverManager";

interface FetchState {
  cancelled: boolean;
  cancelRequest?: () => void;
}

class PDFNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfNotFoundError";
    Object.setPrototypeOf(this, PDFNotFoundError.prototype);
  }
}

class BlockedMirrorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedMirrorError";
    Object.setPrototypeOf(this, BlockedMirrorError.prototype);
  }
}

// The site cannot be reached, times out or answers with a server error.
class ConnectionError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ConnectionError";
    Object.setPrototypeOf(this, ConnectionError.prototype);
  }
}

interface FetchResult {
  attached?: boolean;
  warning?: boolean;
  title: FluentMessageId;
  reason?: string;
}

interface HostStates {
  skipped: Set<string>;
  failures: Map<string, number>;
  lastRequest: Map<string, number>;
}

export class SciHubFetcher {
  private static readonly pdfNotAvailableRegexes = [
    /Please try to search again using DOI/im,
    /статья не найдена в базе/im,
  ];

  private static readonly blockedPageRegexes = [
    /challenges\.cloudflare\.com\/turnstile/im,
    /cf-turnstile/im,
    /Verification\s*[-–]\s*Sci-Hub/im,
    /Altcha/im,
    /проверка на робота/im,
    /DDoS-Guard/im,
    /Just a moment\.\.\./im,
    /Attention Required!.*Cloudflare/im,
    /captcha/im,
    /Access denied/im,
  ];

  private static readonly activeStates = new Set<FetchState>();
  private static readonly activeItemIDs = new Set<number>();

  // Called when the plugin shuts down.
  static cancelAll() {
    for (const state of this.activeStates) {
      state.cancelled = true;
      state.cancelRequest?.();
    }
  }

  static async updateItems(
    items: Zotero.Item[],
    skipIfExistPDF: boolean = true,
  ) {
    const state: FetchState = { cancelled: false };
    const claimed: Zotero.Item[] = [];
    this.activeStates.add(state);
    try {
      let withPDF = 0;
      let readOnly = 0;
      for (const item of items) {
        if (!item.isRegularItem() || this.activeItemIDs.has(item.id)) continue;
        const library = Zotero.Libraries.get(item.libraryID);
        if (!library || !library.editable || !library.filesEditable) {
          readOnly++;
          continue;
        }
        this.activeItemIDs.add(item.id);
        claimed.push(item);
      }
      const pending: Zotero.Item[] = [];
      for (const item of claimed) {
        if (
          skipIfExistPDF &&
          (await item.getBestAttachments()).some(
            (a) => a.isPDFAttachment() || (a as any).isEPUBAttachment?.(),
          )
        ) {
          withPDF++;
        } else {
          pending.push(item);
        }
      }
      for (const [key, count] of [
        ["popwin-skippedpdf", withPDF],
        ["popwin-readonly", readOnly],
      ] as const) {
        if (count) {
          Utils.showPopWin(
            config.addonName,
            getString(key, { args: { count } }),
            "default",
          );
        }
      }
      if (pending.length) await this.fetchItems(pending, state);
    } finally {
      this.activeStates.delete(state);
      for (const item of claimed) this.activeItemIDs.delete(item.id);
    }
  }

  private static async fetchItems(filtered: Zotero.Item[], state: FetchState) {
    const templates = this.urlTemplates;
    const hosts: HostStates = {
      // Throttled, blocked or unreachable: not asked again in this batch.
      skipped: new Set(),
      failures: new Map(),
      lastRequest: new Map(),
    };
    const problems: string[] = [];
    let attached = 0;
    let failed = 0;
    for (const [itemIndex, item] of filtered.entries()) {
      if (state.cancelled) break;
      const itemTitle = item.getDisplayTitle();
      const win = Utils.showPopWin(
        getString("popwin-fetching"),
        itemTitle,
        "default",
        0,
      );
      win.addDescription(getString("popwin-cancelhint"));
      const close = win.win.close.bind(win.win);
      // Zotero's close-on-click calls this method. Programmatic cleanup uses close directly.
      win.win.close = () => {
        state.cancelled = true;
        state.cancelRequest?.();
        close();
      };
      let result: FetchResult;
      try {
        win.changeLine({
          text: getString("popwin-openaccess", {
            args: {
              item: itemIndex + 1,
              items: filtered.length,
              title: itemTitle,
            },
          }),
          progress: 0,
        });
        result =
          (await this.fetchOpenAccess(item, state)) ??
          (await this.fetchFromSites(item, templates, hosts, state, (site) =>
            win.changeLine({
              text: getString("popwin-fetchprogress", {
                args: {
                  item: itemIndex + 1,
                  items: filtered.length,
                  title: itemTitle,
                  ...site,
                },
              }),
              progress: ((site.mirror - 1) / site.mirrors) * 100,
            }),
          ));
      } catch (error) {
        // One bad item must not end the batch.
        Zotero.logError(error as Error);
        result = {
          title: "popwin-fetchfailed",
          reason: (error as Error | null)?.message || String(error),
        };
      } finally {
        win.win.close = close;
        close();
      }
      if (state.cancelled && !result.attached) {
        Utils.showPopWin(getString("popwin-cancelled"), itemTitle);
        break;
      }
      if (result.attached) attached++;
      else failed++;
      if (!result.attached || result.warning) {
        problems.push(
          `${itemTitle}: ${result.reason || getString(result.title)}`,
        );
      }
      Utils.showPopWin(
        getString(result.title),
        result.reason ? `${itemTitle}\n${result.reason}` : itemTitle,
        result.attached && !result.warning ? "success" : "fail",
        // A possible wrong paper stays on screen until it is clicked away.
        result.warning ? 0 : result.attached ? 5000 : 8000,
      );
    }
    if (filtered.length > 1) {
      const summary = Utils.showPopWin(
        getString("popwin-summarytitle"),
        getString("popwin-summary", {
          args: { attached, failed, left: filtered.length - attached - failed },
        }),
        problems.length ? "fail" : "success",
        problems.length ? 0 : 8000,
      );
      for (const line of problems.slice(0, 10)) summary.addDescription(line);
      if (problems.length > 10) summary.addDescription("…");
    }
  }

  // Zotero's own lookup; null if it found nothing.
  private static async fetchOpenAccess(
    item: Zotero.Item,
    state: FetchState,
  ): Promise<FetchResult | null> {
    try {
      const attachments = Zotero.Attachments as any;
      const methods = getPref("publisherFirst") ? ["doi", "url", "oa"] : ["oa"];
      const attachment = await attachments.addFileFromURLs(
        item,
        attachments.getFileResolvers(item, methods),
        {
          onBeforeRequest: async () => {
            if (state.cancelled) throw new Error("cancelled");
          },
        },
      );
      if (!attachment) return null;
      return {
        attached: true,
        title: "popwin-fetchsuccess",
        reason: getString("popwin-oasuccess", {
          args: { version: attachment.getField("title") },
        }),
      };
    } catch (error) {
      if (!state.cancelled) Zotero.logError(error as Error);
      return null;
    }
  }

  private static async fetchFromSites(
    item: Zotero.Item,
    templates: string[],
    hosts: HostStates,
    state: FetchState,
    onSite: (site: { host: string; mirror: number; mirrors: number }) => void,
  ): Promise<FetchResult> {
    if (!templates.length) {
      return {
        title: "popwin-pdfnotavaliable",
        reason: getString("popwin-nomirror"),
      };
    }
    const urls = await this.buildSciHubURLs(item, templates);
    if (!urls.length) return { title: "popwin-doimissing" };
    let allNotFound = true;
    let lastReason = "";
    for (const [index, url] of urls.entries()) {
      if (state.cancelled) break;
      if (hosts.skipped.has(url.host)) {
        allNotFound = false;
        lastReason ||= getString("popwin-siteskipped");
        continue;
      }
      onSite({ host: url.host, mirror: index + 1, mirrors: urls.length });
      try {
        await this.waitForTurn(url.host, hosts, state);
        if (state.cancelled) break;
        const attachment = await this.fetchPDF(url, item, state);
        hosts.failures.delete(url.host);
        if (!attachment) break;
        if ((await Utils.matchesItem(attachment, item)) === false) {
          return {
            attached: true,
            warning: true,
            title: "popwin-mismatchtitle",
            reason: getString("popwin-mismatch"),
          };
        }
        return { attached: true, title: "popwin-fetchsuccess" };
      } catch (error) {
        if (state.cancelled) break;
        const message = (error as Error | null)?.message || String(error);
        Zotero.debug(`[Sci-PDF] ${url.href}: ${message}`);
        if (error instanceof AttachmentSaveError) {
          return { title: "popwin-fetchfailed", reason: message };
        }
        const status = (error as { status?: number } | null)?.status;
        if (error instanceof ConnectionError) {
          const count = (hosts.failures.get(url.host) ?? 0) + 1;
          hosts.failures.set(url.host, count);
          if (count >= 2) hosts.skipped.add(url.host);
        } else {
          hosts.failures.delete(url.host);
        }
        if (
          status === 429 ||
          status === 503 ||
          error instanceof BlockedMirrorError
        ) {
          hosts.skipped.add(url.host);
        }
        allNotFound &&= error instanceof PDFNotFoundError;
        lastReason = `${url.host}: ${message}`;
      } finally {
        state.cancelRequest = undefined;
      }
    }
    return {
      title: allNotFound ? "popwin-pdfnotavaliable" : "popwin-fetchfailed",
      reason: allNotFound ? "" : lastReason,
    };
  }

  // At least a second between two requests to the same site, as Zotero does.
  private static async waitForTurn(
    host: string,
    hosts: HostStates,
    state: FetchState,
  ) {
    const wait = (hosts.lastRequest.get(host) ?? 0) + 1000 - Date.now();
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        state.cancelRequest = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      state.cancelRequest = undefined;
    }
    hosts.lastRequest.set(host, Date.now());
  }

  private static async buildSciHubURLs(
    item: Zotero.Item,
    templates: string[],
  ): Promise<URL[]> {
    const urls: URL[] = [];
    for (const doi of await Utils.extractDOIs(item)) {
      const encoded = encodeURI(doi).replace(/[?#]/g, encodeURIComponent);
      for (const template of templates) {
        urls.push(new URL(template.replace("{doi}", () => encoded)));
      }
    }
    return urls;
  }

  private static get urlTemplates(): string[] {
    return CustomResolverManager.shared.customResolvers
      .map((r) => r.url)
      .filter(isValidResolverURL);
  }

  // Returns the attachment (false: cancelled on the way).
  private static async fetchPDF(
    scihubUrl: URL,
    item: Zotero.Item,
    state: FetchState,
  ): Promise<Zotero.Item | false> {
    const request = Zotero.HTTP.request("GET", scihubUrl.href, {
      responseType: "document",
      timeout: 15000,
      errorDelayMax: 0,
      // Handle status codes ourselves, avoiding automatic Retry-After waits on Z7 too.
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
    const xhr = await request.catch((error: Error | null) => {
      throw new ConnectionError(error?.message || String(error));
    });
    state.cancelRequest = undefined;
    if (state.cancelled) return false;
    if (xhr.status === 403) {
      throw Object.assign(
        new BlockedMirrorError("HTTP 403 Forbidden"),
        { status: 403 },
      );
    }
    // Zotero reports a network failure as status 0.
    if (xhr.status === 0) {
      throw new ConnectionError(getString("popwin-noconnection"));
    }
    if (xhr.status >= 500) {
      throw new ConnectionError(`HTTP ${xhr.status}`, xhr.status);
    }
    if (xhr.status !== 200) {
      throw Object.assign(new Error(`HTTP ${xhr.status} ${xhr.statusText}`), {
        status: xhr.status,
      });
    }
    const doc = xhr.responseXML;
    const body = doc?.querySelector("body");
    // With <head>: some verification pages only say so in the title.
    const html = String(
      (doc?.documentElement as HTMLElement | null | undefined)?.innerHTML ||
        (body as HTMLElement | null)?.innerHTML ||
        "",
    );
    const rawPDFUrl = doc?.querySelector("#pdf")?.getAttribute("src")?.trim();
    if (!rawPDFUrl && this.blockedPageRegexes.some((r) => r.test(html))) {
      throw new BlockedMirrorError(getString("popwin-verification"));
    }
    if (!rawPDFUrl) {
      if (this.pdfNotAvailable(body)) {
        throw new PDFNotFoundError(`PDF is not available: ${scihubUrl}`);
      }
      throw new Error(getString("popwin-nopdflink"));
    }

    // Relative links refer to the page reached after redirects.
    const pdfUrl = new URL(rawPDFUrl, xhr.responseURL || scihubUrl.href);
    if (scihubUrl.protocol === "https:") pdfUrl.protocol = "https:";
    try {
      return await Utils.attachRemotePDF(pdfUrl, item, state);
    } catch (error) {
      if (error instanceof AttachmentSaveError) throw error;
      // Without the status: it is the file server's, not this mirror's.
      throw new Error(
        `${pdfUrl.host}: ${(error as Error | null)?.message || String(error)}`,
      );
    }
  }

  private static pdfNotAvailable(body?: Element | null): boolean {
    // No parsable page at all says nothing about the PDF.
    if (!body) return false;
    const innerHTML = (body as HTMLElement)?.innerHTML as string | undefined;
    if (!innerHTML || innerHTML.trim() === "") {
      return true;
    }
    return this.pdfNotAvailableRegexes.some((regex) => regex.test(innerHTML));
  }
}
