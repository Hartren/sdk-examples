import test from "node:test";
import assert from "node:assert/strict";
import {
  STARTERS,
  addField,
  addSection,
  bumpVersion,
  createField,
  createSection,
  defaultPreviewValues,
  missingRequiredFields,
  moveField,
  moveSection,
  removeField,
  removeSection,
  starterTemplate,
  templateToHtml,
  templateToJson,
  updateField,
  updateMeta,
  updateSection,
  validateForSign,
} from "../src/template/templateModel.ts";
import { LiveTemplateApi, MockTemplateApi } from "../src/template/templateApi.ts";
import { ReportingApiError } from "../src/reporting/mockReportingApi.ts";

test("template: starters load with metadata and sections", () => {
  assert.deepEqual(
    STARTERS.map((s) => s.label),
    ["Chest CT — Lung Nodule", "Brain MRI — Routine", "Chest X-Ray — 2-View", "Start Blank"]
  );
  const ct = starterTemplate("chest-ct");
  assert.equal(ct.meta.title, "Chest CT — Lung Nodule");
  assert.equal(ct.meta.modality, "CT");
  assert.deepEqual(
    ct.sections.map((s) => s.name),
    ["Indication", "Technique", "Findings", "Impression", "Recommendation"]
  );
  assert.equal(ct.sections.find((s) => s.name === "Impression")?.required, true);
});

test("template: add, reorder and remove sections", () => {
  const base = starterTemplate("blank");
  const added = addSection(base, createSection("Comparison", "comparison"), 0);
  assert.deepEqual(added.sections.map((s) => s.name), ["Comparison", "Findings", "Impression"]);
  assert.equal(base.sections.length, 2, "input is not mutated");

  const moved = moveSection(added, added.sections[0].id, 1);
  assert.deepEqual(moved.sections.map((s) => s.name), ["Findings", "Comparison", "Impression"]);
  // Moving past an edge is a no-op.
  assert.deepEqual(moveSection(moved, moved.sections[0].id, -1).sections.map((s) => s.name), ["Findings", "Comparison", "Impression"]);

  const removed = removeSection(moved, moved.sections[1].id);
  assert.deepEqual(removed.sections.map((s) => s.name), ["Findings", "Impression"]);

  const renamed = updateSection(removed, removed.sections[0].id, { name: "Lung findings", required: true });
  assert.equal(renamed.sections[0].name, "Lung findings");
  assert.equal(renamed.sections[0].required, true);
});

test("template: add, reorder, edit and remove fields", () => {
  const base = starterTemplate("chest-ct");
  const findings = base.sections.find((s) => s.name === "Findings")!;
  const withNumber = addField(base, findings.id, createField("number", "Nodule volume"));
  const f = withNumber.sections.find((s) => s.id === findings.id)!.fields;
  assert.equal(f.length, findings.fields.length + 1);
  assert.equal(f.at(-1)?.label, "Nodule volume");
  assert.deepEqual(createField("select").options, ["Option 1", "Option 2"]);

  const last = f.at(-1)!;
  const up = moveField(withNumber, findings.id, last.id, -1);
  const upFields = up.sections.find((s) => s.id === findings.id)!.fields;
  assert.equal(upFields.at(-2)?.id, last.id);

  const edited = updateField(up, findings.id, last.id, { required: true, unit: "cm3", defaultValue: "1" });
  const editedField = edited.sections.find((s) => s.id === findings.id)!.fields.find((x) => x.id === last.id)!;
  assert.equal(editedField.required, true);
  assert.equal(editedField.unit, "cm3");

  const removed = removeField(edited, findings.id, last.id);
  assert.equal(removed.sections.find((s) => s.id === findings.id)!.fields.length, findings.fields.length);
});

test("template: required-to-sign validation lists empty required fields", () => {
  const ct = starterTemplate("chest-ct");
  const defaults = defaultPreviewValues(ct);
  // Chest CT starter: the Impression section is required and starts empty.
  assert.deepEqual(missingRequiredFields(ct, defaults), ["Impression"]);
  const refused = validateForSign(ct, defaults);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.missingFields, ["Impression"]);
  assert.match(refused.message, /before signing/);

  const filled = { ...defaults, "ct-impression-text": "1. Solid pulmonary nodule." };
  assert.deepEqual(missingRequiredFields(ct, filled), []);
  assert.equal(validateForSign(ct, filled).status, 200);

  // Marking a section required makes all of its fields required; whitespace does not count as a value.
  const findings = ct.sections.find((s) => s.name === "Findings")!;
  const strict = updateSection(ct, findings.id, { required: true });
  const cleared = { ...filled, "ct-findings-text": "   ", "ct-nodule-type": "", "ct-nodule-size": "6" };
  assert.deepEqual(missingRequiredFields(strict, cleared), ["Findings", "Nodule type", "Laterality"]);

  // A required checkbox is missing until checked.
  const mr = starterTemplate("brain-mri");
  const contrastSection = mr.sections.find((s) => s.name === "Technique")!;
  const withContrast = updateField(mr, contrastSection.id, "mr-contrast", { required: true });
  const mrValues = { ...defaultPreviewValues(withContrast), "mr-impression-text": "Normal." };
  assert.deepEqual(missingRequiredFields(withContrast, mrValues), ["Contrast administered"]);
  assert.deepEqual(missingRequiredFields(withContrast, { ...mrValues, "mr-contrast": "true" }), []);
});

test("template: JSON and stored HTML serialization", () => {
  const ct = starterTemplate("chest-ct");
  const json = JSON.parse(templateToJson(ct));
  assert.equal(json.templateId, "sdk-examples-chest-ct-lung-nodule");
  assert.equal(json.modality, "CT");
  assert.equal(json.bodyPart, "Chest");
  assert.equal(json.sections.length, 5);
  const type = json.sections[2].fields.find((f: { id: string }) => f.id === "ct-nodule-type");
  assert.deepEqual(type.options, ["Solid", "Part-solid", "Ground-glass"]);
  assert.equal(json.sections[2].fields.find((f: { id: string }) => f.id === "ct-nodule-size").unit, "mm");
  assert.equal(json.sections[3].required, true);
  assert.equal(templateToJson(ct), templateToJson(starterTemplate("chest-ct")), "stable output");

  const html = templateToHtml(updateMeta(ct, { title: 'CT <Chest> & "Nodule"' }), new Date(0));
  assert.match(html, /<meta name="dcterms.title" content="CT &lt;Chest&gt; &amp; &quot;Nodule&quot;">/);
  assert.match(html, /<meta name="dcterms.version" content="1.0">/);
  assert.match(html, /<meta name="hartren.modality" content="CT">/);
  assert.match(html, /<section id="ct-impression" data-section-name="Impression" data-section-required="true">/);
  assert.match(html, /data-field-id="ct-impression-text" data-field-type="TEXTAREA"[^>]*data-field-required="true"/);
  assert.match(html, /data-field-id="ct-nodule-type" data-field-type="SELECT"/);
  assert.match(html, /<option value="Solid">Solid<\/option>/);
  assert.match(html, /data-field-id="ct-nodule-size" data-field-type="NUMBER" [^>]*data-field-unit="mm"/);
});

test("template: version bump", () => {
  assert.equal(bumpVersion("1.0"), "1.1");
  assert.equal(bumpVersion("2.9"), "2.10");
  assert.equal(bumpVersion("3"), "4");
  assert.equal(bumpVersion(""), "1.0.1");
});

test("template: mock save keeps an in-memory list", async () => {
  const mock = new MockTemplateApi();
  const ct = starterTemplate("chest-ct");
  const saved = await mock.saveTemplate(ct);
  assert.equal(saved.mode, "mock");
  assert.equal(saved.status, 200);
  assert.equal(saved.version, "1.0");
  await mock.saveTemplate(updateMeta(ct, { version: "1.1" }));
  assert.deepEqual(mock.list().map((s) => s.version), ["1.1", "1.0"]);
  await assert.rejects(mock.saveTemplate(updateMeta(ct, { title: "  " })), (e: unknown) => e instanceof ReportingApiError && e.status === 400);
});

test("template: live save PUTs the stored HTML with the bearer token and traces without it", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const traces: unknown[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response("", { status: 200 });
  }) as typeof fetch;
  const live = new LiveTemplateApi({
    baseUrl: "https://api.example.hartren.com",
    token: "secret-token-xyz",
    fetchImpl,
    onTrace: (t) => traces.push(t),
  });
  const saved = await live.saveTemplate(starterTemplate("brain-mri"));
  assert.equal(saved.mode, "live");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.example.hartren.com/api/StructuredReportTemplate/sdk-examples-brain-mri-routine");
  assert.equal(calls[0].init.method, "PUT");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer secret-token-xyz");
  assert.equal(headers["Content-Type"], "text/plain");
  assert.match(String(calls[0].init.body), /data-section-name="Impression"/);
  assert.equal(traces.length, 1);
  assert.ok(!JSON.stringify(traces).includes("secret-token-xyz"), "trace does not include the token");
  assert.equal(live.list().length, 1);

  await live.saveTemplate(starterTemplate("brain-mri"), "tenant");
  assert.match(calls[1].url, /\?owner=tenant$/);
});

test("template: live save maps errors and refuses to send without a token", async () => {
  const forbidden = (async () => new Response(JSON.stringify({ message: "Tenant admin role required" }), { status: 403 })) as typeof fetch;
  const live = new LiveTemplateApi({ baseUrl: "https://api.example.hartren.com/api", token: "t", fetchImpl: forbidden });
  await assert.rejects(
    live.saveTemplate(starterTemplate("chest-xr")),
    (e: unknown) => e instanceof ReportingApiError && e.status === 403 && /Tenant admin role required/.test(e.message)
  );

  let called = false;
  const spy = (async () => {
    called = true;
    return new Response("", { status: 200 });
  }) as typeof fetch;
  const noToken = new LiveTemplateApi({ baseUrl: "https://api.example.hartren.com", token: "", fetchImpl: spy });
  await assert.rejects(noToken.saveTemplate(starterTemplate("chest-xr")), (e: unknown) => e instanceof ReportingApiError && e.status === 401);
  assert.equal(called, false);
});
