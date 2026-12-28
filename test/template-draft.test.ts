import test from "node:test";
import assert from "node:assert/strict";
import { TemplateDraftStore, type SaveTarget } from "../src/template/templateDraft.ts";
import { LiveTemplateApi, MockTemplateApi } from "../src/template/templateApi.ts";
import {
  MODALITIES,
  changeFieldType,
  countMissingFields,
  createField,
  defaultAfterOptionsEdit,
  fileNameFor,
  parseOptions,
  previewValues,
  removeSection,
  repeatedLabels,
  starterTemplate,
  templateProblems,
  templateToHtml,
  updateField,
  updateMeta,
  updateSection,
  validateForSign,
  type ReportTemplateDoc,
} from "../src/template/templateModel.ts";

const mock = (): SaveTarget => ({ id: "mock", client: new MockTemplateApi() });
const field = (doc: ReportTemplateDoc, id: string) => doc.sections.flatMap((s) => s.fields).find((f) => f.id === id)!;

/** A client whose save ends when the test says so. */
function slow(id = "mock") {
  let finish!: () => void;
  const wait = new Promise<void>((r) => (finish = r));
  const inner = new MockTemplateApi();
  const target: SaveTarget = {
    id,
    client: { list: () => inner.list(), saveTemplate: async (doc) => (await wait, inner.saveTemplate(doc)) },
  };
  return { target, finish };
}

test("options: text is split into clean, unique names", () => {
  assert.deepEqual(parseOptions("Solid, Mixed type"), ["Solid", "Mixed type"]);
  assert.deepEqual(parseOptions("Solid, , Solid,"), ["Solid"]);
});

test("options: a default that is being corrected is kept, a removed one is not", () => {
  const before = { options: ["PA and lateral", "PA only"], defaultValue: "PA and lateral" };
  assert.equal(defaultAfterOptionsEdit(before, ["PAx and lateral", "PA only"]), "PAx and lateral");
  assert.equal(defaultAfterOptionsEdit(before, ["PA and lateral", "PA only", "AP"]), "PA and lateral");
  assert.equal(defaultAfterOptionsEdit(before, ["PA only"]), "");
  assert.equal(defaultAfterOptionsEdit(before, ["PA only", "AP"]), "");
  assert.equal(defaultAfterOptionsEdit({ ...before, defaultValue: "" }, ["A", "PA only"]), "");
});

test("field type: a default that does not fit the new type is cleared", () => {
  const text = { ...createField("textarea"), defaultValue: "Axial CT.\nNo contrast." };
  assert.equal(changeFieldType(text, "number").defaultValue, "");
  assert.equal(changeFieldType({ ...text, defaultValue: "6" }, "number").defaultValue, "6");
  assert.equal(changeFieldType(text, "text").defaultValue, "Axial CT. No contrast.");
  assert.deepEqual(changeFieldType(text, "select").options, ["Option 1", "Option 2"]);
  assert.equal(changeFieldType(text, "select").defaultValue, "");
  assert.equal(changeFieldType({ ...createField("checkbox"), defaultValue: "true" }, "text").defaultValue, "");
});

test("preview: defaults show until a value is typed, and a removed option is not kept", () => {
  const ct = starterTemplate("chest-ct");
  const changed = updateField(ct, "ct-impression", "ct-impression-text", { defaultValue: "No nodule." });
  assert.equal(previewValues(changed, {})["ct-impression-text"], "No nodule.");
  assert.equal(previewValues(changed, { "ct-impression-text": "" })["ct-impression-text"], "");
  assert.equal(previewValues(ct, { "ct-nodule-type": "Solid" })["ct-nodule-type"], "Solid");
  const fewer = updateField(ct, "ct-findings", "ct-nodule-type", { options: ["Part-solid"] });
  assert.equal(previewValues(fewer, { "ct-nodule-type": "Solid" })["ct-nodule-type"], "");
});

test("checks: an unusable template can be neither signed nor saved, in Mock and in Live", async () => {
  const ct = starterTemplate("chest-ct");
  const empty = ct.sections.reduce((d, s) => removeSection(d, s.id), ct);
  const noField = { ...ct, sections: ct.sections.map((s) => (s.required ? { ...s, fields: [] } : s)) };
  const noName = updateSection(ct, "ct-impression", { name: " " });
  for (const doc of [empty, noField, noName]) assert.equal(validateForSign(doc, {}).status, 400);
  const bad = [empty, noField, noName, updateMeta(ct, { title: " " }), updateMeta(ct, { templateId: "" }), updateMeta(ct, { templateId: ".." })];
  let sent = 0;
  const fetchImpl = (async () => (sent++, new Response("", { status: 200 }))) as typeof fetch;
  const live = new LiveTemplateApi({ baseUrl: "https://api.example.hartren.com", token: "t", fetchImpl });
  for (const doc of bad) {
    assert.ok(templateProblems(doc).length > 0);
    await assert.rejects(new MockTemplateApi().saveTemplate(doc), { status: 400 });
    await assert.rejects(live.saveTemplate(doc), { status: 400 });
  }
  assert.equal(sent, 0);
  assert.deepEqual(templateProblems(ct), []);
});

test("checks: fields with the same label are counted one by one and reported", () => {
  let doc = starterTemplate("chest-ct");
  doc = updateField(doc, "ct-findings", "ct-nodule-type", { label: "Side", required: true });
  doc = updateField(doc, "ct-findings", "ct-nodule-side", { label: "Side", required: true });
  assert.deepEqual(repeatedLabels(doc), ["Side"]);
  assert.equal(countMissingFields(doc, previewValues(doc, {})), 3);
  assert.deepEqual(validateForSign(doc, previewValues(doc, {})).missingFields, ["Side", "Impression"]);
});

test("live: an HTML error page is not shown as the message", async () => {
  const fetchImpl = (async () => new Response("<html><h1>Bad gateway</h1></html>", { status: 502 })) as typeof fetch;
  const live = new LiveTemplateApi({ baseUrl: "https://api.example.hartren.com", token: "t", fetchImpl });
  await assert.rejects(live.saveTemplate(starterTemplate("chest-ct")), { message: "The Hartren API answered HTTP 502." });
});

test("stored file: checkbox container with a value, creation date, file name, modalities", () => {
  const mr = starterTemplate("brain-mri");
  const html = templateToHtml(mr);
  assert.match(html, /<span id="mr-contrast" data-field-id="mr-contrast" data-field-type="CHECKBOX"/);
  assert.match(html, /<input type="checkbox" id="mr-contrast-yes" data-field-id="mr-contrast"[^>]* value="Yes">/);
  assert.match(templateToHtml(updateField(mr, "mr-technique", "mr-contrast", { defaultValue: "true" })), /value="Yes" checked>/);
  assert.match(templateToHtml(updateMeta(mr, { created: "2026-12-25T10:00:00.000Z" })), /dcterms.created" content="2026-12-25T10:00:00.000Z"/);
  assert.equal(fileNameFor("胸部CT"), "胸部ct");
  assert.equal(fileNameFor("Chest CT — Lung / Nodule"), "chest-ct-lung-nodule");
  assert.equal(MODALITIES.length, 12);
});

test("draft: the sign result goes away when the template changes", () => {
  const store = new TemplateDraftStore();
  store.setValue("ct-impression-text", "Normal.");
  assert.equal(store.validate().status, 200);
  store.edit(updateSection(store.get().doc, "ct-findings", { required: true }));
  assert.equal(store.get().signCheck, null);
  assert.equal(store.validate().status, 409);
});

test("draft: unsaved changes are not replaced without a question", () => {
  const store = new TemplateDraftStore();
  assert.equal(store.open({ kind: "starter", id: "brain-mri" }), true, "nothing to lose");
  store.setTitle("My work");
  assert.equal(store.open({ kind: "starter", id: "chest-ct" }), false);
  assert.equal(store.get().doc.meta.title, "My work");
  assert.equal(store.get().question?.kind, "discard");
  assert.equal(store.open({ kind: "starter", id: "chest-ct" }, true), true);
  assert.equal(store.get().doc.meta.title, "Chest CT — Lung Nodule");
  assert.equal(store.get().dirty, false);
});

test("draft: a removed section or field comes back, and later changes stay", () => {
  const store = new TemplateDraftStore();
  const names = () => store.get().doc.sections.map((s) => s.name);
  const before = names();
  store.removeSection("ct-findings");
  store.setTitle("Later change");
  store.undoRemove();
  assert.deepEqual(names(), before);
  assert.equal(store.get().doc.meta.title, "Later change");
  store.removeField("ct-findings", "ct-nodule-type");
  store.undoRemove();
  assert.equal(store.get().doc.sections[2].fields[1].id, "ct-nodule-type");
});

test("draft: every new template has its own id, and the id follows the title until it is saved", async () => {
  const store = new TemplateDraftStore();
  const first = store.get().doc.meta.templateId;
  assert.match(first, /^sdk-examples-chest-ct-lung-nodule-[a-z0-9]{6}$/);
  assert.notEqual(new TemplateDraftStore().get().doc.meta.templateId, first);
  store.setTitle("Knee MRI");
  const id = store.get().doc.meta.templateId;
  assert.match(id, /^sdk-examples-knee-mri-[a-z0-9]{6}$/);
  await store.save(mock());
  store.setTitle("Knee MRI v2");
  assert.equal(store.get().doc.meta.templateId, id);

  const own = new TemplateDraftStore();
  own.setTemplateId("my-id");
  own.setTitle("Other");
  assert.equal(own.get().doc.meta.templateId, "my-id");
});

test("draft: a renamed template asks before it replaces the original", async () => {
  const store = new TemplateDraftStore();
  await store.save(mock());
  const original = store.get().savedAs!;
  store.setTitle("Knee MRI");
  assert.equal((await store.save(mock())).status, "asked");
  assert.equal(store.get().savedList.length, 1);
  const outcome = await store.save(mock(), "new");
  assert.equal(outcome.status, "saved");
  const [knee, chest] = store.get().savedList;
  assert.equal(chest, original);
  assert.equal(knee.title, "Knee MRI");
  assert.equal(knee.version, "1.0");
  assert.notEqual(knee.templateId, chest.templateId);

  store.setTitle("Knee MRI right");
  assert.equal((await store.save(mock())).status, "asked");
  assert.equal((await store.save(mock(), "replace")).status, "saved");
  store.edit(updateMeta(store.get().doc, { bodyPart: "Knee" }));
  assert.equal((await store.save(mock())).status, "saved", "asked once per new name");
});

test("draft: the version changes only when the template does, and a used version is not taken silently", async () => {
  const store = new TemplateDraftStore();
  await store.save(mock());
  assert.equal(store.get().doc.meta.version, "1.0");
  assert.equal((await store.save(mock())).status, "unchanged");
  assert.equal(store.get().savedList.length, 1);
  store.edit(updateMeta(store.get().doc, { bodyPart: "Lung" }));
  assert.equal(store.get().doc.meta.version, "1.1");
  await store.save(mock());
  store.edit(updateMeta(store.get().doc, { version: "1.0" }));
  assert.equal((await store.save(mock())).status, "asked");
  // Opening the older version again continues after the newest one.
  store.open({ kind: "saved", entry: store.get().savedList[1] }, true);
  assert.equal(store.get().doc.meta.bodyPart, "Chest");
  store.edit(updateMeta(store.get().doc, { bodyPart: "Thorax" }));
  assert.equal(store.get().doc.meta.version, "1.2");
});

test("draft: changes made during a save stay unsaved", async () => {
  const store = new TemplateDraftStore();
  const { target, finish } = slow();
  const saving = store.save(target);
  store.setTitle("Typed while saving");
  finish();
  await saving;
  const { dirty, doc, savedAs } = store.get();
  assert.equal(dirty, true);
  assert.equal(savedAs?.title, "Chest CT — Lung Nodule");
  assert.equal(doc.meta.title, "Typed while saving");
  assert.equal(doc.meta.templateId, savedAs?.templateId);
  assert.equal(doc.meta.version, "1.1");
});

test("draft: a template opened during a save is not marked as saved", async () => {
  const store = new TemplateDraftStore();
  const { target, finish } = slow();
  const saving = store.save(target);
  store.open({ kind: "starter", id: "brain-mri" });
  finish();
  await saving;
  assert.equal(store.get().savedAs, null);
  assert.equal(store.get().doc.meta.version, "1.0");
  assert.equal(store.get().savedList.length, 1);
});

test("draft: a failed save keeps the work, and Mock saves do not count for Live", async () => {
  const store = new TemplateDraftStore();
  await store.save(mock());
  const failing: SaveTarget = { id: "https://api.example", client: { list: () => [], saveTemplate: async () => Promise.reject(new Error("down")) } };
  assert.deepEqual(await store.save(failing), { status: "failed", message: "down" });
  assert.equal(store.get().saveError, "down");
  assert.equal(store.get().saving, false);
  assert.equal((await store.save({ ...failing, problem: "No token." })).status, "failed");
  assert.equal(store.get().saveError, "No token.");
  assert.equal(store.get().savedList.length, 1);
  assert.equal(field(store.get().savedList[0].doc, "ct-nodule-size").unit, "mm");
});
