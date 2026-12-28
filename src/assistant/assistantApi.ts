import { normalizeApiBaseUrl } from "../config.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";
import type { HttpTraceListener } from "../reporting/liveReportingApi.ts";
import { serverReason } from "../shared/serverReason.ts";
import {
  MOCK_AUDIO_TEXT,
  runMockAssistantTurn,
  type AssistantReportState,
  type AssistantSuggestion,
} from "./assistantModel.ts";

export interface AssistantTurnResult {
  readonly mode: "mock" | "live";
  readonly reply: string;
  readonly suggestion?: AssistantSuggestion;
  /** True when the session cannot be used for the next turn. */
  readonly sessionLost?: boolean;
}

/** The session expired or cannot continue. Start a new one and send the question again. */
export class AssistantSessionLostError extends ReportingApiError {}

export interface TranscriptionResult {
  readonly mode: "mock" | "live";
  readonly text: string;
  readonly fileName: string;
}

export interface AssistantClient {
  sendTurn(input: {
    session: string;
    prompt: string;
    transcript: string;
    report: AssistantReportState;
  }): Promise<AssistantTurnResult>;
  updateContext(input: { session: string; kind: string }): Promise<{ mode: "mock" | "live"; ok: boolean }>;
  /** Starts an Assistant session (POST /api/sessions). Mock mode returns a fixed demo session id. */
  startSession(clientId?: string): Promise<{ mode: "mock" | "live"; sessionId: string; reportId: string | null }>;
  /** Closes a session (DELETE /api/sessions/{id}). Never throws. */
  endSession(sessionId: string): Promise<void>;
  transcribeFile(file: File): Promise<TranscriptionResult>;
}

/** Formats that POST /api/speech/filetranscription accepts. */
const AUDIO_EXTENSIONS = ["mp3", "mp4", "mp2", "aac", "wav", "flac", "pcm", "m4a", "ogg", "opus", "webm"];
const AUDIO_CONTAINERS = ["video/webm", "video/mp4", "application/ogg"];
export const AUDIO_ACCEPT = "audio/*," + AUDIO_EXTENSIONS.map((e) => "." + e).join(",");

/** Why this file cannot be transcribed, or null. */
export function audioFileProblem(file: Pick<File, "name" | "size" | "type">): string | null {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? "";
  if (!AUDIO_EXTENSIONS.includes(extension) && !file.type.startsWith("audio/") && !AUDIO_CONTAINERS.includes(file.type)) {
    return '"' + file.name + '" is not a supported audio file. Use one of: ' + AUDIO_EXTENSIONS.join(", ") + ".";
  }
  return file.size === 0 ? '"' + file.name + '" is empty.' : null;
}

export class MockAssistantApi implements AssistantClient {
  async sendTurn(input: {
    session: string;
    prompt: string;
    transcript: string;
    report: AssistantReportState;
  }): Promise<AssistantTurnResult> {
    await new Promise((r) => setTimeout(r, 90));
    const res = runMockAssistantTurn(input.prompt, input.transcript, input.report);
    return { mode: "mock", ...res };
  }

  async updateContext() {
    return { mode: "mock" as const, ok: true };
  }

  async startSession() {
    return { mode: "mock" as const, sessionId: "demo-session-chest-ct", reportId: null };
  }

  async endSession() {}

  async transcribeFile(file: File): Promise<TranscriptionResult> {
    await new Promise((r) => setTimeout(r, 120));
    return {
      mode: "mock",
      fileName: file.name,
      text: "Transcribed from " + file.name + ": " + MOCK_AUDIO_TEXT,
    };
  }
}

/**
 * Reads the reply from a POST /api/Assistant response. The documented shape is
 * { functions, assistantMessages: string[], refreshContext, errorCode, previousUserPrompt }.
 */
export function extractAssistantReply(parsed: unknown): string {
  if (typeof parsed === "string") {
    const trimmed = parsed.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return extractAssistantReply(JSON.parse(trimmed));
      } catch {
        return parsed;
      }
    }
    return parsed;
  }
  if (!parsed || typeof parsed !== "object") return "";
  const d = parsed as Record<string, unknown>;
  if (Array.isArray(d.assistantMessages)) {
    const joined = d.assistantMessages.filter((m): m is string => typeof m === "string" && m.trim() !== "").join("\n\n");
    if (joined) return joined;
  }
  for (const key of ["response", "text", "message"]) {
    if (typeof d[key] === "string" && (d[key] as string).trim()) return d[key] as string;
  }
  return "";
}

interface FunctionCall {
  readonly id: string;
  readonly name: string;
}

/** The report functions that the Assistant asks the page to run. */
function functionCalls(parsed: unknown): FunctionCall[] {
  const list = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).functions : null;
  if (!Array.isArray(list)) return [];
  return list
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
    .map((f) => ({ id: String(f.id ?? ""), name: String(f.name ?? "") }));
}

const LOST_SESSION = /session is not valid or is no longer active/i;
const ERROR_CODES: Readonly<Record<string, string>> = {
  ChatCompletionFailed: "The AI service could not answer. Please try again.",
  ContentFiltered: "The question was blocked by the content filter.",
  PromptSanitizationFailed: "The question could not be processed.",
};
/** How often one question may ask the page to run functions. */
const MAX_FUNCTION_ROUNDS = 5;

export interface LiveAssistantOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: HttpTraceListener;
}

export class LiveAssistantApi implements AssistantClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;

  constructor(opts: LiveAssistantOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    if (!/^https?:\/\/[^\s/]+/i.test(this.baseUrl)) {
      throw new ReportingApiError(0, "The API base URL must start with http:// or https://.");
    }
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  /** Sends one request, traces it, and returns the parsed body. Throws with the server's reason. */
  private async call(
    method: "POST" | "DELETE",
    path: string,
    text: { readonly failed: string; readonly unreachable: string },
    payload?: { readonly json: unknown } | { readonly form: FormData; readonly logAs: unknown }
  ): Promise<{ status: number; parsed: unknown }> {
    const started = performance.now();
    const url = this.baseUrl + path;
    const request = payload && ("json" in payload ? payload.json : payload.logAs);
    const trace = (status: number, response: unknown) =>
      this.onTrace?.({ method, path, url, status, ms: Math.round(performance.now() - started), request, response });
    const headers: Record<string, string> = { Accept: "application/json", Authorization: "Bearer " + this.token };
    if (payload && "json" in payload) headers["Content-Type"] = "application/json";
    let res: Response;
    let raw: string;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: payload && ("json" in payload ? JSON.stringify(payload.json) : payload.form),
        // Lets the request finish when the page is closed.
        ...(method === "DELETE" ? { keepalive: true } : {}),
      });
      raw = await res.text();
    } catch {
      trace(0, { error: "network" });
      throw new ReportingApiError(0, text.unreachable);
    }
    let parsed: unknown = raw;
    try {
      parsed = raw ? JSON.parse(raw) : "";
    } catch {
      // plain text response is allowed by the OpenAPI spec
    }
    trace(res.status, parsed);
    if (!res.ok) {
      const reason = serverReason(parsed);
      throw new ReportingApiError(res.status, text.failed + " returned HTTP " + res.status + (reason ? ": " + reason : "."));
    }
    return { status: res.status, parsed };
  }

  async sendTurn(input: {
    session: string;
    prompt: string;
    transcript: string;
    report: AssistantReportState;
  }): Promise<AssistantTurnResult> {
    const context = JSON.stringify({ transcript: input.transcript, report: input.report });
    let turn: { type: "user" | "tool"; prompt: string; tools: { toolId: string; result: string }[] } = {
      type: "user",
      prompt: input.prompt,
      // Required by the API, also when there are no results to send.
      tools: [],
    };
    const replies: string[] = [];
    const requested = new Set<string>();
    let sessionLost = false;
    for (let round = 0; ; round += 1) {
      const { status, parsed } = await this.call(
        "POST",
        "/Assistant",
        { failed: "Hartren Assistant API", unreachable: "Could not reach the Hartren Assistant API (network or CORS error)." },
        { json: { session: input.session, ...turn, context, speechToText: false } }
      );
      this.throwIfFailed(status, parsed);
      const calls = functionCalls(parsed);
      const reply = extractAssistantReply(parsed);
      if (reply) replies.push(reply);
      if (calls.length === 0) break;
      for (const call of calls) requested.add(call.name || "unknown");
      if (round >= MAX_FUNCTION_ROUNDS || calls.some((call) => !call.id)) {
        // The API waits for an answer that this page cannot give.
        sessionLost = true;
        break;
      }
      // This page does not run report functions. Say so, otherwise the Assistant thinks that they worked.
      turn = {
        type: "tool",
        prompt: "",
        tools: calls.map((call) => ({ toolId: call.id, result: "Not supported by this demo. The report was not changed." })),
      };
    }
    if (requested.size > 0) {
      replies.push(
        "The Assistant asked to change the report (" + [...requested].join(", ") + "). This demo does not run report functions, so the report was not changed."
      );
    }
    return { mode: "live", reply: replies.join("\n\n") || "(The Assistant returned no message text.)", ...(sessionLost ? { sessionLost } : {}) };
  }

  /** The API reports some failures with HTTP 200. */
  private throwIfFailed(status: number, parsed: unknown): void {
    if (!parsed || typeof parsed !== "object") return;
    const { errorCode, assistantMessages } = parsed as Record<string, unknown>;
    if (Array.isArray(assistantMessages) && assistantMessages.some((m) => typeof m === "string" && LOST_SESSION.test(m))) {
      throw new AssistantSessionLostError(status, "The Assistant session is no longer active.");
    }
    // Real errors are names. Some successful responses have the number 0.
    if (typeof errorCode !== "string" || !errorCode || /^(?:0|none)$/i.test(errorCode)) return;
    if (errorCode === "ToolMessagesMissing") throw new AssistantSessionLostError(status, "The Assistant session cannot continue.");
    throw new ReportingApiError(status, ERROR_CODES[errorCode] ?? "The Assistant could not answer (" + errorCode + ").");
  }

  /** POST /api/sessions: starts an Assistant session and returns its sessionId (and reportId). */
  async startSession(clientId = "sdk-examples-assistant"): Promise<{ mode: "mock" | "live"; sessionId: string; reportId: string | null }> {
    const { status, parsed } = await this.call(
      "POST",
      "/sessions",
      { failed: "Starting an Assistant session", unreachable: "Could not reach /api/sessions (network or CORS error)." },
      { json: { clientId } }
    );
    const d = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
    const meta = (d.session && typeof d.session === "object" ? d.session : {}) as Record<string, unknown>;
    const sessionId = typeof d.sessionId === "string" && d.sessionId ? d.sessionId : typeof meta.sessionId === "string" ? meta.sessionId : "";
    if (!sessionId) throw new ReportingApiError(status, "POST /api/sessions did not return a sessionId.");
    return { mode: "live", sessionId, reportId: typeof d.reportId === "string" ? d.reportId : null };
  }

  async endSession(sessionId: string): Promise<void> {
    try {
      await this.call("DELETE", "/sessions/" + encodeURIComponent(sessionId), {
        failed: "Closing the Assistant session",
        unreachable: "Could not reach /api/sessions.",
      });
    } catch {
      // The session then expires by itself. The failed request is in the event log.
    }
  }

  async updateContext(input: { session: string; kind: string }) {
    await this.call(
      "POST",
      "/Assistant/Context",
      { failed: "Assistant context update", unreachable: "Could not reach /api/Assistant/Context." },
      { json: input }
    );
    return { mode: "live" as const, ok: true };
  }

  async transcribeFile(file: File): Promise<TranscriptionResult> {
    const form = new FormData();
    form.append("audioFile", file);
    const { status, parsed } = await this.call(
      "POST",
      "/speech/filetranscription",
      { failed: "Audio transcription", unreachable: "Could not reach /api/speech/filetranscription." },
      { form, logAs: { audioFile: file.name } }
    );
    const d = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
    const transcript = [parsed, d.text, d.transcript].find((t): t is string => typeof t === "string" && t.trim() !== "");
    if (!transcript) throw new ReportingApiError(status, 'No speech was found in "' + file.name + '".');
    return { mode: "live", fileName: file.name, text: transcript.trim() };
  }
}
