/**
 * External image-AI intake client: built-in mock (default) and Live Hartren API.
 *
 * Routes (base URL ends in /api):
 *   POST /api/external-ai/candidates          JSON batch, Idempotency-Key header
 *   POST /api/external-ai/candidates/upload   multipart .json file
 *   GET  /api/external-ai/candidates?studyInstanceUid=<uid>
 *   GET  /api/StructuredReport/{reportId}/review-audit?format=json|csv
 *
 * The tenant is always taken from the token. A vendor backend uses a key scoped to
 * external-ai:ingest (see external-image-ai/src/push-candidates.ts).
 */
import { normalizeApiBaseUrl } from "../config.ts";
import { parseExternalAiJson, type ExternalAiCandidate, type IntakeBatch } from "./externalAiModel.ts";

export interface IntakeResult {
  readonly mode: "mock" | "live";
  readonly batchId: string;
  readonly studyInstanceUid: string;
  readonly deduplicated: boolean;
  readonly candidates: ExternalAiCandidate[];
}

export interface ExternalAiIntakeClient {
  submit(payload: unknown): Promise<IntakeResult>;
  upload(studyInstanceUid: string, file: Blob, fileName: string, idempotencyKey?: string): Promise<IntakeResult>;
  load(studyInstanceUid: string): Promise<{ mode: "mock" | "live"; candidates: ExternalAiCandidate[] }>;
}

export class ExternalAiApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function storedCandidates(raw: unknown, batch: IntakeBatch | null): ExternalAiCandidate[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).candidates)
    ? ((raw as Record<string, unknown>).candidates as unknown[])
    : [];
  // Re-normalize through the payload parser so every stored candidate is shown as the API stored it.
  const study = batch?.studyInstanceUid ?? String((raw as Record<string, unknown> | null)?.studyInstanceUid ?? "unknown");
  try {
    const parsed = parseExternalAiJson({ studyInstanceUid: study, timepoint: batch?.timepoint, candidates: list });
    return parsed.candidates.map((c, i) => {
      const r = list[i] as Record<string, unknown>;
      const review = r && typeof r.review === "object" && r.review ? (r.review as Record<string, unknown>) : {};
      const state = typeof review.state === "string" ? review.state : "pending";
      return { ...c, reviewState: (["pending", "accepted", "edited", "rejected"].includes(state) ? state : "pending") as ExternalAiCandidate["reviewState"] };
    });
  } catch {
    return batch ? batch.candidates : [];
  }
}

/** In-memory intake that behaves like the API: idempotent per study and key, every candidate pending. */
export class MockExternalAiIntake implements ExternalAiIntakeClient {
  private readonly batches = new Map<string, IntakeResult>();
  private seq = 0;

  private store(batch: IntakeBatch): IntakeResult {
    const key = batch.studyInstanceUid + "|" + batch.idempotencyKey;
    const existing = batch.idempotencyKey ? this.batches.get(key) : undefined;
    if (existing) return { ...existing, deduplicated: true };
    this.seq += 1;
    const result: IntakeResult = {
      mode: "mock",
      batchId: "batch-synthetic-" + this.seq,
      studyInstanceUid: batch.studyInstanceUid,
      deduplicated: false,
      candidates: batch.candidates.map((c) => ({ ...c, reviewState: "pending" })),
    };
    if (batch.idempotencyKey) this.batches.set(key, result);
    else this.batches.set(key + "|" + this.seq, result);
    return result;
  }

  async submit(payload: unknown): Promise<IntakeResult> {
    return this.store(parseExternalAiJson(payload));
  }

  async upload(_studyInstanceUid: string, file: Blob): Promise<IntakeResult> {
    return this.store(parseExternalAiJson(await file.text()));
  }

  async load(studyInstanceUid: string): Promise<{ mode: "mock" | "live"; candidates: ExternalAiCandidate[] }> {
    const out: ExternalAiCandidate[] = [];
    for (const b of this.batches.values()) {
      if (b.studyInstanceUid === studyInstanceUid) out.push(...b.candidates);
    }
    return { mode: "mock", candidates: out };
  }
}

export interface LiveExternalAiOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: (t: { method: string; path: string; status: number; ms: number }) => void;
}

export class LiveExternalAiIntake implements ExternalAiIntakeClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: LiveExternalAiOptions["onTrace"];

  constructor(opts: LiveExternalAiOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  private async send(method: "GET" | "POST", path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<unknown> {
    const started = performance.now();
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method,
        headers: { Accept: "application/json", Authorization: "Bearer " + this.token, ...headers },
        ...(body !== undefined ? { body } : {}),
      });
    } catch {
      this.onTrace?.({ method, path, status: 0, ms: Math.round(performance.now() - started) });
      throw new ExternalAiApiError(0, "Could not reach " + path + " (network or CORS error).");
    }
    const text = await res.text();
    this.onTrace?.({ method, path, status: res.status, ms: Math.round(performance.now() - started) });
    if (!res.ok) {
      throw new ExternalAiApiError(res.status, path.split("?")[0] + " returned HTTP " + res.status + (text ? ": " + text.slice(0, 200) : "") + ".");
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }

  private result(raw: unknown, batch: IntakeBatch | null): IntakeResult {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    return {
      mode: "live",
      batchId: typeof r.batchId === "string" ? r.batchId : "",
      studyInstanceUid: typeof r.studyInstanceUid === "string" ? r.studyInstanceUid : batch?.studyInstanceUid ?? "",
      deduplicated: r.deduplicated === true,
      candidates: storedCandidates(raw, batch),
    };
  }

  async submit(payload: unknown): Promise<IntakeResult> {
    const batch = parseExternalAiJson(payload);
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    const raw = await this.send("POST", "/external-ai/candidates", body, {
      "Content-Type": "application/json",
      ...(batch.idempotencyKey ? { "Idempotency-Key": batch.idempotencyKey } : {}),
    });
    return this.result(raw, batch);
  }

  async upload(studyInstanceUid: string, file: Blob, fileName: string, idempotencyKey?: string): Promise<IntakeResult> {
    const form = new FormData();
    form.append("file", file, fileName.endsWith(".json") ? fileName : fileName + ".json");
    form.append("studyInstanceUid", studyInstanceUid);
    if (idempotencyKey) form.append("idempotencyKey", idempotencyKey);
    const raw = await this.send("POST", "/external-ai/candidates/upload", form, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {});
    return this.result(raw, null);
  }

  async load(studyInstanceUid: string): Promise<{ mode: "mock" | "live"; candidates: ExternalAiCandidate[] }> {
    const raw = await this.send("GET", "/external-ai/candidates?studyInstanceUid=" + encodeURIComponent(studyInstanceUid));
    return { mode: "live", candidates: storedCandidates(raw, null) };
  }

  /** Reviewer audit export for a report: JSON entries or a CSV file. */
  async reviewAudit(reportId: string, format: "json" | "csv"): Promise<string> {
    const started = performance.now();
    const path = "/StructuredReport/" + encodeURIComponent(reportId) + "/review-audit?format=" + format;
    const res = await this.fetchImpl(this.baseUrl + path, {
      headers: { Authorization: "Bearer " + this.token, Accept: format === "csv" ? "text/csv" : "application/json" },
    });
    this.onTrace?.({ method: "GET", path, status: res.status, ms: Math.round(performance.now() - started) });
    const text = await res.text();
    if (!res.ok) throw new ExternalAiApiError(res.status, "review-audit returned HTTP " + res.status + ".");
    return text;
  }
}
