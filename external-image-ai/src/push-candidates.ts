/**
 * Headless push example: a vendor backend sends external image-AI candidates to Hartren.
 *
 *   POST {HARTREN_API_URL}/external-ai/candidates
 *   Authorization: Bearer {HARTREN_INGEST_TOKEN}      (a key scoped to external-ai:ingest)
 *   Idempotency-Key: <payload idempotencyKey>
 *
 * The tenant comes from the key. Every candidate is stored as "pending" for a reviewer.
 * The token is read from the environment and never printed.
 *
 * Research demonstration. Not for diagnosis or clinical use.
 */
import { readFile } from "node:fs/promises";
import { parseExternalAiJson, RESEARCH_DISCLAIMER } from "../../src/externalAi/externalAiModel.ts";

export interface PushOptions {
  readonly apiUrl: string;
  readonly token: string;
  readonly payload: unknown;
  readonly fetchImpl?: typeof fetch;
}

export interface PushOutcome {
  readonly status: number;
  readonly batchId: string;
  readonly deduplicated: boolean;
  readonly states: string[];
}

/** Normalize HARTREN_API_URL so both "https://host" and "https://host/api" work. */
export function candidatesUrl(apiUrl: string): string {
  let base = apiUrl.trim().replace(/\/+$/, "");
  if (!/\/api$/i.test(base)) base += "/api";
  return base + "/external-ai/candidates";
}

export async function pushCandidates(options: PushOptions): Promise<PushOutcome> {
  const batch = parseExternalAiJson(options.payload);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const res = await fetchFn(candidatesUrl(options.apiUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: "Bearer " + options.token,
      ...(batch.idempotencyKey ? { "Idempotency-Key": batch.idempotencyKey } : {}),
    },
    body: JSON.stringify(options.payload),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error("POST /api/external-ai/candidates failed with HTTP " + res.status + (text ? ": " + text.slice(0, 200) : ""));
  }
  const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  const stored = Array.isArray(body.candidates) ? (body.candidates as Record<string, unknown>[]) : [];
  return {
    status: res.status,
    batchId: typeof body.batchId === "string" ? body.batchId : "",
    deduplicated: body.deduplicated === true,
    states: stored.map((c) => {
      const review = c.review && typeof c.review === "object" ? (c.review as Record<string, unknown>) : {};
      return typeof review.state === "string" ? review.state : "pending";
    }),
  };
}

/** Fake intake API for --mock. Like the real one, it forces pending and dedupes by Idempotency-Key. */
export function createMockIntakeFetch(): typeof fetch {
  const seen = new Map<string, Record<string, unknown>>();
  let seq = 0;
  return async (input, init) => {
    const url = String(input);
    if (!url.endsWith("/external-ai/candidates")) return new Response("Not found", { status: 404 });
    const headers = new Headers(init?.headers);
    if (!/^Bearer \S+/.test(headers.get("Authorization") ?? "")) return new Response("Unauthorized", { status: 401 });
    const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const key = headers.get("Idempotency-Key") ?? String(payload.idempotencyKey ?? "");
    const existing = key ? seen.get(key) : undefined;
    if (existing) {
      return Response.json({ ...existing, deduplicated: true });
    }
    seq += 1;
    const candidates = (Array.isArray(payload.candidates) ? (payload.candidates as Record<string, unknown>[]) : []).map((c) => ({
      ...c,
      review: { state: "pending" },
    }));
    const response = {
      batchId: "batch-synthetic-" + seq,
      studyInstanceUid: payload.studyInstanceUid,
      schemaVersion: payload.schemaVersion,
      idempotencyKey: key || undefined,
      deduplicated: false,
      candidates,
    };
    if (key) seen.set(key, response);
    return Response.json(response);
  };
}

const isMain = process.argv[1]?.endsWith("push-candidates.ts");
if (isMain) {
  const useMock = process.argv.includes("--mock");
  const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const apiUrl = useMock ? "https://api.example.hartren.com/api" : (process.env.HARTREN_API_URL ?? "");
  const token = useMock ? "synthetic-ingest-token" : (process.env.HARTREN_INGEST_TOKEN ?? "");
  if (!apiUrl || !token) {
    console.error("Set HARTREN_API_URL and HARTREN_INGEST_TOKEN, or run with --mock.");
    process.exit(1);
  }
  const inputs = files.length
    ? files
    : [new URL("../samples/candidates-prior.json", import.meta.url), new URL("../samples/candidates-current.json", import.meta.url)];
  const fetchImpl = useMock ? createMockIntakeFetch() : undefined;
  console.log(RESEARCH_DISCLAIMER);
  for (const file of inputs) {
    const payload = JSON.parse(await readFile(file, "utf8")) as unknown;
    const batch = parseExternalAiJson(payload);
    const outcome = await pushCandidates({ apiUrl, token, payload, fetchImpl });
    // Push the same batch again to show idempotent retries.
    const retry = await pushCandidates({ apiUrl, token, payload, fetchImpl });
    console.log(
      batch.timepoint + ": HTTP " + outcome.status + ", batch " + outcome.batchId + ", " + outcome.states.length +
        " candidates [" + outcome.states.join(", ") + "], retry deduplicated=" + retry.deduplicated
    );
    for (const c of batch.candidates) {
      console.log("  " + c.candidateId + " (" + c.trackingId + ") model " + c.provenance.modelName + " " + c.provenance.modelVersion);
    }
  }
}
