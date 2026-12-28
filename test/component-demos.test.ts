import test from "node:test";
import assert from "node:assert/strict";
import {
  SAMPLE_STUDIES,
  applyFhircastEvent,
  buildFhircastEnvelope,
  createInitialFhircastState,
  endSubscription,
} from "../src/fhircast/fhircastModel.ts";
import { LiveFhircastApi, MockFhircastApi } from "../src/fhircast/fhircastApi.ts";
import {
  SAMPLE_ORM_PRESETS,
  generateAckMessage,
  generateOruMessage,
  parseOrmMessage,
} from "../src/hl7/hl7Model.ts";
import { LiveOrdersApi, MockOrdersApi } from "../src/hl7/ordersApi.ts";
import {
  DICTATION_CHUNKS,
  applySuggestionToReport,
  createInitialAssistantReport,
  runMockAssistantTurn,
} from "../src/assistant/assistantModel.ts";
import { LiveAssistantApi, MockAssistantApi } from "../src/assistant/assistantApi.ts";
import {
  SAMPLE_FINALIZED_REPORTS,
  escapeHtml,
  slugifyFilename,
  toFhirDiagnosticReport,
  toPrintableHtml,
  toStructuredJson,
} from "../src/document/documentModel.ts";
import { LiveDocumentApi, MockDocumentApi } from "../src/document/documentApi.ts";

test("fhircast: open, update, and close events synchronize viewer and reporting state", () => {
  const study = SAMPLE_STUDIES[0];
  let state = { ...createInitialFhircastState(), subscribed: true };

  const openEnv = buildFhircastEnvelope({ topic: state.topic, event: "ImagingStudy-open", study });
  state = applyFhircastEvent(state, openEnv, study);
  assert.equal(state.activeStudy?.accessionNumber, study.accessionNumber);
  assert.equal(state.reportStatus, "open");
  assert.equal(state.reportFindings.length, 1);

  const updEnv = buildFhircastEnvelope({
    topic: state.topic,
    event: "DiagnosticReport-update",
    study,
    updateNote: "Added 8 mm RUL nodule measurement.",
  });
  state = applyFhircastEvent(state, updEnv, study);
  assert.equal(state.reportStatus, "updated");
  assert.equal(state.reportFindings.length, 2);

  const closeEnv = buildFhircastEnvelope({ topic: state.topic, event: "ImagingStudy-close", study });
  state = applyFhircastEvent(state, closeEnv, study);
  assert.equal(state.activeStudy, null);
  assert.equal(state.reportStatus, "closed");
  assert.equal(state.events.length, 3);
});

test("fhircast: an update or close for another study does not change the open study", () => {
  const [alex, jordan] = SAMPLE_STUDIES;
  const send = (s: ReturnType<typeof createInitialFhircastState>, event: "ImagingStudy-open" | "ImagingStudy-close" | "DiagnosticReport-update", study: typeof alex) =>
    applyFhircastEvent(s, buildFhircastEnvelope({ topic: s.topic, event, study, updateNote: "note" }), study);
  const open = send(createInitialFhircastState(), "ImagingStudy-open", alex);

  for (const event of ["DiagnosticReport-update", "ImagingStudy-close"] as const) {
    const next = send(open, event, jordan);
    assert.equal(next.activeStudy, alex);
    assert.deepEqual(next.reportFindings, open.reportFindings);
    assert.equal(next.reportStatus, "open");
    assert.equal(next.events.length, 2, "the event is still listed");
    assert.equal(next.eventCount, 2);
  }
  assert.deepEqual(send(open, "DiagnosticReport-update", alex).reportFindings, [alex.initialFindings, "note"]);
  assert.equal(send(open, "ImagingStudy-close", alex).activeStudy, null);
  assert.equal(send(open, "ImagingStudy-open", jordan).activeStudy, jordan);
});

test("fhircast: updates need an open study, and stay with it", () => {
  const [alex, jordan] = SAMPLE_STUDIES;
  const send = (s: ReturnType<typeof createInitialFhircastState>, event: "ImagingStudy-open" | "ImagingStudy-close" | "DiagnosticReport-update", study: typeof alex) =>
    applyFhircastEvent(s, buildFhircastEnvelope({ topic: s.topic, event, study, updateNote: "note" }), study);

  assert.equal(send(createInitialFhircastState(), "DiagnosticReport-update", alex).activeStudy, null);

  const updated = send(send(createInitialFhircastState(), "ImagingStudy-open", alex), "DiagnosticReport-update", alex);
  const expected = [alex.initialFindings, "note"];
  assert.deepEqual(send(updated, "ImagingStudy-open", alex).reportFindings, expected);
  const other = send(updated, "ImagingStudy-open", jordan);
  assert.deepEqual(other.reportFindings, [jordan.initialFindings]);
  assert.deepEqual(send(other, "ImagingStudy-open", alex).reportFindings, expected);
  assert.deepEqual(send(send(updated, "ImagingStudy-close", alex), "ImagingStudy-open", alex).reportFindings, expected);

  const ended = endSubscription({ ...updated, subscribed: true });
  assert.deepEqual([ended.subscribed, ended.activeStudy, ended.events.length, ended.eventCount], [false, null, 0, 0]);
  assert.deepEqual(send(ended, "ImagingStudy-open", alex).reportFindings, expected);
});

test("fhircast: live settings, session and SMART token follow the documented format", async () => {
  const bodies: unknown[] = [];
  const answers: Record<string, unknown> = {
    Settings: { enabled: true, isAdmin: false, driver: false, hubs: [{ id: "hub-example-001", name: "Example FHIRcast Hub" }, null] },
    Session: { hubId: "hub-example-001", hubUrl: "https://hub.example.org/fhircast/r4", topic: "topic-example-001" },
    Token: { launchId: "l-1", expiresIn: 300, hubUrl: "https://hub.example.org/fhircast/r4", topic: "topic-example-001", scope: "s" },
  };
  const live = new LiveFhircastApi({
    baseUrl: "https://api.example.org",
    token: "tok",
    fetchImpl: async (url, init) => {
      if (init?.body) bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(answers[String(url).split("/").pop() ?? ""]), { status: 200 });
    },
  });
  assert.deepEqual(await live.getSettings(), { mode: "live", enabled: true, driver: false, hubs: [{ id: "hub-example-001", name: "Example FHIRcast Hub" }] });
  assert.equal((await live.createSession({ hubId: "hub-example-001" })).topic, "topic-example-001");
  assert.deepEqual(bodies, [{ hubId: "hub-example-001" }], "no launch fields without a launch");
  const smart = await live.redeemSmartToken({ hubId: "h", code: "c", codeVerifier: "v", redirectUri: "r" });
  assert.deepEqual([smart.hubUrl, smart.topic, smart.scope], ["https://hub.example.org/fhircast/r4", "topic-example-001", "s"]);
});

test("fhircast: every sample study has its own note", () => {
  assert.equal(new Set(SAMPLE_STUDIES.map((s) => s.sampleNote)).size, SAMPLE_STUDIES.length);
});

test("fhircast: an event the hub refused is an error, even when the API answers 200", async () => {
  const drive = (body: unknown) =>
    new LiveFhircastApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl: async () => new Response(JSON.stringify(body), { status: 200 }) }).driveEvent({
      hubId: "h-1", topic: "t-1", event: "ImagingStudy-open", context: [], versionId: "v1",
    });
  for (const hubStatus of [400, 403, 409, 500]) {
    await assert.rejects(drive({ hubStatus }), (e: Error & { status?: number }) => e.status === hubStatus && e.message.includes(String(hubStatus)));
  }
  for (const body of [{ hubStatus: 200 }, { hubStatus: 202 }, {}]) assert.equal((await drive(body)).accepted, true);
});

test("fhircast: DiagnosticReport-update follows the FHIRcast standard", () => {
  const study = SAMPLE_STUDIES[0];
  const build = (event: "ImagingStudy-open" | "DiagnosticReport-open" | "DiagnosticReport-update", contextVersionId?: string) =>
    buildFhircastEnvelope({ topic: "t", event, study, updateNote: " A finding ", contextVersionId });

  const update = build("DiagnosticReport-update", "hub-version-1").event;
  assert.equal(update["context.versionId"], "hub-version-1");
  assert.deepEqual(update.context.map((c) => c.key), ["report", "patient", "updates"]);
  assert.deepEqual(update.context[0].reference, { reference: "DiagnosticReport/RPT-4410" });
  const bundle = update.context[2].resource as { type: string; id: string; entry: Array<{ request: { method: string }; resource: Record<string, unknown> }> };
  assert.equal(bundle.type, "transaction");
  assert.ok(bundle.id);
  assert.equal(bundle.entry[0].request.method, "PUT");
  assert.equal(bundle.entry[0].resource.resourceType, "Observation");
  assert.equal(bundle.entry[0].resource.valueString, "A finding");
  assert.ok(!("context.versionId" in build("DiagnosticReport-update").event), "an unknown version is left out, not made up");

  const open = build("DiagnosticReport-open", "hub-version-1").event;
  assert.ok(!("context.versionId" in open));
  assert.deepEqual(open.context.map((c) => c.key), ["report", "patient", "study"]);
  for (const item of open.context) if (item.key !== "patient") assert.deepEqual(item.resource?.subject, { reference: "Patient/" + study.patientId });
});

test("fhircast: the mock hub accepts an update only for an open report with its current version", async () => {
  const mock = new MockFhircastApi();
  const send = (event: "DiagnosticReport-open" | "DiagnosticReport-update" | "DiagnosticReport-close", versionId?: string) =>
    mock.driveEvent({ hubId: "h", topic: "t", event, versionId, context: buildFhircastEnvelope({ topic: "t", event, study: SAMPLE_STUDIES[0], updateNote: "n" }).event.context });
  const refused = (e: Error & { status?: number }) => e.status === 409;

  await assert.rejects(send("DiagnosticReport-update", "x"), refused);
  const first = (await send("DiagnosticReport-open")).contextVersionId;
  assert.ok(first);
  const second = (await send("DiagnosticReport-update", first)).contextVersionId;
  assert.notEqual(second, first);
  await assert.rejects(send("DiagnosticReport-update", first), refused);
  await send("DiagnosticReport-close");
  await assert.rejects(send("DiagnosticReport-update", second), refused);
});

test("fhircast: an incomplete API answer is an error, not a made-up success", async () => {
  const live = (body: unknown) =>
    new LiveFhircastApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl: async () => new Response(JSON.stringify(body), { status: 200 }) });
  const smart = { hubId: "h", code: "c", codeVerifier: "v", redirectUri: "r" };
  for (const body of [{}, { launchId: "" }]) await assert.rejects(live(body).redeemSmartToken(smart), /did not return a launch ID/);
  await assert.rejects(live({}).createSession({ hubId: "h" }), /did not return a topic/);
  await assert.rejects(live({}).refreshSmartToken("l-1"), /did not return a refreshed session/);
  assert.equal((await live({ launchId: "l-1" }).redeemSmartToken(smart)).expiresIn, null);
});

test("fhircast: live client validates baseUrl and calls public endpoints", async () => {
  assert.throws(() => new LiveFhircastApi({ baseUrl: "javascript:alert(1)", token: "t" }));

  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push((init?.method ?? "GET") + " " + String(input));
    return new Response(JSON.stringify({ launchId: "l-1", expiresIn: 3600, hubId: "h-1", topic: "t-1" }), { status: 200 });
  };
  const live = new LiveFhircastApi({ baseUrl: "https://api.example.org/", token: "tok", fetchImpl: fakeFetch });
  await live.createSession({ hubId: "h-1", launchHubUrl: "https://hub.example.org", launchTopic: "t-1" });
  await live.driveEvent({ hubId: "h-1", topic: "t-1", event: "ImagingStudy-open", context: [], versionId: "v1" });
  const smart = await live.redeemSmartToken({ hubId: "h-1", code: "c", codeVerifier: "v", redirectUri: "https://app.example.org/cb" });
  assert.equal(smart.launchId, "l-1");
  assert.deepEqual(calls, [
    "POST https://api.example.org/api/Fhircast/Session",
    "POST https://api.example.org/api/Fhircast/Drive",
    "POST https://api.example.org/api/Fhircast/Smart/Token",
  ]);

  const mock = new MockFhircastApi();
  assert.equal((await mock.getSettings()).mode, "mock");
});

test("hl7: parses ORM^O01, emits ORU^R01, and generates AA/AE ACKs", () => {
  const preset = SAMPLE_ORM_PRESETS[0];
  const order = parseOrmMessage(preset.rawOrm);
  assert.equal(order.accessionNumber, "ACC-2026-4410");
  assert.equal(order.modality, "CT");
  assert.equal(order.procedureCode, "71260");
  assert.match(order.patientName, /DEMO, ALEX/i);

  const oru = generateOruMessage(
    order,
    {
      reportId: "RPT-4410",
      status: "F",
      signerName: "Vance^Samira^MD",
      indication: order.clinicalIndication,
      technique: preset.defaultDraft.technique,
      findings: "Line 1\nLine 2 | pipe",
      impression: preset.defaultDraft.impression,
      recommendation: preset.defaultDraft.recommendation,
    },
    new Date("2026-12-18T12:00:00Z")
  );
  assert.match(oru.raw, /^MSH|.*|ORU^R01|/);
  assert.match(oru.raw, /OBX|3|TX|FIND^FINDINGS^LN||Line 1\.br\Line 2 \F\ pipe/);

  const aa = generateAckMessage(order, oru.controlId, "AA");
  assert.equal(aa.ackCode, "AA");
  assert.match(aa.raw, /MSA|AA|/);

  const ae = generateAckMessage(order, oru.controlId, "AE", "Unknown accession");
  assert.equal(ae.ackCode, "AE");
  assert.match(ae.raw, /ERR|/);
});

test("orders: mock and live orders API call expected endpoints", async () => {
  const mock = new MockOrdersApi();
  const rows = await mock.queryOrders({ accessions: ["ACC-2026-4410"] });
  assert.equal(rows.length, 1);

  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push((init?.method ?? "GET") + " " + String(input));
    return new Response(JSON.stringify({ orders: [{ orderKey: "O1", accessionNumber: "ACC-1", procedureName: "CT", modality: "CT", status: "open" }] }), { status: 200 });
  };
  const live = new LiveOrdersApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl: fakeFetch });
  const liveRows = await live.queryOrders({ limit: 5 });
  assert.equal(liveRows[0].orderKey, "O1");
  await live.matchOrder({ reportId: "R1", accessionNumber: "ACC-1" });
  await live.linkOrders({ reportId: "R1", orderKeys: ["O1"] });
  assert.deepEqual(calls, [
    "POST https://api.example.org/api/orders/query",
    "POST https://api.example.org/api/orders/match",
    "PUT https://api.example.org/api/orders/links",
  ]);
});

test("assistant: mock turn engine and report insertion work cleanly", async () => {
  assert.ok(DICTATION_CHUNKS.length >= 4);
  const report = createInitialAssistantReport();
  const transcript = DICTATION_CHUNKS.map((c) => c.text).join(" ");

  const fleischner = runMockAssistantTurn("Draft Fleischner follow-up", transcript, report);
  assert.equal(fleischner.suggestion?.section, "recommendation");

  const updated = applySuggestionToReport(report, fleischner.suggestion!);
  assert.match(updated.recommendation, /Fleischner/i);

  const mock = new MockAssistantApi();
  const turn = await mock.sendTurn({ session: "s1", prompt: "Summarize impression", transcript, report: updated });
  assert.equal(turn.mode, "mock");
  assert.equal(turn.suggestion?.section, "impression");

  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push((init?.method ?? "GET") + " " + String(input));
    return new Response(JSON.stringify({ response: "Live reply" }), { status: 200 });
  };
  const live = new LiveAssistantApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl: fakeFetch });
  const liveRes = await live.sendTurn({ session: "s1", prompt: "Hi", transcript, report });
  assert.equal(liveRes.reply, "Live reply");
  await live.updateContext({ session: "s1", kind: "report" });
  assert.deepEqual(calls, [
    "POST https://api.example.org/api/Assistant",
    "POST https://api.example.org/api/Assistant/Context",
  ]);
});

test("document: JSON, FHIR DiagnosticReport, escaped printable HTML, slugify, and live endpoints", async () => {
  const report = SAMPLE_FINALIZED_REPORTS[0];
  const json = toStructuredJson(report);
  assert.equal(json.schema, "hartren.structured-report.v1");

  const fhir = toFhirDiagnosticReport(report) as Record<string, unknown>;
  assert.equal(fhir.resourceType, "DiagnosticReport");
  assert.equal(fhir.status, "final");
  assert.equal((fhir.contained as unknown[]).length, report.measurements.length);

  const malicious = { ...report, impression: '<script>alert("xss")</script>' };
  const html = toPrintableHtml(malicious);
  assert.doesNotMatch(html, /<script>/i);
  assert.match(html, /&lt;script&gt;/);
  assert.equal(escapeHtml("a & b < c"), "a &amp; b &lt; c");
  assert.equal(slugifyFilename("../Weird Report Name!!", "fhir.json"), "weird-report-name.fhir.json");

  const mock = new MockDocumentApi();
  assert.equal((await mock.extractText({ name: "prior.pdf" })).mode, "mock");

  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push((init?.method ?? "GET") + " " + String(input));
    return new Response(JSON.stringify({ reportID: "rpt/1", text: "Extracted", header: {}, items: [] }), { status: 200 });
  };
  const live = new LiveDocumentApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl: fakeFetch });
  await live.fetchReport("rpt/1?a=b", "sess 1&x");
  await live.extractText({ name: "note.txt", sampleText: "hello" });
  assert.deepEqual(calls, [
    "GET https://api.example.org/api/StructuredReport?session=sess%201%26x&structuredReportId=rpt%2F1%3Fa%3Db",
    "POST https://api.example.org/api/Document/ExtractText",
  ]);
});
