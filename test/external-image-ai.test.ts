import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLE_IDS } from "../src/route.ts";
import { parseDicomSrBuffer } from "../src/dicomSr/dicomSrParser.ts";
import { readSrAlgorithm } from "../src/externalAi/srAlgorithm.ts";
import {
  NO_PRIOR_MATCH_LABEL,
  RESEARCH_DISCLAIMER,
  auditToCsv,
  candidatesFromDicomSr,
  compareWithPrior,
  describeComparison,
  escapeCsvCell,
  generateFindings,
  parseExternalAiJson,
  type ExternalAiCandidate,
  type ReviewerAuditEntry,
} from "../src/externalAi/externalAiModel.ts";
import { MockExternalAiIntake } from "../src/externalAi/externalAiApi.ts";
import { auditTabAction, sanitizeReportId, selectAuditExport } from "../src/externalAi/auditExport.ts";
import { candidatesUrl, createMockIntakeFetch, pushCandidates } from "../external-image-ai/src/push-candidates.ts";

const root = new URL("../", import.meta.url);
const json = (p: string) => JSON.parse(readFileSync(new URL(p, root), "utf8")) as unknown;
const sr = (p: string) => new Uint8Array(readFileSync(new URL(p, root)));

function srCandidates(file: string, timepoint: "prior" | "current"): ExternalAiCandidate[] {
  const bytes = sr(file);
  const parsed = parseDicomSrBuffer(bytes);
  return candidatesFromDicomSr({
    studyInstanceUid: parsed.studyInstanceUid ?? "",
    timepoint,
    measurements: parsed.measurements,
    algorithm: readSrAlgorithm(bytes),
  });
}

test("external image-AI demo is registered", () => {
  assert.ok((EXAMPLE_IDS as readonly string[]).includes("external-image-ai"));
});

test("External AI JSON samples load as pending candidates with model provenance", () => {
  const prior = parseExternalAiJson(json("external-image-ai/samples/candidates-prior.json"));
  const current = parseExternalAiJson(json("external-image-ai/samples/candidates-current.json"));
  assert.equal(prior.timepoint, "prior");
  assert.equal(current.disclaimer, RESEARCH_DISCLAIMER);
  assert.equal(prior.candidates.length, 1);
  assert.equal(current.candidates.length, 2);
  for (const c of [...prior.candidates, ...current.candidates]) {
    assert.equal(c.reviewState, "pending");
    assert.equal(c.provenance.modelName, "synthetic-phantom");
    assert.equal(c.provenance.modelVersion, "0.1.0");
    assert.equal(c.provenance.source, "ExternalAi");
  }
});

test("intake forces pending even when a sender claims a candidate was accepted", () => {
  const payload = json("external-image-ai/samples/candidates-current.json") as { candidates: { review: { state: string } }[] };
  payload.candidates[0].review.state = "accepted";
  assert.equal(parseExternalAiJson(payload).candidates[0].reviewState, "pending");
});

test("DICOM SR TID 1500 samples give the same candidates and provenance as the JSON", () => {
  const prior = srCandidates("public/samples/external-ai-tid1500-prior.dcm", "prior");
  const current = srCandidates("public/samples/external-ai-tid1500-current.dcm", "current");
  assert.deepEqual(prior.map((c) => c.trackingId), ["L1"]);
  assert.deepEqual(current.map((c) => c.trackingId), ["L1", "NEW1"]);
  assert.equal(current[0].provenance.modelName, "synthetic-phantom");
  assert.equal(current[0].provenance.modelVersion, "0.1.0");
  assert.ok(current.every((c) => c.reviewState === "pending"));
  const jsonCurrent = parseExternalAiJson(json("external-image-ai/samples/candidates-current.json")).candidates;
  assert.deepEqual(
    current.map((c) => c.measurements.map((m) => m.name + "=" + m.value)),
    jsonCurrent.map((c) => c.measurements.map((m) => m.name + "=" + m.value))
  );
});

test("prior comparison tracks L1 and labels the new lesion", () => {
  for (const [prior, current] of [
    [
      parseExternalAiJson(json("external-image-ai/samples/candidates-prior.json")).candidates,
      parseExternalAiJson(json("external-image-ai/samples/candidates-current.json")).candidates,
    ],
    [srCandidates("public/samples/external-ai-tid1500-prior.dcm", "prior"), srCandidates("public/samples/external-ai-tid1500-current.dcm", "current")],
  ] as const) {
    const rows = compareWithPrior(current, prior);
    assert.equal(rows[0].matchStatus, "matched");
    assert.equal(describeComparison(rows[0]), "Long axis 7.62 mm → 12.08 mm (+58.6%) · SUVmax 3.2 → 5.6");
    assert.equal(rows[1].matchStatus, "unmatched");
    assert.equal(describeComparison(rows[1]), NO_PRIOR_MATCH_LABEL);
  }
});

test("only accepted and edited candidates flow into Generate", () => {
  const prior = parseExternalAiJson(json("external-image-ai/samples/candidates-prior.json")).candidates;
  const current = parseExternalAiJson(json("external-image-ai/samples/candidates-current.json")).candidates;
  const rows = compareWithPrior(current, prior);
  assert.deepEqual(generateFindings(current, rows).included, []);

  const reviewed: ExternalAiCandidate[] = [
    { ...current[0], reviewState: "edited", editedText: "L1: right lung lesion, long axis 12.1 mm, increased." },
    { ...current[1], reviewState: "rejected" },
  ];
  const draft = generateFindings(reviewed, rows);
  assert.deepEqual(draft.included, ["current-L1"]);
  assert.deepEqual(draft.excluded, ["current-NEW1"]);
  assert.match(draft.findings, /long axis 12\.1 mm, increased/);
  assert.doesNotMatch(draft.findings, /NEW1/);

  const accepted = generateFindings([{ ...current[0], reviewState: "accepted" }, current[1]], rows);
  assert.match(accepted.findings, /Prior long axis 7\.62 mm \(\+58\.6%\)/);
  assert.deepEqual(accepted.excluded, ["current-NEW1"]);
});

test("audit CSV escapes formula triggers, including after leading whitespace", () => {
  assert.equal(escapeCsvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(escapeCsvCell(" =HYPERLINK(1)"), "' =HYPERLINK(1)");
  assert.equal(escapeCsvCell("\n=1+1"), String.fromCharCode(34) + "'\n=1+1" + String.fromCharCode(34));
  assert.equal(escapeCsvCell("@cmd"), "'@cmd");
  assert.equal(escapeCsvCell('a,"b"'), '"a,""b"""');
  assert.equal(escapeCsvCell("plain"), "plain");
  const entry: ReviewerAuditEntry = {
    auditId: "audit-1",
    reportId: "r1",
    candidateId: "current-L1",
    itemId: "item-1",
    action: "edited",
    reviewedBy: "demo-reviewer",
    reviewedAt: "2026-04-01T00:00:00.000Z",
    provenanceSnapshot: { modelName: "synthetic-phantom", modelVersion: "0.1.0", source: "ExternalAi" },
    beforeSnapshot: { itemType: "Finding", itemText: "before", reviewState: "pending" },
    afterSnapshot: { itemType: "Finding", itemText: " =SUM(A1)", reviewState: "edited" },
  };
  const csv = auditToCsv([entry]);
  assert.match(csv, /^auditId,reportId,candidateId/);
  assert.ok(csv.includes("' =SUM(A1)"));
});

test("mock intake is idempotent and stores candidates as pending", async () => {
  const mock = new MockExternalAiIntake();
  const payload = json("external-image-ai/samples/candidates-current.json");
  const first = await mock.submit(payload);
  const again = await mock.submit(payload);
  assert.equal(first.deduplicated, false);
  assert.equal(again.deduplicated, true);
  assert.equal(again.batchId, first.batchId);
  const loaded = await mock.load(first.studyInstanceUid);
  assert.equal(loaded.candidates.length, 2);
});

test("headless push sends bearer auth and Idempotency-Key, and retries are deduplicated", async () => {
  const mockFetch = createMockIntakeFetch();
  const calls: { url: string; headers: Headers }[] = [];
  const spy: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) });
    return mockFetch(input, init);
  };
  const payload = json("external-image-ai/samples/candidates-prior.json") as { idempotencyKey: string };
  const first = await pushCandidates({ apiUrl: "https://api.example.hartren.com", token: "synthetic", payload, fetchImpl: spy });
  const retry = await pushCandidates({ apiUrl: "https://api.example.hartren.com/api", token: "synthetic", payload, fetchImpl: spy });
  assert.equal(calls[0].url, "https://api.example.hartren.com/api/external-ai/candidates");
  assert.equal(calls[0].headers.get("Authorization"), "Bearer synthetic");
  assert.equal(calls[0].headers.get("Idempotency-Key"), payload.idempotencyKey);
  assert.deepEqual(first.states, ["pending"]);
  assert.equal(retry.deduplicated, true);
  assert.equal(candidatesUrl("https://api.example.hartren.com/"), "https://api.example.hartren.com/api/external-ai/candidates");
});

test("audit export uses the fetched live audit content, format and report ID", () => {
  const live = { content: "live,csv\\n", format: "csv" as const, reportId: "report live/42" };
  const out = selectAuditExport({ liveAudit: live, auditFormat: "json", localJson: "LOCAL_JSON", localCsv: "LOCAL_CSV", localReportId: "report-synthetic-external-ai-1" });
  assert.equal(out.source, "live");
  assert.equal(out.content, live.content);
  assert.equal(out.format, "csv");
  assert.equal(out.mime, "text/csv");
  assert.equal(out.filename, "review-audit-report_live_42.csv");
});

test("audit export falls back to the local audit in the selected tab format", () => {
  const base = { liveAudit: null, localJson: "LOCAL_JSON", localCsv: "LOCAL_CSV", localReportId: "report-synthetic-external-ai-1" };
  const j = selectAuditExport({ ...base, auditFormat: "json" });
  assert.deepEqual([j.source, j.content, j.mime, j.filename], ["local", "LOCAL_JSON", "application/json", "review-audit-report-synthetic-external-ai-1.json"]);
  const c = selectAuditExport({ ...base, auditFormat: "csv" });
  assert.deepEqual([c.source, c.content, c.mime, c.filename], ["local", "LOCAL_CSV", "text/csv", "review-audit-report-synthetic-external-ai-1.csv"]);
});

test("report ID sanitizing keeps filenames safe", () => {
  assert.equal(sanitizeReportId("../../etc/passwd"), "etc_passwd");
  assert.equal(sanitizeReportId("  "), "report");
  assert.equal(sanitizeReportId("a b\\c"), "a_b_c");
});

test("switching the audit tab while a live audit is shown re-fetches it in the new format", () => {
  const live = { content: "{}", format: "json" as const, reportId: "r1" };
  assert.deepEqual(auditTabAction({ next: "csv", liveAudit: live, auditFormat: "json", liveReady: true }), { kind: "refetch-live", format: "csv" });
  assert.deepEqual(auditTabAction({ next: "json", liveAudit: live, auditFormat: "json", liveReady: true }), { kind: "none" });
  assert.deepEqual(auditTabAction({ next: "csv", liveAudit: live, auditFormat: "json", liveReady: false }), { kind: "clear-live", format: "csv" });
  assert.deepEqual(auditTabAction({ next: "csv", liveAudit: null, auditFormat: "json", liveReady: true }), { kind: "local", format: "csv" });
  assert.deepEqual(auditTabAction({ next: "json", liveAudit: null, auditFormat: "json", liveReady: true }), { kind: "none" });
});
