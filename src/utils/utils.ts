import { matchDOIs } from "./identifierPatterns";
import { Popup } from "./popup";

// The PDF was downloaded but could not be saved: another mirror will not help.
export class AttachmentSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentSaveError";
    Object.setPrototypeOf(this, AttachmentSaveError.prototype);
  }
}

export class Utils {
  // Only identifiers that name this item itself. DOIs in the title, in free text
  // of Extra or in attachments may belong to other papers.
  static async extractDOIs(item: Zotero.Item): Promise<string[]> {
    const field = (name: "DOI" | "extra" | "url") =>
      String(item.getField(name) || "");
    const extraDOI = /^\s*DOI\s*:\s*(.+)$/im.exec(field("extra"))?.[1] ?? "";
    for (const text of [field("DOI"), extraDOI, field("url")]) {
      const matches = matchDOIs(text);
      if (matches.length) return matches.slice(0, 1);
    }
    return [];
  }

  // Returns the attachment (false: cancelled during the download).
  static async attachRemotePDF(
    pdfURL: URL,
    item: Zotero.Item,
    state: { cancelled: boolean },
  ): Promise<Zotero.Item | false> {
    // As Zotero does: a short title, the metadata go into the file name.
    const title = Zotero.getString("attachment.fullText");
    // zotero-types still has the old signature (item, formatString).
    const baseName = Zotero.Attachments.getFileBaseNameFromItem(item, {
      attachmentTitle: title,
    } as unknown as string);
    const filename = `${baseName || "document"}.pdf`;
    const directory = await Zotero.Attachments.createTemporaryStorageDirectory();
    try {
      const file = directory.clone();
      file.append(filename);
      // importFromURL() would keep retrying a failing server for up to an hour.
      await Zotero.Attachments.downloadFile(pdfURL.href, file.path, {
        enforceFileType: true,
        shouldDisplayCaptcha: true,
        errorDelayMax: 0,
        noRetryOnThrottle: true,
      } as Parameters<typeof Zotero.Attachments.downloadFile>[2]);
      if (state.cancelled) return false;
      try {
        return await Zotero.Attachments.createURLAttachmentFromTemporaryStorageDirectory(
          {
            directory: directory.path,
            libraryID: item.libraryID,
            parentItemID: item.id,
            title,
            filename,
            url: pdfURL.href,
            contentType: "application/pdf",
          },
        );
      } catch (error) {
        throw new AttachmentSaveError(
          (error as Error | null)?.message || String(error),
        );
      }
    } finally {
      // Gone already when the attachment was created: Zotero moves the folder.
      if (directory.exists()) directory.remove(true);
    }
  }

  // Does the text of the first pages belong to the item? null: cannot tell.
  static textMatchesItem(
    text: string,
    title: string,
    doi?: string,
  ): boolean | null {
    const fold = (value: string) =>
      value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    const compact = fold(text).replace(/[^\p{L}\p{N}]+/gu, "");
    if (compact.length < 200) return null; // scanned pages without text
    if (doi && compact.includes(fold(doi).replace(/[^\p{L}\p{N}]+/gu, ""))) {
      return true;
    }
    const words = new Set(
      fold(title.replace(/<[^>]+>/g, ""))
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= 4),
    );
    if (words.size < 3 || !/^[\p{Script=Latin}\p{N}\P{L}]+$/u.test(title)) {
      return null;
    }
    const found = [...words].filter((word) => compact.includes(word)).length;
    return found / words.size >= 0.5;
  }

  static async matchesItem(attachment: Zotero.Item, item: Zotero.Item) {
    try {
      const { text } = await (Zotero as any).PDFWorker.getFullText(
        attachment.id,
        2,
      );
      return this.textMatchesItem(
        text || "",
        item.getField("title") as string,
        (await this.extractDOIs(item))[0],
      );
    } catch (error) {
      Zotero.logError(error as Error);
      return null;
    }
  }

  static showPopWin(
    title: string,
    message: string,
    type?: "fail" | "success" | "default",
    closeTime: number = 3000,
  ) {
    return new Popup(title, message, type, closeTime);
  }
}
