import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exchangeUserToken, TOKEN_EXCHANGE_GRANT_TYPE, USER_ID_TOKEN_TYPE } from "../iframe/src/tokenExchange.ts";
import { runServerOnlyDerive } from "../server-only-derive/src/derive.ts";
import { runDeriveInBrowser, DERIVE_CASES } from "../src/demos/serverDerive.ts";
import {
  envelope,
  readEnvelope,
  EMBED_VERSION,
  HOST_MESSAGE_TYPES,
  WIDGET_MESSAGE_TYPES,
} from "../src/demos/embedProtocol.ts";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function recorder(respond: (url: string) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
    let body: unknown = init?.body;
    try {
      body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    } catch {
      /* keep raw */
    }
    calls.push({ url, method: init?.method ?? "GET", headers, body });
    const r = respond(url);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

const liveApi = (url: string) => {
  if (url.includes("/Token/user-exchange")) return { status: 200, body: { access_token: "jwt-1", token_type: "Bearer", expires_in: 900 } };
  if (url.includes("/StructuredReport/Derive"))
    return { status: 200, body: { kind: "impression", itemType: "Impression", text: "1. No acute abnormality.", sourceItemIds: [] } };
  if (url.includes("/StructuredReport/StructuredReportItem")) return { status: 200, body: { itemID: "item-1", itemType: "Impression" } };
  if (url.includes("/StructuredReport/Items")) return { status: 404, body: { title: "Not Found" } };
  return { status: 201, body: { reportID: "r-1" } };
};

test("token exchange: Authorization PAT header, RFC 8693 grant_type and subject_token", async () => {
  const { calls, fetchImpl } = recorder(liveApi);
  const result = await exchangeUserToken({
    apiBaseUrl: "https://api.hartren.com/api/",
    pat: "synthetic-pat",
    externalUserId: "user-example-001",
    scopes: ["reporting"],
    fetchImpl,
  });
  assert.equal(result.accessToken, "jwt-1");
  assert.equal(calls.length, 1);
  const c = calls[0]!;
  assert.equal(c.method, "POST");
  assert.equal(c.url, "https://api.hartren.com/api/Token/user-exchange");
  assert.equal(c.headers["authorization"], "PAT synthetic-pat");
  assert.equal(c.headers["content-type"], "application/json");
  assert.deepEqual(c.body, {
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: "user-example-001",
    subject_token_type: "urn:hartren:params:oauth:token-type:user-id",
    scope: "reporting",
  });
  assert.equal(TOKEN_EXCHANGE_GRANT_TYPE, "urn:ietf:params:oauth:grant-type:token-exchange");
  assert.equal(USER_ID_TOKEN_TYPE, "urn:hartren:params:oauth:token-type:user-id");
  assert.equal(JSON.stringify(c.body).includes("synthetic-pat"), false, "PAT is never in the body");
});

test("server-only derive (Node): records via POST /StructuredReport/StructuredReportItem and reads Derive text", async () => {
  const { calls, fetchImpl } = recorder(liveApi);
  const out = await runServerOnlyDerive({
    apiBaseUrl: "https://api.hartren.com/api",
    pat: "synthetic-pat",
    externalUserId: "user-example-001",
    sessionId: "session-1",
    kind: "impression",
    findings: ["Lungs are clear."],
    shouldRecord: () => true,
    fetchImpl,
  });
  assert.equal(out.recorded, true);
  assert.equal(out.derived.itemText, "1. No acute abnormality.");
  assert.equal(calls[0]!.headers["authorization"], "PAT synthetic-pat");
  assert.equal((calls[0]!.body as Record<string, unknown>)["subject_token"], "user-example-001");
  const item = [...calls].reverse().find((c) => c.url.includes("/StructuredReport/StructuredReportItem"));
  assert.ok(item, "records the derived item on StructuredReportItem");
  assert.equal(new URL(item.url).searchParams.get("session"), "session-1");
  assert.equal(new URL(item.url).searchParams.get("structuredReportId"), "r-1");
  assert.deepEqual(item.body, { itemType: "Impression", itemText: "1. No acute abnormality." });
  assert.equal(calls.some((c) => /\/StructuredReport\/Items(\?|$)/.test(c.url)), false);
  for (const c of calls.slice(1)) assert.equal(c.headers["authorization"], "Bearer jwt-1");
});

test("server-only derive (browser runner): mock trace uses the real item route and token exchange body", async () => {
  const c = DERIVE_CASES[0]!;
  const r = await runDeriveInBrowser({
    apiBaseUrl: "",
    kind: "impression",
    dictation: c.dictation,
    measurements: c.measurements,
    record: true,
    live: false,
  });
  assert.equal(r.recorded, true);
  assert.match(r.derived.itemText, /14\.2 mm/);
  const paths = r.trace.map((t) => new URL(t.url).pathname);
  assert.deepEqual(paths, [
    "/api/Token/user-exchange",
    "/api/StructuredReport",
    "/api/StructuredReport/StructuredReportItem",
    "/api/StructuredReport/StructuredReportItem",
    "/api/StructuredReport/Derive",
    "/api/StructuredReport/StructuredReportItem",
  ]);
  assert.deepEqual(r.trace[0]!.request, {
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: "demo-radiologist-1",
    subject_token_type: "urn:hartren:params:oauth:token-type:user-id",
    scope: "reporting",
  });
});

test("server-only derive (browser runner, live): item writes go to StructuredReportItem", async () => {
  const { calls, fetchImpl } = recorder(liveApi);
  const c = DERIVE_CASES[1]!;
  await runDeriveInBrowser({
    apiBaseUrl: "https://api.hartren.com",
    kind: "recommendation",
    dictation: c.dictation,
    measurements: c.measurements,
    record: true,
    live: true,
    token: "user-jwt",
    fetchImpl,
  });
  assert.equal(calls.filter((x) => x.url.includes("/StructuredReport/StructuredReportItem")).length, 3);
  assert.equal(calls.some((x) => /\/StructuredReport\/Items(\?|$)/.test(x.url)), false);
});

const ORIGIN = "https://demos.example.org";
const msg = (data: unknown, origin = ORIGIN) => ({ origin, data }) as MessageEvent;

test("embed protocol: SDK message types and directions", () => {
  assert.deepEqual([...HOST_MESSAGE_TYPES], ["context.set", "measurements.changed"]);
  assert.deepEqual(
    [...WIDGET_MESSAGE_TYPES],
    ["ready", "report.drafted", "report.updated", "report.signed", "auth.required", "measurement.focus", "error"]
  );

  const ready = envelope("ready", { version: EMBED_VERSION });
  assert.deepEqual(ready, { source: "hartren-reporting", version: 1, type: "ready", payload: { version: 1 } });
  assert.equal(readEnvelope(msg(ready), ORIGIN, "from-frame")?.type, "ready");
  // A frame message is not a host message, and vice versa.
  assert.equal(readEnvelope(msg(ready), ORIGIN, "from-host"), null);
  assert.equal(readEnvelope(msg(envelope("context.set", { study: null })), ORIGIN, "from-frame"), null);
  assert.equal(readEnvelope(msg(envelope("context.set", { study: null })), ORIGIN, "from-host")?.type, "context.set");

  for (const type of ["report.drafted", "report.updated", "report.signed"] as const) {
    assert.equal(readEnvelope(msg(envelope(type, { reportId: "r-1" })), ORIGIN, "from-frame")?.type, type);
    assert.equal(readEnvelope(msg(envelope(type, {})), ORIGIN, "from-frame"), null);
  }
  assert.equal(readEnvelope(msg(envelope("auth.required", {})), ORIGIN, "from-frame")?.type, "auth.required");
  assert.equal(readEnvelope(msg(envelope("measurement.focus", { measurementId: "m-1" })), ORIGIN, "from-frame")?.type, "measurement.focus");
  assert.equal(readEnvelope(msg(envelope("measurement.focus", { id: "m-1" })), ORIGIN, "from-frame"), null);
  assert.equal(readEnvelope(msg(envelope("error", { code: "invalid_context", message: "Bad study" })), ORIGIN, "from-frame")?.type, "error");
  assert.equal(readEnvelope(msg(envelope("ready", { version: 2 })), ORIGIN, "from-frame"), null);
});

test("embed protocol: old handshake and unknown messages are ignored; origin and version checked", () => {
  for (const type of ["guest.ready", "launch.ack", "highlight", "annotation.remove"]) {
    const old = { source: "hartren-reporting", version: 1, type, payload: {} };
    assert.equal(readEnvelope(msg(old), ORIGIN, "from-frame"), null, type);
    assert.equal(readEnvelope(msg(old), ORIGIN, "from-host"), null, type);
  }
  const ready = envelope("ready", { version: 1 });
  assert.equal(readEnvelope(msg(ready, "https://evil.example.org"), ORIGIN, "from-frame"), null);
  assert.equal(readEnvelope(msg({ ...ready, version: 2 }), ORIGIN, "from-frame"), null);
  assert.equal(readEnvelope(msg({ ...ready, source: "other" }), ORIGIN, "from-frame"), null);
  assert.equal(readEnvelope(msg(null), ORIGIN, "from-frame"), null);
  // Demo-only live-mode bridge keeps working, each only in its own direction.
  assert.equal(readEnvelope(msg(envelope("demo.api.config", { mode: "mock" })), ORIGIN, "from-host")?.type, "demo.api.config");
  assert.equal(readEnvelope(msg(envelope("demo.api.trace", { name: "x" })), ORIGIN, "from-frame")?.type, "demo.api.trace");
});

test("embed protocol: iframe demo source uses the SDK messages, not the old handshake", () => {
  for (const f of ["src/demos/IframeDemo.tsx", "src/demos/EmbedReporting.tsx", "src/demos/embedProtocol.ts", "README.md"]) {
    const text = readFileSync(new URL("../" + f, import.meta.url), "utf8");
    assert.equal(/guest\.ready|launch\.ack/.test(text), false, f);
  }
  const guest = readFileSync(new URL("../src/demos/EmbedReporting.tsx", import.meta.url), "utf8");
  for (const type of ["ready", "report.drafted", "report.updated", "report.signed", "auth.required", "measurement.focus", "error"]) {
    assert.ok(guest.includes('envelope("' + type + '"'), "frame sends " + type);
  }
});
