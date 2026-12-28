/**
 * The dictation, chat and report of the Assistant demo.
 *
 * The state lives outside the page component, so the work is still there after visiting another demo.
 * It is kept in memory only (never localStorage).
 *
 * Rules that protect the radiologist's work:
 *  - The next dictated line depends on the lines played so far, not on how many lines are shown.
 *  - Reset asks first when text would be lost.
 *  - An answer that arrives after a reset or after changing the API is dropped.
 *  - A question that could not be answered goes back to the question box.
 */
import { liveConfigProblem, type ApiMode } from "../config.ts";
import { EventLog } from "../shared/bus.ts";
import {
  AssistantSessionLostError,
  LiveAssistantApi,
  MockAssistantApi,
  audioFileProblem,
  type AssistantClient,
  type AssistantTurnResult,
} from "./assistantApi.ts";
import {
  DICTATION_CHUNKS,
  SECTION_LABELS,
  applySuggestionToReport,
  createInitialAssistantReport,
  type AssistantMessage,
  type AssistantReportState,
  type AssistantSuggestion,
  type ReportSectionKey,
  type TranscriptChunk,
} from "./assistantModel.ts";

export interface ApiSettings {
  readonly mode: ApiMode;
  readonly baseUrl: string;
  readonly token: string;
}

type Pending = { readonly kind: "question"; readonly messageId: string; readonly text: string } | { readonly kind: "audio"; readonly fileName: string };

export interface AssistantDemoState {
  readonly chunks: readonly TranscriptChunk[];
  /** Lines of the sample dictation played so far. */
  readonly played: number;
  readonly streaming: boolean;
  readonly report: AssistantReportState;
  readonly prompt: string;
  readonly messages: readonly AssistantMessage[];
  /** The request that is running, if any. */
  readonly pending: Pending | null;
  readonly notice: { readonly kind: "ok" | "error" | "info"; readonly text: string } | null;
  readonly askReset: boolean;
  readonly liveSessionId: string | null;
}

const WELCOME: AssistantMessage = {
  id: "welcome",
  role: "assistant",
  text: "Ready to assist with radiology dictation, clinical guideline look-ups, and structured report drafting. Drafts assist; a clinician reviews and signs.",
};

const freshState = (): AssistantDemoState => ({
  chunks: [DICTATION_CHUNKS[0]],
  played: 1,
  streaming: false,
  report: createInitialAssistantReport(),
  prompt: "",
  messages: [WELCOME],
  pending: null,
  notice: null,
  askReset: false,
  liveSessionId: null,
});

const settingsKey = (s: ApiSettings): string => (s.mode === "live" ? JSON.stringify([s.baseUrl.trim(), s.token.trim()]) : "mock");
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class AssistantSessionStore {
  readonly log = new EventLog();
  private state = freshState();
  private readonly listeners = new Set<() => void>();
  private readonly fetchImpl?: typeof fetch;
  private key = "mock";
  private client: AssistantClient = new MockAssistantApi();
  /** Why the Live API cannot be used yet, for example a missing token. */
  private problem: string | null = null;
  /** Changes on reset and when the API changes, so late answers can be recognized. */
  private epoch = 0;
  private nextId = 0;

  constructor(opts: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = opts.fetchImpl;
  }

  readonly get = (): AssistantDemoState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<AssistantDemoState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private newId(prefix: string): string {
    this.nextId += 1;
    return prefix + "-" + this.nextId;
  }

  /* ---- API ---- */

  /** Uses these API settings from now on. The report, dictation and chat stay. */
  connect(settings: ApiSettings): void {
    const key = settingsKey(settings);
    if (key === this.key) return;
    this.closeSession();
    this.epoch += 1;
    this.key = key;
    this.problem = settings.mode === "live" ? liveConfigProblem(settings) : null;
    this.client =
      settings.mode === "live" && !this.problem
        ? new LiveAssistantApi({
            baseUrl: settings.baseUrl,
            token: settings.token,
            fetchImpl: this.fetchImpl,
            onTrace: (t) => this.log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
          })
        : new MockAssistantApi();
    const { pending } = this.state;
    this.set({ pending: null, notice: null });
    if (pending?.kind === "question") {
      this.returnQuestion(pending.messageId, pending.text);
      this.set({ notice: { kind: "info", text: "The API was changed before the answer arrived. Send the question again." } });
    } else if (pending) {
      this.set({ notice: { kind: "info", text: 'The API was changed before "' + pending.fileName + '" was transcribed. Upload it again.' } });
    }
  }

  /** Closes the Live session. The next question starts a new one. */
  closeSession(): void {
    const { liveSessionId } = this.state;
    if (!liveSessionId) return;
    void this.client.endSession(liveSessionId);
    this.set({ liveSessionId: null });
  }

  /* ---- Dictation ---- */

  toggleStream(): void {
    this.set({ streaming: !this.state.streaming && this.state.played < DICTATION_CHUNKS.length });
  }

  pause(): void {
    if (this.state.streaming) this.set({ streaming: false });
  }

  playNext(): void {
    const { played, chunks, streaming } = this.state;
    if (played >= DICTATION_CHUNKS.length) return this.pause();
    const next = DICTATION_CHUNKS[played];
    this.set({ chunks: [...chunks, next], played: played + 1, streaming: streaming && played + 1 < DICTATION_CHUNKS.length });
    this.log.push("reporting", "dictation:chunk", { id: next.id, sec: next.timestampSec });
  }

  async upload(file: File): Promise<void> {
    if (this.state.pending) return;
    const problem = this.problem ?? audioFileProblem(file);
    if (problem) return this.set({ notice: { kind: "error", text: problem } });
    const { epoch, client } = this;
    this.set({ pending: { kind: "audio", fileName: file.name }, notice: null });
    try {
      const res = await client.transcribeFile(file);
      if (epoch !== this.epoch) return;
      this.set({
        chunks: [...this.state.chunks, { id: this.newId("upload"), text: res.text, fileName: res.fileName }],
        pending: null,
        notice: { kind: "ok", text: "Transcribed " + res.fileName + " (" + res.mode + " mode)." },
      });
      this.log.push("api", "speech:filetranscription", { file: res.fileName, mode: res.mode });
    } catch (e) {
      if (epoch === this.epoch) this.set({ pending: null, notice: { kind: "error", text: errorText(e) } });
    }
  }

  /* ---- Reset ---- */

  /** Starts over. Asks first when the report was changed or an uploaded transcript would be lost. */
  reset(confirmed = false): void {
    const { report, chunks } = this.state;
    const start = createInitialAssistantReport();
    const changed = (Object.keys(start) as ReportSectionKey[]).some((key) => report[key] !== start[key]);
    if (!confirmed && (changed || chunks.some((c) => c.fileName))) {
      this.set({ askReset: true, streaming: false });
      return;
    }
    this.closeSession();
    this.epoch += 1;
    this.set({ ...freshState(), prompt: this.state.prompt });
  }

  cancelReset(): void {
    this.set({ askReset: false });
  }

  /* ---- Report ---- */

  editReport(section: ReportSectionKey, text: string): void {
    this.set({ report: { ...this.state.report, [section]: text } });
  }

  insert(suggestion: AssistantSuggestion): void {
    const report = applySuggestionToReport(this.state.report, suggestion);
    if (report === this.state.report) return;
    this.set({ report, notice: { kind: "ok", text: "Inserted suggested text into " + SECTION_LABELS[suggestion.section] + "." } });
    this.log.push("reporting", "report:insert", { section: suggestion.section });
  }

  /* ---- Chat ---- */

  setPrompt(prompt: string): void {
    this.set({ prompt });
  }

  /** Sends the text of the question box, or a sample request. */
  async ask(sample?: string): Promise<void> {
    const text = (sample ?? this.state.prompt).trim();
    if (!text || this.state.pending) return;
    if (this.problem) return this.set({ notice: { kind: "error", text: this.problem } });
    const { epoch } = this;
    const messageId = this.newId("u");
    this.set({
      messages: [...this.state.messages, { id: messageId, role: "user", text }],
      pending: { kind: "question", messageId, text },
      notice: null,
      ...(sample === undefined ? { prompt: "" } : {}),
    });
    try {
      let result = await this.turn(text, epoch).catch((e: unknown) => {
        if (!(e instanceof AssistantSessionLostError) || epoch !== this.epoch) throw e;
        return "lost" as const;
      });
      const renewed = result === "lost";
      if (result === "lost") {
        this.closeSession();
        result = await this.turn(text, epoch);
      }
      if (epoch !== this.epoch || !result) return;
      this.set({
        messages: [...this.state.messages, { id: this.newId("a"), role: "assistant", text: result.reply, suggestion: result.suggestion }],
        pending: null,
        notice: renewed
          ? { kind: "info", text: "The Live session had ended, so a new one was started. The Assistant does not remember the earlier questions." }
          : null,
      });
      this.log.push("api", "assistant:turn", { mode: result.mode, hasSuggestion: Boolean(result.suggestion) });
      if (result.sessionLost) this.closeSession();
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (e instanceof AssistantSessionLostError) this.closeSession();
      this.set({ pending: null, notice: { kind: "error", text: errorText(e) } });
      this.returnQuestion(messageId, text);
    }
  }

  /** One question. Returns null when the page was reset or uses another API by now. */
  private async turn(prompt: string, epoch: number): Promise<AssistantTurnResult | null> {
    const { client } = this;
    let session = this.state.liveSessionId;
    if (!session) {
      const started = await client.startSession();
      session = started.sessionId;
      if (epoch !== this.epoch) {
        void client.endSession(session);
        return null;
      }
      if (started.mode === "live") {
        this.set({ liveSessionId: session });
        this.log.push("api", "assistant:session-started", { sessionId: session, reportId: started.reportId });
      }
    }
    const { chunks, report } = this.state;
    return client.sendTurn({ session, prompt, transcript: chunks.map((c) => c.text).join(" "), report });
  }

  /** Moves a question without an answer from the chat to the question box, unless something new was typed there. */
  private returnQuestion(messageId: string, text: string): void {
    if (this.state.prompt.trim()) return;
    this.set({ prompt: text, messages: this.state.messages.filter((m) => m.id !== messageId) });
  }
}
