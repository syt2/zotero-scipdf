const ICONS = {
  default: "chrome://scipdf/content/icons/sci-hub-logo.svg",
  success: "chrome://zotero/skin/tick.png",
  fail: "chrome://zotero/skin/cross.png",
};

/** One-line progress popup on top of Zotero.ProgressWindow. */
export class Popup {
  readonly win: any;
  private readonly line: any;
  private readonly icon: string;

  constructor(
    title: string,
    text: string,
    type: keyof typeof ICONS = "default",
    closeTime = 3000, // 0: stays until closed
  ) {
    this.icon = ICONS[type];
    this.win = new (Zotero as any).ProgressWindow({ closeOnClick: true });
    this.win.changeHeadline(title);
    this.line = new this.win.ItemProgress(this.icon, text);
    this.line.setProgress(0);
    this.win.show();
    if (closeTime > 0) this.win.startCloseTimer(closeTime);
    // The window loads asynchronously; before that the line has no elements.
    setTimeout(() => this.showIcon(), 50);
  }

  changeLine({ text, progress }: { text: string; progress: number }) {
    this.line.setText(text);
    this.line.setProgress(progress);
    this.showIcon();
  }

  addDescription(text: string) {
    this.win.addDescription(text);
  }

  private showIcon() {
    const style = this.line._image?.style;
    if (style && !style.backgroundImage.includes("progress_arcs")) {
      style.backgroundImage = `url(${this.icon})`;
    }
  }
}
