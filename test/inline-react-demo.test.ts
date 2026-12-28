import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeGenerated } from "../src/reporting/hostReport.ts";
import { LiveReportingApi } from "../src/reporting/liveReportingApi.ts";
import { MockReportingApi, ReportingApiError, TEMPLATES } from "../src/reporting/mockReportingApi.ts";
import { CanvasViewerAdapter } from "../src/viewer/mockViewerAdapter.ts";

const scan = "chest-ct" as const;
const defaults = TEMPLATES[scan].defaults;
const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const lesion = () => {
  const viewer = new CanvasViewerAdapter(scan);
  viewer.measureLesion();
  return viewer.listAnnotations();
};

function liveApi(values: () => unknown[], itemId = true) {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/StructuredReport", "");
    calls.push({ method: String(init.method), path, body: init.body ? JSON.parse(String(init.body)) : {} });
    if (path === "/Generate") return new Response(JSON.stringify(values()));
    return new Response(JSON.stringify(itemId ? { reportID: "r-1", itemID: "i-" + calls.length } : { reportID: "r-1" }));
  }) as unknown as typeof fetch;
  return { calls, api: new LiveReportingApi({ baseUrl: "https://api.example.org", token: "t", fetchImpl }) };
}
const field = (id: string, value: string) => ({ xpath: "//section[@data-section-name='" + id.toUpperCase() + "']", value });

test("panel, mock: Generate keeps typed text in every section", async () => {
  const api = new MockReportingApi();
  const { reportId } = await api.createReport(scan);
  const typed = { ...defaults, indication: "Known cancer.", findings: "Large left lung mass.", impression: "Cancer.", recommendation: "Biopsy." };
  const r = await api.generate(reportId, [], [], { sections: typed, generated: defaults });
  assert.deepEqual(r.sections, typed);
  assert.deepEqual(mergeGenerated(typed, defaults, r.values).form, typed);
});

test("panel, mock: no normal sentence next to a dictated impression", async () => {
  const api = new MockReportingApi();
  const { reportId } = await api.createReport(scan);
  const r = await api.generate(reportId, [], ["Impression: lung cancer."], { sections: defaults, generated: defaults });
  assert.equal(r.sections.findings, "");
  assert.equal(r.sections.impression, "1. Lung cancer.");
  // With nothing typed, dictated or measured, the normal sentence is still there.
  const empty = await api.generate(reportId, [], [], { sections: defaults, generated: defaults });
  assert.equal(empty.values.findings, "No acute cardiopulmonary abnormality.");
});

test("panel, live: typed text is sent to Generate, and kept", async () => {
  const { api, calls } = liveApi(() => [field("findings", "AI findings."), field("impression", "AI impression.")]);
  const { reportId } = await api.createReport(scan);
  const sections = { ...defaults, indication: "Known cancer.", findings: "Large left lung mass.", impression: "Cancer." };
  const r = await api.generate(reportId, [], [], { sections, generated: defaults });
  assert.deepEqual(calls.filter((c) => c.path === "/StructuredReportItem").map((c) => c.body.itemText), ["Large left lung mass."]);
  const template = JSON.stringify(calls.find((c) => c.path === "/Generate")?.body);
  assert.match(template, /Known cancer\./);
  assert.match(template, />Cancer\.</);
  assert.doesNotMatch(template, /Screening/);
  assert.match(r.sections.findings, /Large left lung mass\.[\s\S]*AI findings\./);
  assert.equal(r.sections.indication, "Known cancer.");
});

test("panel, live: a deleted measurement is removed from the report on the server", async () => {
  const { api, calls } = liveApi(() => [field("findings", "AI findings.")]);
  const { reportId } = await api.createReport(scan);
  await api.generate(reportId, lesion(), ["Line."]);
  await api.generate(reportId, [], ["Line."]);
  assert.equal(calls.filter((c) => c.method === "DELETE").length, 1);
  assert.equal(calls.at(-1)?.path, "/Generate", "removed before the next Generate");
});

test("panel, live: an item without an ID stops Generate with a clear message", async () => {
  const { api } = liveApi(() => [], false);
  const { reportId } = await api.createReport(scan);
  await api.generate(reportId, lesion(), []);
  await assert.rejects(api.generate(reportId, [], []), (e: unknown) => e instanceof ReportingApiError && /by hand/.test(e.detail));
});

test("panel, live: empty answers never delete text", async () => {
  let values: unknown[] = [];
  const { api } = liveApi(() => values);
  const { reportId } = await api.createReport(scan);
  const draft = { sections: { ...defaults, findings: "Saved findings." }, generated: { ...defaults, findings: "Saved findings." } };
  for (values of [[], [field("findings", "")], [field("findings", "  ")]]) {
    const r = await api.generate(reportId, [], [], draft);
    assert.deepEqual(r.values, {});
    assert.equal(r.sections.findings, "Saved findings.");
  }
});

test("viewer: annotation IDs are never used twice, also not by a new viewer", () => {
  const ids = [...lesion(), ...lesion()].map((a) => a.id);
  assert.equal(new Set(ids).size, 2);
  const viewer = new CanvasViewerAdapter(scan);
  const point = { x: 0.5, y: 0.5 };
  assert.match(viewer.addPin(point).label ?? "", /^F1 /);
  viewer.setScan("brain-mri");
  viewer.setScan(scan);
  assert.match(viewer.addPin(point).label ?? "", /^F2 /);
});

test("top bar: the API address and token are used only after Apply", () => {
  const bar = read("src/shared/TopBar.tsx");
  assert.doesNotMatch(bar, /api\.set(BaseUrl|Token)/);
  assert.match(bar, /onSubmit=[\s\S]*api\.apply\(\{ mode: "live"/);
});

test("example code: names and versions match @hartren/reporting-ui 0.2.2", () => {
  const example = read("inline-react/src/App.example.tsx");
  const name = /export function (\w+)/.exec(example)?.[1] ?? "?";
  assert.ok(read("inline-react/README.md").includes("<" + name + " "));
  assert.doesNotMatch(example, /React 18\/19|MockViewerAdapter|string \| null/);
});

test("panel: Generate uses the chosen template, not the study's own", async () => {
  const form = { ...TEMPLATES["brain-mri"].defaults };
  const draft = { sections: form, generated: form, template: "brain-mri" } as const;
  const mock = new MockReportingApi();
  const made = await mock.generate((await mock.createReport(scan)).reportId, [], [], draft);
  assert.equal(made.scan, scan);
  assert.equal(made.values.findings, "No acute intracranial abnormality.");

  const { api, calls } = liveApi(() => [field("findings", "AI findings.")]);
  await api.generate((await api.createReport(scan)).reportId, [], [], draft);
  assert.match(JSON.stringify(calls.find((c) => c.path === "/Generate")?.body), /sdk-examples-brain-mri/);
});

test("panel: Save Draft keeps a Preliminary report preliminary, in mock and live", async () => {
  for (const api of [new MockReportingApi(), liveApi(() => []).api]) {
    const { reportId } = await api.createReport(scan);
    const sections = { ...defaults, impression: "Nodule." };
    assert.equal((await api.saveDraft(reportId, sections)).status, "Draft");
    assert.equal((await api.prelim(reportId, sections)).status, "Preliminary");
    assert.equal((await api.saveDraft(reportId, sections)).status, "Preliminary");
  }
});
