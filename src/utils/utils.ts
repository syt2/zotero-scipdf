import { matchDOIs } from "./identifierPatterns";

export interface FetchState {
  cancelled: boolean;
  cancelRequest?: () => void;
}

export class AttachmentSaveError extends Error {}

export class Utils {
  static extractDOIs(item: Zotero.Item): string[] {
    // Titles, notes and attachments can cite a different paper.
    const explicit = matchDOIs(String(item.getField("DOI") || ""));
    if (explicit.length) return explicit.slice(0, 1);
    const extra = String(item.getField("extra") || "");
    const extraDOI = /^\s*DOI\s*:[ \t]*(.+)$/im.exec(extra)?.[1];
    for (const field of [extraDOI, item.getField("url")]) {
      if (typeof field !== "string") continue;
      const [doi] = matchDOIs(field);
      if (doi) return [doi];
    }
    return [];
  }

  static pdfFileBaseName(url: URL): string | null {
    let name = url.pathname.split("/").pop() || "";
    try {
      name = decodeURIComponent(name);
    } catch {
      // Keep malformed percent escapes as literal characters.
    }
    return (
      name
        .replace(/[/\\]/g, "_")
        .trim()
        .replace(/(\.pdf)+$/i, "") || null
    );
  }

  static async attachRemotePDF(url: URL, item: Zotero.Item, state: FetchState) {
    const attachments = Zotero.Attachments;
    const title = Zotero.getString("attachment.fullText");
    const contentType = "application/pdf";
    const rename =
      attachments.shouldAutoRenameFile(false, item.libraryID) &&
      attachments.isRenameAllowedForType(contentType, item.libraryID);
    const base = rename
      ? attachments.getFileBaseNameFromItem(item, { attachmentTitle: title })
      : Utils.pdfFileBaseName(url);
    const name = Zotero.File.getValidFileName(base || "document").replace(
      /(\.pdf)+$/i,
      "",
    );
    const filename = Zotero.File.truncateFileName(
      (name || "document") + ".pdf",
      200,
    );
    const directory = await attachments.createTemporaryStorageDirectory();
    try {
      if (state.cancelled) return;
      const file = directory.clone();
      file.append(filename);
      // On Zotero 7, Attachments.downloadFile drops retry and cancellation options.
      const { status } = await Zotero.HTTP.download(url.href, file.path, {
        successCodes: false,
        timeout: 30000,
        errorDelayMax: 0,
        noRetryOnThrottle: true,
        cancellerReceiver(cancel) {
          state.cancelRequest = cancel;
          if (state.cancelled) cancel();
        },
      });
      state.cancelRequest = undefined;
      if (state.cancelled) return;
      if (status !== 200) {
        throw Object.assign(new Error(`HTTP ${status}`), { status });
      }
      const sample = await Zotero.File.getBinaryContentsAsync(file, 1000);
      if (Zotero.MIME.sniffForMIMEType(sample) !== contentType) {
        throw new Error("Expected PDF");
      }
      if (state.cancelled) return;
      try {
        await attachments.createURLAttachmentFromTemporaryStorageDirectory({
          directory: directory.path,
          filename,
          title,
          contentType,
          url: url.href,
          libraryID: item.libraryID,
          parentItemID: item.id,
        });
      } catch (error) {
        // A save may have committed before a post-processing error. Do not import twice.
        throw new AttachmentSaveError(String(error));
      }
    } finally {
      state.cancelRequest = undefined;
      // On success Zotero has already moved the directory to its final location.
      if (directory.exists()) directory.remove(true);
    }
  }

  static showPopWin(
    title: string,
    message: string,
    type?: "fail" | "success" | "default",
    closeTime: number = 3000,
  ) {
    const win = new ztoolkit.ProgressWindow(title, {
      closeOnClick: true,
      closeTime: closeTime,
    }).createLine({
      text: message,
      type: type,
      progress: 0,
    });
    win.show(closeTime);
    return win;
  }
}
