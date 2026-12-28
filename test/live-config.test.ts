import test from "node:test";
import assert from "node:assert/strict";
import { readConfig, normalizeApiBaseUrl, liveConfigProblem, parseMode } from "../src/config.ts";
import {
  LiveReportingApi,
  LiveHartrenClient,
  sectionsToHtml,
  htmlToSections,
  sectionForXpath,
  inlineTemplateFor,
} from "../src/reporting/liveReportingApi.ts";
import { ReportingApiError } from "../src/reporting/mockReportingApi.ts";
import { CanvasViewerAdapter } from "../src/viewer/mockViewerAdapter.ts";
import { LESIONS } from "../src/viewer/scanModel.ts";

test("config: defaults to mock with the production API base", () => {
  const cfg = readConfig({}, true);
  assert.equal(cfg.mode, "mock");
  assert.equal(cfg.baseUrl, "https://api.hartren.com/api");
  assert.equal(cfg.token, "");
  assert.equal(readConfig(undefined, true).mode, "mock");
  assert.equal(parseMode("LIVE "), "live");
  assert.equal(parseMode("something"), "mock");
});

test("config: live with base URL + token from env", () => {
  const cfg = readConfig({
    VITE_HARTREN_MODE: "live",
    VITE_HARTREN_API_URL: "https://api.example.hartren.com/",
    VITE_HARTREN_API_TOKEN: " tok-123 ",
  }, true);
  assert.deepEqual(cfg, { mode: "live", baseUrl: "https://api.example.hartren.com/api", token: "tok-123" });
  assert.equal(normalizeApiBaseUrl("https://api.hartren.com/api/"), "https://api.hartren.com/api");
});

test("config: env token is ignored when DEV is false (production build)", () => {
  const env = {
    DEV: false,
    VITE_HARTREN_MODE: "live",
    VITE_HARTREN_API_URL: "https://api.example.hartren.com/",
    VITE_HARTREN_API_TOKEN: "tok-should-not-load",
  };
  const cfg = readConfig(env, false);
  assert.equal(cfg.token, "");
  assert.equal(cfg.mode, "live");
  assert.equal(cfg.baseUrl, "https://api.example.hartren.com/api");
  // Dev keeps reading it.
  assert.equal(readConfig(env, true).token, "tok-should-not-load");
});

test("config: live mode without a token is reported as a problem", () => {
  assert.match(liveConfigProblem({ baseUrl: "https://api.hartren.com/api", token: "" }) ?? "", /bearer token/);
  assert.match(liveConfigProblem({ baseUrl: "not a url", token: "t" }) ?? "", /http/);
  assert.equal(liveConfigProblem({ baseUrl: "https://api.hartren.com/api", token: "t" }), null);
});

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeServer(handler: (call: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

test("live client: missing token fails before any request is sent", async () => {
  const { calls, fetchImpl } = fakeServer(() => ({ status: 200, body: {} }));
  const api = new LiveReportingApi({ baseUrl: "https://api.hartren.com", token: "", fetchImpl });
  await assert.rejects(api.createReport("chest-ct"), (err: unknown) => err instanceof ReportingApiError && err.status === 401);
  assert.equal(calls.length, 0);
});

test("live client: create, generate, save, prelim and sign call the real routes with the bearer token", async () => {
  const { calls, fetchImpl } = fakeServer((c) => {
    if (c.url.includes("/StructuredReport/Generate")) {
      return {
        status: 200,
        body: [
          { xpath: "//section[@data-section-name='FINDINGS']//*[@id='findings']", value: "Live findings." },
          { xpath: "//section[@data-section-name='IMPRESSION']//*[@id='impression']", value: "1. Live impression." },
        ],
      };
    }
    if (c.url.includes("/StructuredReport/StructuredReportItem")) return { status: 201, body: { itemID: "i-1" } };
    if (c.url.includes("/StructuredReport/Sign")) return { status: 200, body: { letterStatus: "signed" } };
    if (c.url.includes("/StructuredReport/Prelim")) return { status: 200, body: { letterStatus: "preliminary" } };
    if (c.url.includes("/StructuredReport/SaveDraft")) return { status: 200, body: { letterStatus: "draft" } };
    return { status: 201, body: { reportID: "rep-live-1", letterStatus: "draft" } };
  });
  const trace: { path: string; status: number }[] = [];
  const api = new LiveReportingApi({
    baseUrl: "https://api.hartren.com",
    token: "secret-token",
    session: "s-1",
    fetchImpl,
    onTrace: (e) => trace.push({ path: e.path, status: e.status }),
  });

  const created = await api.createReport("chest-ct");
  assert.equal(created.reportId, "rep-live-1");
  assert.equal(calls[0].url, "https://api.hartren.com/api/StructuredReport?session=s-1");
  assert.equal(calls[0].headers["Authorization"], "Bearer secret-token");

  const adapter = new CanvasViewerAdapter("chest-ct");
  const l = LESIONS["chest-ct"];
  adapter.addCaliper({ x: l.x - l.r, y: l.y }, { x: l.x + l.r, y: l.y });
  const generated = await api.generate(created.reportId, adapter.listAnnotations(), ["Impression: live test."]);
  assert.equal(generated.sections.findings, "Live findings.");
  assert.equal(generated.sections.impression, "1. Live impression.");
  const itemCalls = calls.filter((c) => c.url.includes("/StructuredReportItem"));
  assert.equal(itemCalls.length, 2);
  const gen = calls.find((c) => c.url.includes("/Generate"))!;
  assert.match(gen.url, /session=s-1&structuredReportId=rep-live-1/);
  const genBody = gen.body as { template?: { sections?: unknown[] }; templateId?: string };
  assert.ok(genBody.template && Array.isArray(genBody.template.sections));
  assert.equal(genBody.templateId, undefined);

  // Items already sent are not sent twice on a second Generate.
  await api.generate(created.reportId, adapter.listAnnotations(), ["Impression: live test."]);
  assert.equal(calls.filter((c) => c.url.includes("/StructuredReportItem")).length, 2);

  const saved = await api.saveDraft(created.reportId, generated.sections);
  assert.equal(saved.status, "Draft");
  const prelim = await api.prelim(created.reportId, generated.sections);
  assert.equal(prelim.status, "Preliminary");
  const signed = await api.sign(created.reportId, generated.sections);
  assert.equal(signed.status, "Signed");
  const signCall = calls.find((c) => c.url.includes("/StructuredReport/Sign"))!;
  assert.equal(signCall.url, "https://api.hartren.com/api/StructuredReport/Sign?session=s-1");
  const signBody = signCall.body as { structuredReportId: string; bodyHtml: string };
  assert.equal(signBody.structuredReportId, "rep-live-1");
  assert.match(signBody.bodyHtml, /<h3>IMPRESSION<\/h3><p>1\. Live impression\.<\/p>/);

  await assert.rejects(api.saveDraft(created.reportId, generated.sections), (e: unknown) => e instanceof ReportingApiError && e.status === 409);
  assert.ok(trace.every((t) => t.status < 300));
  assert.ok(!JSON.stringify(trace).includes("secret-token"));
});

test("live client: HTTP errors surface status and server details, and are traced", async () => {
  const { fetchImpl } = fakeServer((c) => {
    if (c.url.includes("/Sign")) return { status: 409, body: { message: "Required fields are empty.", missingFields: ["Impression"] } };
    return { status: 201, body: { reportID: "rep-2" } };
  });
  const trace: number[] = [];
  const api = new LiveReportingApi({ baseUrl: "https://api.hartren.com/api", token: "t", fetchImpl, onTrace: (e) => trace.push(e.status) });
  const r = await api.createReport("brain-mri");
  await assert.rejects(
    api.sign(r.reportId, { ...r.sections, impression: "x" }),
    (e: unknown) => e instanceof ReportingApiError && e.status === 409 && e.missingFields.includes("Impression")
  );
  assert.deepEqual(trace, [201, 409]);

  const unauthorized = fakeServer(() => ({ status: 401, body: "" }));
  const api2 = new LiveReportingApi({ baseUrl: "https://api.hartren.com", token: "bad", fetchImpl: unauthorized.fetchImpl });
  await assert.rejects(api2.createReport("chest-xr"), (e: unknown) => e instanceof ReportingApiError && e.status === 401 && /401/.test(e.detail));

  const offline: typeof fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const api3 = new LiveHartrenClient({ baseUrl: "https://api.hartren.com", token: "t", fetchImpl: offline });
  await assert.rejects(api3.createReport(), (e: unknown) => e instanceof ReportingApiError && e.status === 0 && /CORS/.test(e.detail));
});

test("live client: section HTML round trip and xpath mapping", () => {
  const sections = { indication: "Cough.", technique: "PA view.", findings: "Line 1\nLine <2>", impression: "1. Normal.", recommendation: "" };
  const back = htmlToSections(sectionsToHtml(sections));
  assert.equal(back.findings, "Line 1\nLine <2>");
  assert.equal(back.impression, "1. Normal.");
  assert.equal(sectionForXpath("//section[@data-section-name='RECOMMENDATION']"), "recommendation");
  assert.equal(sectionForXpath(null), null);
  assert.equal((inlineTemplateFor("chest-xr").sections as unknown[]).length, 5);
});
