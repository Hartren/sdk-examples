/**
 * Minimal headless Assistant host controller demonstrating:
 * - open / close lifecycle events (assistant:open, assistant:close)
 * - a custom prior-document upload hook owned by the host UI
 */
export type AssistantWidgetEvent =
  | { readonly type: "assistant:open" }
  | { readonly type: "assistant:close" }
  | { readonly type: "upload:requested"; readonly filename: string; readonly bytes: number };

export type AssistantWidgetListener = (event: AssistantWidgetEvent) => void;

export class HeadlessAssistantHost {
  private _open = false;
  private readonly listeners = new Set<AssistantWidgetListener>();

  get isOpen(): boolean {
    return this._open;
  }

  open(): void {
    if (this._open) return;
    this._open = true;
    this.emit({ type: "assistant:open" });
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.emit({ type: "assistant:close" });
  }

  toggle(): void {
    if (this._open) this.close();
    else this.open();
  }

  /** Host-owned custom upload window callback (e.g. de-identified prior PDF/text). */
  requestPriorUpload(filename: string, bytes: number): void {
    if (!filename.trim() || bytes <= 0) {
      throw new Error("A non-empty filename and positive byte count are required.");
    }
    this.emit({ type: "upload:requested", filename: filename.trim(), bytes });
  }

  subscribe(listener: AssistantWidgetListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: AssistantWidgetEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
