/** The Document & Export demo: report status, sections, FHIR and keeping patients apart. Synthetic data only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DocumentSessionStore } from "../src/document/documentSession.ts";
import { LiveDocumentApi, documentFileProblem, mapStructuredReportResponse } from "../src/document/documentApi.ts";
import {
  SAMPLE_FINALIZED_REPORTS,
  slugifyFilename,
  toFhirDiagnosticReport,
  toPlainText,
  toPrintableHtml,
  toStructuredJson,
  type ExportReport,
} from "../src/document/documentModel.ts";

const [CHEST, BRAIN] = SAMPLE_FINALIZED_REPORTS;
const LIVE = { mode: "live", baseUrl: "https://api.example.org", token: "tok" } as const;
const response = (over: object = {}) => ({
  reportID: "rep-1",
  studyID: "1.2.3",
  reportDate: "2026-12-17T15:30:00Z",
  author: "Dr. A",
  items: [],
  letterStatus: "Signed",
  templateId: "chest",
  header: { patientName: "Example Patient", patientId: "MRN-1", accessionNumber: "ACC-1" },
  bodyHtml: "<h3>FINDINGS</h3><p>Clear.</p><h3>IMPRESSION</h3><p>Normal.</p>",
  bodyUpdatedAt: "2026-12-17T15:40:00Z",
  ...over,
});
const map = (over: object = {}) => mapStructuredReportResponse(response(over), "rep-1");
const body = (bodyHtml: string) => map({ bodyHtml });
const fhir = (r: ExportReport) => toFhirDiagnosticReport(r) as any;
const attached = (r: ExportReport) => Buffer.from(fhir(r).presentedForm[0].data, "base64").toString("utf8");

/** Paths of empty texts, lists and objects, which FHIR does not allow. */
function emptyValues(value: unknown, path = ""): string[] {
  if (value === "" || value === null || value === undefined) return [path];
  if (typeof value !== "object") return [];
  const entries = Object.entries(value);
  return entries.length === 0 ? [path] : entries.flatMap(([k, v]) => emptyValues(v, path + "/" + k));
}

test("status: only a signed report is exported as signed", () => {
  for (const [letterStatus, status, fhirStatus] of [
    ["Draft", "draft", "partial"],
    ["Preliminary", "preliminary", "preliminary"],
    [undefined, "unknown", "unknown"],
    ["Something new", "unknown", "unknown"],
  ]) {
    const r = map({ letterStatus });
    assert.equal(r.status, status);
    assert.equal(fhir(r).status, fhirStatus);
    assert.equal(fhir(r).issued, undefined);
    assert.equal(fhir(r).performer, undefined);
    assert.equal(toStructuredJson(r).signature, null);
    for (const text of [toPrintableHtml(r), toPlainText(r)]) {
      assert.doesNotMatch(text, /Electronically signed|FINAL/);
      assert.match(text, /not signed|not treat it as signed/i);
    }
  }
  const signed = map();
  assert.equal(signed.status, "final");
  assert.match(toPrintableHtml(signed), /Electronically signed by Dr\. A on 2026-12-17 15:40 UTC/);
  assert.doesNotMatch(toPrintableHtml(signed), /class="unsigned"/);
});

test("body: no text is lost, whatever the headings look like", () => {
  const r = body(
    "<h1>CT Chest</h1><p>Intro.</p><h3>CLINICAL INDICATION</h3><p>Cough</p><h3>COMPARISON</h3><p>CT 2025</p><h3>FINDINGS:</h3><h4>Lungs</h4><p>Nodule</p><h4>Heart</h4><p>Normal</p><h3>Findings</h3><p>More</p><h3>IMPRESSION</h3><p>Stable</p><h3>RECOMMENDATIONS</h3><p>CT</p>"
  );
  assert.equal(r.indication, "Cough");
  assert.equal(r.findings, "Lungs\nNodule\nHeart\nNormal\nMore");
  assert.equal(r.impression, "Stable");
  assert.equal(r.recommendation, "CT");
  assert.deepEqual(r.otherSections, [
    { title: "CT Chest", text: "Intro." },
    { title: "COMPARISON", text: "CT 2025" },
  ]);
  for (const out of [toPrintableHtml(r), JSON.stringify(toStructuredJson(r)), attached(r)]) {
    for (const word of ["Intro.", "Cough", "CT 2025", "Nodule", "Normal", "More", "Stable"]) assert.ok(out.includes(word), word);
  }
});

test("body: bold and plain text headings, and a body without headings", () => {
  const bold = body("<p><strong>Findings:</strong> Nodule</p><p><b>IMPRESSION</b></p><p>Stable</p>");
  assert.deepEqual([bold.findings, bold.impression], ["Nodule", "Stable"]);
  const plain = body("<p>FINDINGS: Clear.<br>IMPRESSION: Normal.</p>");
  assert.deepEqual([plain.findings, plain.impression], ["Clear.", "Normal."]);
  assert.equal(body("<p>Findings: none in this sentence.</p>").otherSections![0].text, "Findings: none in this sentence.");
});

test("body: special characters and table cells stay readable", () => {
  const r = body("<h3>FINDINGS</h3><p>5&#160;mm &ndash; 3 &micro;m &#x2265; 2 &lt;4 &amp;lt; &unknown;</p><table><tr><td>Nodule</td><td>8</td><td>mm</td></tr></table>");
  assert.equal(r.findings, "5 mm – 3 µm ≥ 2 <4 &lt; &unknown;\nNodule | 8 | mm");
});

test("addendum: kept apart from the report, with the right signing time", () => {
  const signed = "<h3>IMPRESSION</h3><p>Normal</p><p>Electronically signed by Dr. A on 2026-12-17 15:40 UTC.</p>";
  const block = '<section class="hartren-addendum" data-addendum-id="1"><hr /><p><strong>ADDENDUM — by Dr. B</strong></p><p>There is a nodule.</p></section>';
  const over = { letterStatus: "Signed (addended)", bodyHtml: signed + block, bodyUpdatedAt: "2026-12-20T09:00:00Z", signedAtUtc: "2026-12-17T15:40:00" };
  const r = map({ ...over, addenda: [{ text: "There is a nodule.", authorName: "Dr. B", createdAtUtc: "2026-12-20T09:00:00Z" }] });
  assert.equal(r.impression, "Normal");
  assert.equal(r.signedAt, "2026-12-17T15:40:00Z");
  assert.equal(fhir(r).status, "appended");
  assert.match(attached(r), /ADDENDUM:\nThere is a nodule\.\nElectronically signed by Dr\. B on 2026-12-20 09:00 UTC/);
  const withoutList = map({ ...over, signedAtUtc: undefined });
  assert.equal(withoutList.impression, "Normal");
  assert.match(withoutList.addenda![0].text, /There is a nodule/);
  assert.equal(withoutList.signedAt, "");
});

test("items: instructions and prior reports never become report text, measurements are kept", () => {
  const items = [
    { itemType: "ClinicalInfo", itemText: "Cough" },
    { itemType: "ReportInstruction", itemText: "Make it short" },
    { itemType: "PriorReport", itemText: "PRIOR: 5 mm" },
    { itemType: "Measurement", itemText: "Nodule 8 mm" },
  ];
  const r = map({ bodyHtml: null, items });
  assert.equal(r.indication, "Cough");
  assert.equal(r.findings, "");
  assert.doesNotMatch(toPlainText(r), /Make it short|PRIOR/);
  assert.deepEqual(r.otherSections, [{ title: "Measurements", text: "Nodule 8 mm" }]);
  assert.match(toPlainText(map({ items })), /Nodule 8 mm/);
});

test("items: a section missing from a partial body is filled from its item", () => {
  const items = [
    { itemType: "Impression", itemText: "No acute abnormality." },
    { itemType: "Comparison", itemText: "CT 2025" },
    { itemType: "Finding", itemText: "Item findings that the body replaces" },
    { itemType: "ReportInstruction", itemText: "Make it short" },
    { itemType: "PriorReport", itemText: "PRIOR: 5 mm" },
    { itemType: "PatientData", itemText: "Patient details" },
  ];
  const r = map({ bodyHtml: "<h3>FINDINGS</h3><p>Clear</p>", items });
  assert.equal(r.findings, "Clear");
  assert.equal(r.impression, "No acute abnormality.");
  assert.deepEqual(r.otherSections, [{ title: "Comparison", text: "CT 2025" }]);
  for (const out of [toPrintableHtml(r), toPlainText(r), JSON.stringify(toStructuredJson(r)), attached(r)]) {
    assert.match(out, /No acute abnormality\./);
    assert.match(out, /CT 2025/);
    assert.doesNotMatch(out, /Make it short|PRIOR|Patient details|Item findings/);
  }
  const withComparison = map({ bodyHtml: "<h3>FINDINGS</h3><p>Clear</p><h3>COMPARISON</h3><p>None</p>", items });
  assert.deepEqual(withComparison.otherSections, [{ title: "COMPARISON", text: "None" }]);
});

test("items: a measurement is kept unless the same whole value is already in the body", () => {
  const r = map({
    bodyHtml: "<h3>FINDINGS</h3><p>Nodule 18 mm. Cyst 1.8 cm.</p>",
    items: [
      { itemType: "Measurement", itemText: "8 mm" },
      { itemType: "Measurement", itemText: "8 cm" },
      { itemType: "Measurement", itemText: "18 mm" },
    ],
  });
  assert.deepEqual(r.otherSections, [{ title: "Measurements", text: "8 mm\n8 cm" }]);
});

test("FHIR: whole report attached, study date, and no empty values when data is missing", () => {
  for (const key of ["indication", "technique", "findings", "impression", "recommendation"] as const) {
    assert.ok(attached(CHEST).includes(CHEST[key]), key);
  }
  assert.equal(fhir(CHEST).effectiveDateTime, "2026-12-18");
  assert.equal(fhir(CHEST).issued, CHEST.signedAt);
  assert.equal(fhir(CHEST).contained[0].subject.reference, "Patient/PAT-DEMO-0192");
  const bare = map({ header: null, studyID: "", author: "", templateId: null, bodyUpdatedAt: null, reportID: "id with spaces" });
  for (const r of [CHEST, BRAIN, bare, map()]) assert.deepEqual(emptyValues(fhir(r)), []);
  for (const key of ["subject", "identifier", "contained", "result", "effectiveDateTime", "id"]) assert.equal(fhir(bare)[key], undefined, key);
  assert.ok(fhir(bare).code.text);
});

test("printable: no empty headings, HTML stays text", () => {
  const html = toPrintableHtml({ ...CHEST, technique: "", patientName: "<b>x</b>", otherSections: [{ title: "<i>T</i>", text: "<script>1</script>" }] });
  assert.doesNotMatch(html, /Technique|<script|<b>x|<i>T/);
  assert.match(html, /Study date: <strong>2026-12-18/);
  assert.match(html, /@page/);
});

test("file names: different reports never share a name", () => {
  assert.notEqual(slugifyFilename("報告-一", "json"), slugifyFilename("報告-二", "json"));
  assert.notEqual(slugifyFilename("a".repeat(70) + "1", "json"), slugifyFilename("a".repeat(70) + "2", "json"));
  assert.equal(slugifyFilename("rpt-1-ACC-2", "json"), "rpt-1-acc-2.json");
  assert.match(slugifyFilename("報告", "json"), /^hartren-report-[a-z0-9]+\.json$/);
});

test("mock: an unknown report id is an error and closes the open report", async () => {
  const store = new DocumentSessionStore();
  for (const id of ["rpt-does-not-exist", ""]) {
    store.chooseSample(CHEST.reportId);
    store.setReportId(id);
    await store.fetchReport();
    assert.equal(store.get().report, null);
    assert.match(store.get().notice!.text, /not found/);
  }
  store.setReportId(BRAIN.reportId + " ");
  await store.fetchReport();
  assert.equal(store.get().report, BRAIN);
});

test("live: a late answer never replaces the chosen report", async () => {
  const waiting: (() => void)[] = [];
  const fetchImpl: typeof fetch = () => new Promise((resolve) => waiting.push(() => resolve(Response.json(response()))));
  const store = new DocumentSessionStore({ fetchImpl });
  store.connect(LIVE);
  store.setSession("s");
  const first = store.fetchReport();
  store.chooseSample(BRAIN.reportId);
  waiting[0]();
  await first;
  assert.equal(store.get().report, BRAIN);
  assert.equal(store.get().reportId, BRAIN.reportId);

  const second = store.fetchReport();
  store.connect({ mode: "mock", baseUrl: "", token: "" });
  waiting[1]();
  await second;
  assert.equal(store.get().report, BRAIN);
  assert.match(store.get().notice!.text, /request was stopped/);

  store.connect(LIVE);
  const third = store.fetchReport();
  waiting[2]();
  await third;
  assert.equal(store.get().source, "live");
  store.connect({ mode: "mock", baseUrl: "", token: "" });
  assert.equal(store.get().report, null);
});

test("extraction: honest Mock text, file check, reasons, and a real HTML sample in Live", async () => {
  const mock = new DocumentSessionStore();
  await mock.extract(new File(["x"], "knee.pdf"));
  assert.match(mock.get().extracted!.note!, /does not read files/);
  mock.chooseSample(BRAIN.reportId);
  assert.equal(mock.get().extracted, null);
  await mock.extract(new File(["x"], "knee-mri.png", { type: "image/png" }));
  assert.match(mock.get().notice!.text, /PDF or HTML/);
  assert.match(documentFileProblem(new File([], "a.pdf"))!, /is empty/);

  let sent: File | null = null;
  let answer = Response.json({ text: "part", pageCount: 90, truncated: true });
  const fetchImpl: typeof fetch = async (_url, init) => {
    sent = (init!.body as FormData).get("file") as File;
    return answer;
  };
  const live = new DocumentSessionStore({ fetchImpl });
  live.connect(LIVE);
  await live.extract();
  assert.match(sent!.type, /^text\/html/);
  assert.match(sent!.name, /\.html$/);
  assert.match(await sent!.text(), /PRIOR REPORT/);
  assert.match(live.get().extracted!.note!, /Only the first part/);
  for (const [res, expected] of [
    [Response.json({ error: "encrypted", message: "This PDF is password protected." }, { status: 422 }), /HTTP 422: This PDF is password protected\./],
    [Response.json({ text: " " }), /No readable text/],
    [Response.json({ other: 1 }), /unexpected response/],
  ] as const) {
    answer = res;
    await live.extract(new File(["x"], "a.pdf"));
    assert.match(live.get().notice!.text, expected);
    assert.equal(live.get().extracted, null);
  }
});

test("live client: 404 shows the reason, and an empty report id sends nothing", async () => {
  let calls = 0;
  const live = new LiveDocumentApi({
    ...LIVE,
    fetchImpl: async () => {
      calls += 1;
      return Response.json("Report not found.", { status: 404 });
    },
  });
  await assert.rejects(live.fetchReport(" ", "s"), /Enter a report ID/);
  assert.equal(calls, 0);
  await assert.rejects(live.fetchReport("r", "s"), /HTTP 404: Report not found\./);
});
