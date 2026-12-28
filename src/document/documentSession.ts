/**
 * The open report and the extracted text of the Document & Export demo.
 *
 * The state lives outside the page component, so it is still there after visiting another demo.
 * It is kept in memory only (never localStorage).
 *
 * Rules that keep patients apart:
 *  - An answer that arrives after another report was chosen, or after changing the API, is dropped.
 *  - When a report cannot be loaded, the earlier one is closed, so it cannot be exported by mistake.
 *  - Extracted text belongs to the open report and goes away with it.
 */
import { liveConfigProblem, type ApiMode } from "../config.ts";
import { EventLog } from "../shared/bus.ts";
import { LiveDocumentApi, MockDocumentApi, documentFileProblem, type DocumentClient } from "./documentApi.ts";
import { SAMPLE_FINALIZED_REPORTS, type ExportReport } from "./documentModel.ts";

export interface ApiSettings {
  readonly mode: ApiMode;
  readonly baseUrl: string;
  readonly token: string;
}

export type Notice = { readonly kind: "ok" | "error" | "info"; readonly text: string };

export interface DocumentState {
  readonly report: ExportReport | null;
  /** Where the open report comes from. */
  readonly source: "sample" | "live";
  readonly reportId: string;
  readonly session: string;
  readonly extracted: { readonly fileName: string; readonly text: string; readonly note: string | null } | null;
  readonly busy: boolean;
  readonly notice: Notice | null;
}

const settingsKey = (s: ApiSettings): string => (s.mode === "live" ? JSON.stringify([s.baseUrl.trim(), s.token.trim()]) : "mock");

export class DocumentSessionStore {
  readonly log = new EventLog();
  private state: DocumentState = {
    report: SAMPLE_FINALIZED_REPORTS[0],
    source: "sample",
    reportId: SAMPLE_FINALIZED_REPORTS[0].reportId,
    session: "",
    extracted: null,
    busy: false,
    notice: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly fetchImpl?: typeof fetch;
  private key = "mock";
  private client: DocumentClient = new MockDocumentApi();
  /** Why the Live API cannot be used yet, for example a missing token. */
  private problem: string | null = null;
  /** Changes when another report is chosen or the API changes, so late answers can be recognized. */
  private epoch = 0;

  constructor(opts: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = opts.fetchImpl;
  }

  readonly get = (): DocumentState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<DocumentState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  notify(kind: Notice["kind"], text: string): void {
    this.set({ notice: { kind, text } });
  }

  /** Uses these API settings from now on. A report of the earlier API is closed. */
  connect(settings: ApiSettings): void {
    const key = settingsKey(settings);
    if (key === this.key) return;
    this.key = key;
    this.epoch += 1;
    this.problem = settings.mode === "live" ? liveConfigProblem(settings) : null;
    this.client =
      settings.mode === "live" && !this.problem
        ? new LiveDocumentApi({
            baseUrl: settings.baseUrl,
            token: settings.token,
            fetchImpl: this.fetchImpl,
            onTrace: (t) => this.log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
          })
        : new MockDocumentApi();
    const { busy, source, report } = this.state;
    const closes = source === "live" && report !== null;
    this.set({
      busy: false,
      extracted: null,
      ...(closes ? { report: null } : {}),
      notice: closes
        ? { kind: "info", text: "The API was changed, so the Live report was closed." }
        : busy
          ? { kind: "info", text: "The API was changed, so the request was stopped. Please try again." }
          : null,
    });
  }

  setReportId(reportId: string): void {
    this.set({ reportId });
  }

  setSession(session: string): void {
    this.set({ session });
  }

  chooseSample(reportId: string): void {
    const report = SAMPLE_FINALIZED_REPORTS.find((r) => r.reportId === reportId);
    if (!report) return;
    this.epoch += 1;
    this.set({ report, source: "sample", reportId, extracted: null, busy: false, notice: null });
  }

  async fetchReport(): Promise<void> {
    if (this.state.busy) return;
    if (this.problem) return this.notify("error", this.problem);
    const { client } = this;
    const { reportId, session } = this.state;
    const epoch = ++this.epoch;
    this.set({ busy: true, notice: null });
    try {
      const { mode, report } = await client.fetchReport(reportId, session);
      if (epoch !== this.epoch) return;
      this.set({
        report,
        source: mode === "live" ? "live" : "sample",
        reportId: report.reportId,
        extracted: null,
        busy: false,
        notice: { kind: "ok", text: "Loaded report " + report.reportId + " (" + mode + ")." },
      });
      this.log.push("api", "report:fetched", { id: report.reportId, mode });
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.set({ report: null, extracted: null, busy: false, notice: { kind: "error", text: e instanceof Error ? e.message : String(e) } });
    }
  }

  /** Reads an uploaded file, or the built-in sample document. */
  async extract(file?: File): Promise<void> {
    if (this.state.busy) return;
    const problem = this.problem ?? (file ? documentFileProblem(file) : null);
    if (problem) return this.notify("error", problem);
    const { client, epoch } = this;
    this.set({ busy: true, extracted: null, notice: null });
    try {
      const res = await client.extractText(file ?? { name: "prior-chest-ct-2025.html" });
      if (epoch !== this.epoch) return;
      const note =
        res.mode === "mock" && file
          ? "The built-in Mock does not read files. This is the text of a sample report, not of " + res.fileName + "."
          : res.truncated
            ? "The document is too long. Only the first part of its text is shown."
            : null;
      this.set({
        extracted: { fileName: res.fileName, text: res.extractedText, note },
        busy: false,
        notice: note ? { kind: "info", text: note } : { kind: "ok", text: "Extracted text from " + res.fileName + " (" + res.mode + ")." },
      });
      this.log.push("api", "document:extract-text", { file: res.fileName, mode: res.mode });
    } catch (e) {
      if (epoch === this.epoch) this.set({ busy: false, notice: { kind: "error", text: e instanceof Error ? e.message : String(e) } });
    }
  }
}
