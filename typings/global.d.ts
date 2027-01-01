declare const _globalThis: {
  [key: string]: any;
  Zotero: _ZoteroTypes.Zotero;
  ztoolkit: ZToolkit;
  addon: typeof addon;
};

declare type ZToolkit = ReturnType<
  typeof import("../src/utils/ztoolkit").createZToolkit
>;

declare const ztoolkit: ZToolkit;

declare const rootURI: string;

declare const addon: import("../src/addon").default;

declare const __env__: "production" | "development";

// APIs present in Zotero 7–11 but missing or incomplete in zotero-types.
declare namespace _ZoteroTypes {
  interface Attachments {
    shouldAutoRenameFile(isLink: boolean, libraryID: number): boolean;
    isRenameAllowedForType(type: string, libraryID: number): boolean;
    getFileBaseNameFromItem(
      item: Zotero.Item,
      options: { attachmentTitle: string },
    ): string;
  }
  interface File {
    getValidFileName(name: string): string;
  }
  interface HTTP {
    download(
      url: string,
      path: string,
      options: {
        successCodes: false;
        timeout: number;
        errorDelayMax: number;
        noRetryOnThrottle: boolean;
        cancellerReceiver: (cancel: () => void) => void;
      },
    ): Promise<{ status: number }>;
  }
}
