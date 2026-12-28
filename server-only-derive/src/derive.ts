/**
 * Server-only Derive example:
 * 1. Exchange tenant PAT for a user access token (POST /api/Token/user-exchange)
 * 2. Create or open a report
 * 3. Add the findings to the report (Derive reads only what is stored on it)
 * 4. Call POST /StructuredReport/Derive (read-only)
 * 5. Host decides whether to save the derived item via POST /StructuredReport/StructuredReportItem
 */
import { exchangeUserToken } from "../../iframe/src/tokenExchange.ts";

export type DeriveKind = "impression" | "recommendation" | "friendlySummary";

export interface DerivedItem {
  readonly itemType: string;
  readonly itemText: string;
}

export interface ServerDeriveOptions {
  readonly apiBaseUrl: string;
  readonly pat: string;
  readonly externalUserId: string;
  readonly sessionId: string;
  readonly kind: DeriveKind;
  /** Findings to derive from, one per item. Send each measurement as a finding too. */
  readonly findings: readonly string[];
  readonly shouldRecord?: (derived: DerivedItem) => boolean;
  readonly fetchImpl?: typeof fetch;
}

export interface ServerDeriveOutcome {
  readonly reportId: string;
  readonly derived: DerivedItem;
  readonly recorded: boolean;
}

/** Error with the HTTP status and the reason the API gave. */
async function httpError(step: string, res: Response): Promise<Error> {
  const reason = (await res.text().catch(() => "")).slice(0, 200);
  return new Error(`${step} failed with HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
}

export async function runServerOnlyDerive(options: ServerDeriveOptions): Promise<ServerDeriveOutcome> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const base = options.apiBaseUrl.replace(/\/+$/, "");
  const findings = options.findings.map((f) => f.trim()).filter(Boolean);
  if (findings.length === 0) {
    throw new Error("Derive needs at least one finding.");
  }

  const token = await exchangeUserToken({
    apiBaseUrl: base,
    pat: options.pat,
    externalUserId: options.externalUserId,
    fetchImpl: fetchFn,
  });

  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token.accessToken}`,
  };

  // 1. Create a report in the session.
  const createRes = await fetchFn(
    `${base}/StructuredReport?session=${encodeURIComponent(options.sessionId)}`,
    { method: "POST", headers: authHeaders, body: "{}" }
  );
  if (!createRes.ok) {
    throw await httpError("Create report", createRes);
  }
  const created = (await createRes.json()) as Record<string, unknown>;
  const reportId = typeof created["reportID"] === "string" ? created["reportID"] : "";
  if (!reportId) {
    throw new Error("Create report response missing reportID.");
  }

  // 2. Add the findings. Derive reads only Finding items stored on the report.
  const query = new URLSearchParams({ session: options.sessionId, structuredReportId: reportId });
  for (const itemText of findings) {
    const findingRes = await fetchFn(`${base}/StructuredReport/StructuredReportItem?${query.toString()}`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ itemType: "Finding", itemText }),
    });
    if (!findingRes.ok) {
      throw await httpError("Adding finding", findingRes);
    }
  }

  // 3. Call POST /StructuredReport/Derive (read-only).
  const deriveRes = await fetchFn(`${base}/StructuredReport/Derive?${query.toString()}`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ kind: options.kind }),
  });
  if (!deriveRes.ok) {
    throw await httpError("Derive", deriveRes);
  }
  const rawDerived = (await deriveRes.json()) as Record<string, unknown>;
  // The API returns the derived text as "text" ({ kind, itemType, text, sourceItemIds, derivedAt }).
  const { itemType, text } = rawDerived;
  if (typeof itemType !== "string" || !itemType || typeof text !== "string" || !text.trim()) {
    throw new Error("Derive response missing itemType or text.");
  }
  const derived: DerivedItem = { itemType, itemText: text };

  // 4. Host decides whether to record the derived result as an item on the report.
  const record = options.shouldRecord ? options.shouldRecord(derived) : true;
  if (record) {
    const itemRes = await fetchFn(`${base}/StructuredReport/StructuredReportItem?${query.toString()}`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ itemType: derived.itemType, itemText: derived.itemText }),
    });
    if (!itemRes.ok) {
      throw await httpError("Recording derived item", itemRes);
    }
  }

  return { reportId, derived, recorded: record };
}

/** Fake API for --mock. Like the real one, Derive answers 400 when the report has no findings. */
function createMockFetch(): typeof fetch {
  const findings: { itemID: string; itemText: string }[] = [];
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  return async (input, init) => {
    const url = String(input);
    if (url.toLowerCase().includes("/token/user-exchange")) {
      return json({ access_token: "synthetic-jwt", expires_in: 900, token_type: "Bearer" });
    }
    if (url.includes("/StructuredReport/Derive")) {
      if (findings.length === 0) {
        return new Response("The report has no findings to derive from.", { status: 400 });
      }
      return json({
        kind: "impression",
        itemType: "Impression",
        text: findings.map((f, i) => `${i + 1}. ${f.itemText}`).join("\n"),
        sourceItemIds: findings.map((f) => f.itemID),
      });
    }
    if (url.includes("/StructuredReport/StructuredReportItem")) {
      const item = JSON.parse(String(init?.body)) as { itemType: string; itemText: string };
      const itemID = `item-${findings.length + 1}`;
      if (item.itemType === "Finding") findings.push({ itemID, itemText: item.itemText });
      return json({ ...item, itemID });
    }
    return json({ reportID: "report-synthetic-1" });
  };
}

/** Synthetic findings used when none are given on the command line. */
const SAMPLE_FINDINGS = ["Solid nodule in the right upper lobe.", "14.2 mm right upper lobe pulmonary nodule on slice 12."];

const isMain = process.argv[1]?.endsWith("derive.ts");
if (isMain) {
  const useMock = process.argv.includes("--mock");
  const findings = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const outcome = await runServerOnlyDerive({
    apiBaseUrl: useMock ? "https://api.example.hartren.com/api" : (process.env.HARTREN_API_URL ?? ""),
    pat: useMock ? "synthetic-pat" : (process.env.HARTREN_PAT ?? ""),
    externalUserId: useMock ? "demo-radiologist-1" : (process.env.HARTREN_USER_ID ?? "demo-radiologist-1"),
    sessionId: useMock ? "session-synthetic-1" : (process.env.HARTREN_SESSION_ID ?? ""),
    kind: "impression",
    findings: findings.length > 0 ? findings : SAMPLE_FINDINGS,
    fetchImpl: useMock ? createMockFetch() : undefined,
  });
  console.log("server-only-derive ok:", outcome);
}
