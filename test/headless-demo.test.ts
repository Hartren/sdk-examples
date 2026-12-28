import test from "node:test";
import assert from "node:assert/strict";
import { deriveImpressionText, generateForHost, mergeGenerated, ownLines } from "../src/reporting/hostReport.ts";
import { LiveReportingApi, inlineTemplateFor } from "../src/reporting/liveReportingApi.ts";
import { ReportingApiError, TEMPLATES, splitDictation, type ReportSections } from "../src/reporting/mockReportingApi.ts";
import { CanvasViewerAdapter } from "../src/viewer/mockViewerAdapter.ts";

const scan = "chest-xr" as const;
const defaults = TEMPLATES[scan].defaults;
const lesion = () => {
  const viewer = new CanvasViewerAdapter(scan);
  viewer.measureLesion();
  return viewer.listAnnotations();
};
function generate(form: ReportSections, generated: Partial<ReportSections>, dictation: string[] = [], annotations = [] as ReturnType<typeof lesion>) {
  return mergeGenerated(form, generated, generateForHost({ scan, form, generated, annotations, dictation }));
}

test("headless: Generate keeps what the doctor typed", () => {
  const typed = { ...defaults, indication: "Hemoptysis.", findings: "Large left lung mass.", impression: "Suspicious for cancer.", recommendation: "Biopsy." };
  assert.deepEqual(generate(typed, defaults).form, typed);
  const { form } = generate(typed, defaults, ["Heart size is normal."], lesion());
  assert.match(form.findings, /^Large left lung mass\.\nM1: .*\nHeart size is normal\.$/);
  assert.equal(form.impression, "Suspicious for cancer.");
  assert.equal(form.recommendation, "Biopsy.");
  assert.equal(generate({ ...defaults }, defaults).form.findings, "No acute cardiopulmonary abnormality.");
});

test("headless: Generate again does not repeat, restore or keep outdated lines", () => {
  const first = generate({ ...defaults }, defaults, ["Heart size is normal."], lesion());
  assert.deepEqual(generate(first.form, first.generated, ["Heart size is normal."], lesion()).form, first.form);
  assert.doesNotMatch(generate(first.form, first.generated, ["Heart size is normal."]).form.findings, /M1/);
  const corrected = { ...first.form, findings: first.form.findings.replace("is normal", "is enlarged") };
  const again = generate(corrected, first.generated, ["Heart size is normal.", "Lungs are clear."], lesion()).form.findings;
  assert.match(again, /enlarged/);
  assert.match(again, /Lungs are clear/);
  assert.doesNotMatch(again, /is normal/);
  assert.deepEqual(ownLines(corrected, first.generated, "findings"), ["Heart size is enlarged."]);
});

test("headless: Derive uses measured, dictated and typed findings", () => {
  const derive = (findings: string, dictation: string[] = [], annotations = [] as ReturnType<typeof lesion>) =>
    deriveImpressionText({ scan, form: { ...defaults, findings }, annotations, dictation });
  assert.equal(derive("Large mass."), "1. Large mass.");
  assert.equal(derive("", ["large mass"]), "1. Large mass.");
  assert.match(derive("Large mass.", [], lesion()), /^1\. .*opacity.*\n2\. Large mass\.$/);
  assert.equal(derive(""), "1. No acute cardiopulmonary abnormality.");
});

test("splitDictation: never cuts a negation off a recommendation", () => {
  const split = (text: string) => {
    const s = splitDictation(["Impression: " + text]);
    return [s.impression.join("|"), s.recommendation.join("|")];
  };
  assert.deepEqual(split("benign nodule, no follow-up needed."), ["Benign nodule.", "No follow-up needed."]);
  assert.deepEqual(split("stable nodule, biopsy is not recommended."), ["Stable nodule.", "Biopsy is not recommended."]);
  assert.deepEqual(split("5.2 mm nodule. Follow-up in 1 year."), ["5.2 mm nodule.", "Follow-up in 1 year."]);
  assert.deepEqual(split("no follow-up needed."), ["No follow-up needed.", ""]);
});

test("live items: exact sync removes deleted items, and typed text is sent", async () => {
  const calls: Array<{ method: string; url: string; text?: string }> = [];
  let gone = 200;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    calls.push({ method: String(init.method), url, text: body.itemText });
    if (init.method === "DELETE") return new Response("", { status: gone });
    return new Response(JSON.stringify({ reportID: "r-1", itemID: "item-" + calls.length }), { status: 200 });
  }) as unknown as typeof fetch;
  const api = new LiveReportingApi({ baseUrl: "https://api.example.org", token: "t", fetchImpl });
  const { reportId } = await api.createReport(scan);
  const deletes = () => calls.filter((c) => c.method === "DELETE");

  await api.syncItems(reportId, lesion(), ["Line"], { typedFindings: ["Mass A"], exact: true });
  await api.syncItems(reportId, [], ["Line"]);
  assert.equal(deletes().length, 0, "without exact, nothing is removed");
  await api.syncItems(reportId, [], ["Line"], { typedFindings: ["Mass B"], exact: true });
  assert.equal(deletes().length, 2);
  assert.match(deletes()[0].url, /StructuredReportItem\?session=.+&structuredReportId=r-1&reportItemId=item-\d/);
  assert.equal(calls.filter((c) => c.text === "Line").length, 1);
  gone = 404;
  await api.syncItems(reportId, [], ["Line"], { exact: true });
  gone = 500;
  await assert.rejects(api.syncItems(reportId, [], [], { exact: true }), (e: unknown) => e instanceof ReportingApiError && e.status === 500);

  const template = JSON.stringify(inlineTemplateFor(scan, { indication: "Hemoptysis." }));
  assert.match(template, /Hemoptysis\./);
  assert.doesNotMatch(template, /Cough\./);
});
