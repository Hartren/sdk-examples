import test from "node:test";
import assert from "node:assert/strict";
import { LiveDocumentApi, mapStructuredReportResponse } from "../src/document/documentApi.ts";
import { LiveFhircastApi } from "../src/fhircast/fhircastApi.ts";
import { SAMPLE_STUDIES, buildFhircastEnvelope } from "../src/fhircast/fhircastModel.ts";
import { LiveOrdersApi } from "../src/hl7/ordersApi.ts";
import { LiveAssistantApi, extractAssistantReply } from "../src/assistant/assistantApi.ts";
import {
  SAMPLE_ORM_PRESETS,
  generateAckMessage,
  generateOruMessage,
  parseOrmMessage,
} from "../src/hl7/hl7Model.ts";
import { createInitialAssistantReport } from "../src/assistant/assistantModel.ts";

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function recorder(respond: (url: string) => unknown) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const raw = init?.body;
    calls.push({
      method: init?.method ?? "GET",
      url: String(input),
      body: typeof raw === "string" ? JSON.parse(raw) : undefined,
    });
    return new Response(JSON.stringify(respond(String(input))), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, fetchImpl };
}

// Documented GET /api/StructuredReport example (RadiologyReportData).
const STRUCTURED_REPORT_EXAMPLE = {
  reportID: "rep-example-001",
  studyID: "1.2.826.0.1.3680043.8.498.10000001",
  reportDate: "2026-12-17T15:30:00Z",
  author: "Dr. Example Radiologist",
  items: [
    {
      itemID: "item-example-001",
      itemType: "Finding",
      itemText: "The lungs are clear without focal consolidation, pleural effusion, or pneumothorax.",
      source: "dictation",
    },
  ],
  letterStatus: "signed",
  templateId: "chest-xray-standard",
  header: { patientName: "Example Patient", patientId: "MRN-0001", accessionNumber: "ACC-2026-0001", isEmpty: false },
  bodyHtml:
    "<section><h3>INDICATION</h3><p>Cough.</p><h3>FINDINGS</h3><p>The lungs are clear &amp; without focal consolidation.</p><h3>IMPRESSION</h3><p>No acute cardiopulmonary abnormality.</p></section>",
  bodyUpdatedAt: "2026-12-17T15:30:00Z",
};

test("live document: GET /api/StructuredReport sends session + structuredReportId and maps documented fields", async () => {
  const { calls, fetchImpl } = recorder(() => STRUCTURED_REPORT_EXAMPLE);
  const live = new LiveDocumentApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl });
  const res = await live.fetchReport("rep-example-001", "sess-example-001");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/api/StructuredReport");
  assert.equal(url.searchParams.get("session"), "sess-example-001");
  assert.equal(url.searchParams.get("structuredReportId"), "rep-example-001");
  assert.equal(url.searchParams.has("id"), false);

  assert.equal(res.mode, "live");
  assert.equal(res.report.reportId, "rep-example-001");
  assert.equal(res.report.studyInstanceUid, "1.2.826.0.1.3680043.8.498.10000001");
  assert.equal(res.report.accessionNumber, "ACC-2026-0001");
  assert.equal(res.report.patientName, "Example Patient");
  assert.equal(res.report.patientId, "MRN-0001");
  assert.equal(res.report.signedBy, "Dr. Example Radiologist");
  assert.equal(res.report.indication, "Cough.");
  assert.equal(res.report.findings, "The lungs are clear & without focal consolidation.");
  assert.equal(res.report.impression, "No acute cardiopulmonary abnormality.");
  // Never the sample chest CT report.
  assert.notEqual(res.report.patientName, "Demo, Alex");
  assert.notEqual(res.report.accessionNumber, "ACC-2026-4410");
});

test("live document: missing session fails before any request; unknown shape errors instead of sample fallback", async () => {
  const { calls, fetchImpl } = recorder(() => ({ id: "x", findings: "old shape" }));
  const live = new LiveDocumentApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl });
  await assert.rejects(() => live.fetchReport("rep-example-001"), /session/);
  assert.equal(calls.length, 0);
  await assert.rejects(() => live.fetchReport("rep-example-001", "sess-example-001"), /did not contain a report/);
});

test("live document: items[] are used when bodyHtml has no section headings", () => {
  const report = mapStructuredReportResponse(
    { ...STRUCTURED_REPORT_EXAMPLE, bodyHtml: null, letterHtml: null },
    "rep-example-001"
  );
  assert.equal(report.findings, "The lungs are clear without focal consolidation, pleural effusion, or pneumothorax.");
  assert.equal(report.impression, "");
});

test("live fhircast: POST /api/Fhircast/Drive sends context as an array of { key, resource or reference }", async () => {
  const { calls, fetchImpl } = recorder(() => ({ hubStatus: 202 }));
  const live = new LiveFhircastApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl });
  const study = SAMPLE_STUDIES[0];
  const envelope = buildFhircastEnvelope({
    topic: "topic-example-001",
    event: "DiagnosticReport-update",
    contextVersionId: "hub-version-1",
    study,
    updateNote: "Added finding",
  });
  await live.driveEvent({
    hubId: "hub-example-001",
    topic: "topic-example-001",
    event: "DiagnosticReport-update",
    context: envelope.event.context,
    versionId: envelope.event["context.versionId"],
  });
  assert.equal(calls[0].method, "POST");
  assert.equal(new URL(calls[0].url).pathname, "/api/Fhircast/Drive");
  const body = calls[0].body as Record<string, unknown>;
  assert.equal(body.hubId, "hub-example-001");
  assert.equal(body.event, "DiagnosticReport-update");
  assert.ok(Array.isArray(body.context), "context must be an array");
  const ctx = body.context as Array<Record<string, unknown>>;
  assert.ok(ctx.length > 0);
  for (const item of ctx) {
    assert.equal(typeof item.key, "string");
    assert.equal(typeof (item.resource ?? item.reference), "object");
  }
  assert.deepEqual(body.context, JSON.parse(JSON.stringify(envelope.event.context)));
});

test("live orders: POST /api/orders/query rows map accession, exam, and status/worklistStatus", async () => {
  const { calls, fetchImpl } = recorder(() => ({
    status: "ok",
    isAdmin: false,
    rows: [
      {
        orderKey: "ord-example-001",
        status: "inProgress",
        accession: "ACC-2026-0001",
        modality: "CR",
        exam: "XR Chest 2 Views",
      },
      {
        orderKey: "ord-example-002",
        worklistStatus: "new",
        accession: "ACC-2026-0002",
        modality: "CT",
        exam: "CT Chest",
      },
    ],
  }));
  const live = new LiveOrdersApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl });
  const rows = await live.queryOrders({ accessions: ["ACC-2026-0001"], limit: 5 });
  assert.equal(calls[0].method, "POST");
  assert.equal(new URL(calls[0].url).pathname, "/api/orders/query");
  assert.deepEqual((calls[0].body as Record<string, unknown>).accessions, ["ACC-2026-0001"]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].accessionNumber, "ACC-2026-0001");
  assert.equal(rows[0].procedureName, "XR Chest 2 Views");
  assert.equal(rows[0].status, "inProgress");
  assert.equal(rows[1].accessionNumber, "ACC-2026-0002");
  assert.equal(rows[1].procedureName, "CT Chest");
  assert.equal(rows[1].status, "new");
});

test("live assistant: POST /api/sessions returns sessionId; POST /api/Assistant reply comes from assistantMessages", async () => {
  const { calls, fetchImpl } = recorder((url) =>
    url.endsWith("/api/sessions")
      ? { sessionId: "sess-example-001", reportId: "rep-example-001", session: { sessionId: "sess-example-001", status: "active" } }
      : {
          functions: [],
          assistantMessages: ["Added the lung finding to the draft report.", "Anything else?"],
          refreshContext: false,
          errorCode: 0,
          previousUserPrompt: "The lungs are clear.",
        }
  );
  const live = new LiveAssistantApi({ baseUrl: "https://api.example.org", token: "tok", fetchImpl });
  const started = await live.startSession();
  assert.equal(started.sessionId, "sess-example-001");
  assert.equal(started.reportId, "rep-example-001");
  assert.equal(calls[0].method, "POST");
  assert.equal(new URL(calls[0].url).pathname, "/api/sessions");
  assert.equal(typeof (calls[0].body as Record<string, unknown>).clientId, "string");

  const turn = await live.sendTurn({
    session: started.sessionId,
    prompt: "The lungs are clear.",
    transcript: "",
    report: createInitialAssistantReport(),
  });
  assert.equal(new URL(calls[1].url).pathname, "/api/Assistant");
  assert.equal((calls[1].body as Record<string, unknown>).session, "sess-example-001");
  assert.equal((calls[1].body as Record<string, unknown>).prompt, "The lungs are clear.");
  assert.equal(turn.reply, "Added the lung finding to the draft report.\n\nAnything else?");
  assert.ok(!turn.reply.includes("assistantMessages"));

  assert.equal(extractAssistantReply(JSON.stringify({ assistantMessages: ["Hi there."] })), "Hi there.");
});

test("hl7: signed ORU MSH-10 always equals the ACK MSA-2 built from it", () => {
  const order = parseOrmMessage(SAMPLE_ORM_PRESETS[0].rawOrm);
  const draft = {
    reportId: "RPT-" + order.accessionNumber,
    signerName: "Vance^Samira^MD",
    indication: order.clinicalIndication,
    technique: "Technique",
    findings: "Findings",
    impression: "Impression",
    recommendation: "Recommendation",
  };
  // Preliminary render at one second, signing one second later: the signed ORU is built once.
  const prelim = generateOruMessage(order, { ...draft, status: "P" }, new Date("2026-12-18T04:40:53Z"));
  const signed = generateOruMessage(order, { ...draft, status: "F" }, new Date("2026-12-18T04:40:54Z"));
  assert.notEqual(prelim.controlId, signed.controlId);
  const ack = generateAckMessage(order, signed.controlId, "AA");
  const msh10 = signed.raw.split("\r")[0].split("|")[9];
  const msa2 = ack.raw.split("\r")[1].split("|")[2];
  assert.equal(msh10, signed.controlId);
  assert.equal(msa2, msh10);
  assert.equal(ack.acknowledgedControlId, msh10);
  const nack = generateAckMessage(order, signed.controlId, "AE", "reason");
  assert.equal(nack.raw.split("\r")[1].split("|")[2], msh10);
});
