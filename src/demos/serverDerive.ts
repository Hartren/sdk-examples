/**
 * Browser runner for the server-only Derive flow. Builds the same request sequence the Node
 * script uses (token exchange -> create report -> add findings -> Derive -> optional StructuredReportItem) and, in mock mode,
 * answers it with an in-process fake server so the request/response pairs can be inspected.
 */
import { liveConfigProblem, normalizeApiBaseUrl } from "../config.ts";

export type DeriveKind = "impression" | "recommendation" | "friendlySummary";

export interface DeriveCase {
  readonly id: string;
  readonly name: string;
  readonly dictation: string;
  readonly measurements: readonly string[];
}

export const DERIVE_CASES: readonly DeriveCase[] = [
  {
    id: "chest-ct",
    name: "Chest CT · pulmonary nodule",
    dictation:
      "Lungs are clear apart from a solid nodule in the right upper lobe. No pleural effusion. Mediastinum is unremarkable.",
    measurements: ["14.2 mm right upper lobe pulmonary nodule on slice 12"],
  },
  {
    id: "brain-mri",
    name: "Brain MRI · frontal lesion",
    dictation: "No acute infarct or hemorrhage. Ventricles are normal in size. Focal T2 hyperintensity in the left frontal white matter.",
    measurements: ["9.8 mm left frontal lobe T2 hyperintense lesion on slice 13"],
  },
  {
    id: "chest-xr",
    name: "Chest X-Ray · normal",
    dictation: "Heart size is normal. Lungs are clear. No pleural effusion or pneumothorax.",
    measurements: [],
  },
];

export interface HttpTrace {
  readonly step: string;
  readonly method: "POST";
  readonly url: string;
  readonly request: unknown;
  readonly status: number;
  readonly response: unknown;
}

export interface DeriveRunResult {
  readonly reportId: string;
  readonly derived: { itemType: string; itemText: string };
  readonly recorded: boolean;
  readonly trace: readonly HttpTrace[];
}

/** Session used until the user enters their own. */
export const DEMO_SESSION = "session-demo-1";

/** A failed run. Keeps what was done before the failure, so the page can still show it. */
export class DeriveRunError extends Error {
  readonly result: DeriveRunResult;
  constructor(message: string, result: DeriveRunResult) {
    super(message);
    this.name = "DeriveRunError";
    this.result = result;
  }
}

const sentence = (s: string) => s[0].toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".");

/**
 * Mock stand-in for the model behind Derive. It only repeats the findings and never decides whether
 * they are normal, so it cannot contradict them. The real API writes the text with a model.
 */
export function synthesizeDerived(kind: DeriveKind, findings: readonly string[]): { itemType: string; itemText: string } {
  const lines = findings
    .flatMap((f) => f.split(/(?<=[.!?])\s+|\n+/))
    .map((s) => s.trim().replace(/^(findings?|impression|recommendations?)\s*:\s*/i, ""))
    .filter(Boolean)
    .map(sentence);
  if (kind === "recommendation") {
    const dictated = lines.filter((l) => /\brecommend/i.test(l));
    return {
      itemType: "Recommendation",
      itemText: dictated.length ? dictated.join(" ") : "Correlate clinically. The radiologist decides whether follow-up imaging is needed.",
    };
  }
  if (kind === "friendlySummary") {
    // The API stores a friendly summary as item type "Summary".
    return { itemType: "Summary", itemText: "Your scan report says: " + lines.join(" ") + " Your doctor will go through the results with you." };
  }
  return { itemType: "Impression", itemText: lines.map((l, i) => i + 1 + ". " + l).join("\n") };
}

export interface DeriveRunOptions {
  readonly apiBaseUrl: string;
  readonly kind: DeriveKind;
  readonly dictation: string;
  readonly measurements: readonly string[];
  readonly record: boolean;
  readonly live: boolean;
  readonly token?: string;
  /** Reporting session that owns the new report. */
  readonly session?: string;
  /** Aborting stops the run before its next request. */
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
}

/** In-browser fake server. Like the API, Derive reads the stored findings and answers 400 without any. */
function createMockFetch(): typeof fetch {
  const items: { itemID: string; itemType: string; itemText: string }[] = [];
  return async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/Token/user-exchange")) return json({ access_token: "demo-jwt", expires_in: 900, token_type: "Bearer" });
    if (url.includes("/StructuredReport/StructuredReportItem")) {
      const item = { ...body, itemID: "item-" + (items.length + 1), itemType: body.itemType, itemText: body.itemText };
      items.push(item);
      return json(item);
    }
    if (url.includes("/StructuredReport/Derive")) {
      const findings = items.filter((i) => i.itemType === "Finding" && i.itemText.trim());
      if (!findings.length) return new Response("The report has no findings to derive from.", { status: 400 });
      const derived = synthesizeDerived(body.kind as DeriveKind, findings.map((f) => f.itemText));
      return json({
        kind: body.kind,
        itemType: derived.itemType,
        text: derived.itemText,
        sourceItemIds: findings.map((f) => f.itemID),
        derivedAt: new Date().toISOString(),
      });
    }
    return json({ reportID: "report-demo-1" });
  };
}

export async function runDeriveInBrowser(opts: DeriveRunOptions): Promise<DeriveRunResult> {
  const trace: HttpTrace[] = [];
  let reportId = "";
  let derived = { itemType: "", itemText: "" };
  const fail = (message: string) => new DeriveRunError(message, { reportId, derived, recorded: false, trace });

  const base = opts.live ? normalizeApiBaseUrl(opts.apiBaseUrl) : "https://api.example.hartren.com/api";
  const itemsPath = "/StructuredReport/StructuredReportItem";
  const session = (opts.session ?? DEMO_SESSION).trim();
  // Derive reads only Finding items, so each measurement is sent as its own finding.
  const findings = [
    { step: "3. Add finding: dictation", itemText: opts.dictation.trim(), source: "Dictation" },
    ...opts.measurements.map((m, i) => ({ step: "3. Add finding: measurement " + (i + 1), itemText: m.trim(), source: "User" })),
  ].filter((f) => f.itemText);

  if (opts.live) {
    const problem = liveConfigProblem({ baseUrl: base, token: opts.token ?? "" });
    if (problem) throw fail(problem + " Use Configure in the top bar.");
    // Checked here so a run that cannot succeed does not leave an empty report on the server.
    if (!session) throw fail("Enter a session ID.");
    if (!findings.length) throw fail("Enter dictation or a measurement. Derive needs at least one finding.");
  }
  const fetchFn = opts.live ? (opts.fetchImpl ?? globalThis.fetch.bind(globalThis)) : createMockFetch();

  const call = async (step: string, path: string, body: unknown, token?: string) => {
    if (opts.signal?.aborted) throw fail("The run was cancelled.");
    let res: Response;
    let text: string;
    try {
      res = await fetchFn(base + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify(body),
        signal: opts.signal,
      });
      text = await res.text();
    } catch (err) {
      trace.push({ step, method: "POST", url: base + path, request: body, status: 0, response: { error: String(err) } });
      throw fail(step + " failed: " + String(err));
    }
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* keep text */
    }
    trace.push({ step, method: "POST", url: base + path, request: body, status: res.status, response: parsed });
    if (!res.ok) throw fail(step + " failed with HTTP " + res.status + (text ? ": " + text.slice(0, 200) : ""));
    return (parsed ?? {}) as Record<string, unknown>;
  };

  let token = opts.token ?? "";
  if (!opts.live) {
    // Sent by your backend with "Authorization: PAT <server-only PAT>"; never from a browser.
    const t = await call("1. Token exchange (Authorization: PAT <server-only PAT>)", "/Token/user-exchange", {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: "demo-radiologist-1",
      subject_token_type: "urn:hartren:params:oauth:token-type:user-id",
      scope: "reporting",
    });
    token = String(t["access_token"] ?? "");
  }

  const sessionQuery = "?session=" + encodeURIComponent(session);
  const created = await call("2. Create report", "/StructuredReport" + sessionQuery, {}, token);
  if (typeof created["reportID"] !== "string" || !created["reportID"]) throw fail("Create report response has no reportID.");
  reportId = created["reportID"];
  const query = sessionQuery + "&structuredReportId=" + encodeURIComponent(reportId);

  for (const f of findings) {
    await call(f.step, itemsPath + query, { itemType: "Finding", itemText: f.itemText, source: f.source }, token);
  }

  const raw = await call("4. Derive (read-only)", "/StructuredReport/Derive" + query, { kind: opts.kind }, token);
  if (typeof raw["itemType"] !== "string" || !raw["itemType"] || typeof raw["text"] !== "string" || !raw["text"].trim()) {
    throw fail("Derive response has no itemType or text.");
  }
  derived = { itemType: raw["itemType"], itemText: raw["text"] };

  if (opts.record) await call("5. Record derived item", itemsPath + query, derived, token);
  return { reportId, derived, recorded: opts.record, trace };
}
