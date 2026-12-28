import test from "node:test";
import assert from "node:assert/strict";
import { MockViewerAdapter, SYNTHETIC_CHEST_CT, SYNTHETIC_IMAGE } from "../viewer-adapter-mock/src/mockViewerAdapter.ts";
import { InlineReactHostController } from "../inline-react/src/inlineHost.ts";
import { buildFrameAncestorsHeader } from "../iframe/src/csp.ts";
import { sendMeasurements, sendStudyContext, EMBED_SOURCE, EMBED_VERSION } from "../iframe/src/frameHost.ts";
import { exchangeUserToken } from "../iframe/src/tokenExchange.ts";
import { HeadlessAssistantHost } from "../headless-host/src/headlessAssistantWidget.ts";
import { generateWithInlineTemplate, SYNTHETIC_INLINE_TEMPLATE } from "../headless-host/src/inlineGenerate.ts";
import { runServerOnlyDerive } from "../server-only-derive/src/derive.ts";

test("viewer-adapter-mock: exposes de-identified study context and observable measurements", async () => {
  const adapter = new MockViewerAdapter();
  const study = await adapter.getStudyContext();
  assert.deepEqual(study, SYNTHETIC_CHEST_CT);

  const seen: number[] = [];
  const off = adapter.subscribeMeasurements((list) => seen.push(list.length));
  adapter.setMeasurements([
    { id: "m-1", image: SYNTHETIC_IMAGE, kind: "length", label: "Nodule", value: 8.2, unit: "mm" },
  ]);
  adapter.focusMeasurement("m-1");
  adapter.focusMeasurement("unknown-id");
  off();

  assert.deepEqual(seen, [1]);
  assert.deepEqual(adapter.focusedIds, ["m-1"]);
  assert.equal((await adapter.captureImage()).type, "image/png");
});

test("inline-react: requires an access token to leave collapsed layout", async () => {
  let token: string | null = null;
  const host = new InlineReactHostController({
    apiBaseUrl: "https://api.example.hartren.com/api",
    getAccessToken: async () => token,
  });
  await host.start();
  assert.equal(await host.toggle(), false);
  assert.equal(host.getState().layout, "collapsed");

  token = "synthetic-jwt";
  assert.equal(await host.toggle(), true);
  assert.equal(host.getState().layout, "docked");
  assert.equal(await host.setLayout("expanded"), true);
  assert.equal(host.getState().layout, "expanded");
  host.stop();
});

test("iframe: builds strict frame-ancestors CSP, exchanges user token, and posts embed v1 messages", async () => {
  assert.equal(
    buildFrameAncestorsHeader(["https://host.example.org/path"]),
    "frame-ancestors 'self' https://host.example.org"
  );
  assert.throws(() => buildFrameAncestorsHeader(["http://insecure.example.org"]));

  const token = await exchangeUserToken({
    apiBaseUrl: "https://api.example.hartren.com/api",
    pat: "synthetic-pat",
    externalUserId: "demo-1",
    scopes: ["reporting", "assistant"],
    fetchImpl: async () =>
      new Response(JSON.stringify({ access_token: "jwt-123", expires_in: 600, token_type: "Bearer" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  });
  assert.equal(token.accessToken, "jwt-123");

  const sent: Array<{ msg: unknown; origin: string }> = [];
  const target = { postMessage: (msg: unknown, origin: string) => sent.push({ msg, origin }) };
  sendStudyContext(target, "https://reporting.example.hartren.com", SYNTHETIC_CHEST_CT);
  sendMeasurements(target, "https://reporting.example.hartren.com", []);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0]?.msg, {
    source: EMBED_SOURCE,
    version: EMBED_VERSION,
    type: "context.set",
    payload: { study: SYNTHETIC_CHEST_CT },
  });
});

test("headless-host: inline template generate and headless assistant open/close + upload events", async () => {
  const widget = new HeadlessAssistantHost();
  const events: string[] = [];
  widget.subscribe((e) => events.push(e.type));
  widget.open();
  widget.open();
  widget.requestPriorUpload("prior.pdf", 1024);
  widget.close();
  assert.deepEqual(events, ["assistant:open", "upload:requested", "assistant:close"]);

  let capturedBody: Record<string, unknown> | null = null;
  const result = await generateWithInlineTemplate({
    apiBaseUrl: "https://api.example.hartren.com/api",
    accessToken: "jwt-123",
    sessionId: "s-1",
    reportId: "r-1",
    inlineTemplateHtml: SYNTHETIC_INLINE_TEMPLATE,
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ letterHtml: "<p>Rendered</p>" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  assert.equal(result.reportHtml, "<p>Rendered</p>");
  assert.equal(capturedBody?.["template"], SYNTHETIC_INLINE_TEMPLATE);
});

test("server-only-derive: derives read-only impression and respects host recording decision", async () => {
  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.toLowerCase().includes("/token/user-exchange")) {
      return new Response(JSON.stringify({ access_token: "jwt-1", expires_in: 900 }), { status: 200 });
    }
    if (url.includes("/StructuredReport/Derive")) {
      return new Response(JSON.stringify({ itemType: "Impression", text: "Normal chest CT." }), { status: 200 });
    }
    if (url.includes("/StructuredReport/StructuredReportItem")) {
      return new Response(JSON.stringify({ itemID: "i-1" }), { status: 201 });
    }
    return new Response(JSON.stringify({ reportID: "r-1" }), { status: 201 });
  };

  const skipped = await runServerOnlyDerive({
    apiBaseUrl: "https://api.example.hartren.com/api",
    pat: "synthetic-pat",
    externalUserId: "demo-1",
    sessionId: "s-1",
    kind: "impression",
    findings: ["Lungs are clear."],
    shouldRecord: () => false,
    fetchImpl: fakeFetch,
  });
  assert.equal(skipped.recorded, false);
  const itemCalls = () => calls.filter((u) => u.includes("/StructuredReport/StructuredReportItem")).length;
  assert.equal(itemCalls(), 1, "only the finding is written");

  const recorded = await runServerOnlyDerive({
    apiBaseUrl: "https://api.example.hartren.com/api",
    pat: "synthetic-pat",
    externalUserId: "demo-1",
    sessionId: "s-1",
    kind: "impression",
    findings: ["Lungs are clear."],
    shouldRecord: () => true,
    fetchImpl: fakeFetch,
  });
  assert.equal(recorded.recorded, true);
  assert.equal(itemCalls(), 3, "the second run writes the finding and the derived item");
});
