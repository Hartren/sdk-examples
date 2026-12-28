/**
 * Template authoring model for the Template Builder demo.
 *
 * The shape mirrors the Hartren template builder: a template has metadata (title, modality,
 * body part, description, version) and an ordered list of sections; each section holds an ordered
 * list of fields. A field has a type (text, textarea, select, number, checkbox), a default value,
 * a placeholder, options (select), and a "required to sign" flag. A section can also be marked
 * required to sign, which makes every field in it required.
 *
 * Two serializations are produced:
 *  - JSON: the structured model, for reading and for copying into your own code.
 *  - HTML: the stored template document the Hartren template library keeps
 *    (PUT /api/StructuredReportTemplate/{templateId}), with dcterms metadata in <head>,
 *    data-section-name / data-section-required on <section>, and data-field-type /
 *    data-field-required on each field.
 *
 * All helpers are pure: they return a new template and never change the input.
 */

/** DICOM modality codes, in the order of the Hartren template builder. */
export const MODALITIES = ["CT", "MR", "CR", "DX", "US", "NM", "PT", "MG", "BMD", "RF", "XA", "OT"] as const;
export type Modality = (typeof MODALITIES)[number];

export const MODALITY_LABELS: Record<Modality, string> = {
  CT: "CT",
  MR: "MRI",
  CR: "X-ray (CR)",
  DX: "X-ray (DX)",
  US: "Ultrasound",
  NM: "Nuclear medicine",
  PT: "PET",
  MG: "Mammography",
  BMD: "Bone density",
  RF: "Fluoroscopy",
  XA: "Angiography",
  OT: "Other",
};

export const FIELD_TYPES = ["text", "textarea", "select", "number", "checkbox"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: "Single line text",
  textarea: "Multiline text",
  select: "Dropdown",
  number: "Number",
  checkbox: "Checkbox",
};

export type SectionKind =
  | "clinical-information"
  | "procedure"
  | "comparison"
  | "findings"
  | "impression"
  | "recommendation"
  | "other";

export interface TemplateField {
  readonly id: string;
  readonly type: FieldType;
  readonly label: string;
  /** Default value shown when a report starts from this template (for checkbox: "true" or ""). */
  readonly defaultValue: string;
  readonly placeholder: string;
  readonly options: readonly string[];
  readonly required: boolean;
  /** Optional unit shown after a number field, e.g. "mm". */
  readonly unit?: string;
}

export interface TemplateSection {
  readonly id: string;
  readonly name: string;
  readonly kind: SectionKind;
  readonly required: boolean;
  readonly fields: readonly TemplateField[];
}

export interface TemplateMeta {
  readonly templateId: string;
  readonly title: string;
  readonly modality: Modality;
  readonly bodyPart: string;
  readonly description: string;
  readonly version: string;
  /** When the template was first created (ISO date). Later saves keep it. */
  readonly created?: string;
}

export interface ReportTemplateDoc {
  readonly meta: TemplateMeta;
  readonly sections: readonly TemplateSection[];
}

let idCounter = 0;
/** Short unique id for a new section or field. */
export function newId(prefix: string): string {
  idCounter += 1;
  return prefix + "-" + idCounter.toString(36) + Math.random().toString(36).slice(2, 5);
}

export function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "template";
}

/** File name for a title. Letters of every language are kept. */
export function fileNameFor(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return s || "template";
}

/** Template id made from the title. The suffix keeps two templates with the same title apart. */
export function templateIdFor(title: string, suffix: string): string {
  return "sdk-examples-" + slugify(title) + "-" + suffix;
}

function field(
  id: string,
  type: FieldType,
  label: string,
  extra: Partial<Omit<TemplateField, "id" | "type" | "label">> = {}
): TemplateField {
  return {
    id,
    type,
    label,
    defaultValue: extra.defaultValue ?? "",
    placeholder: extra.placeholder ?? "",
    options: extra.options ?? [],
    required: extra.required ?? false,
    ...(extra.unit ? { unit: extra.unit } : {}),
  };
}

function section(
  id: string,
  name: string,
  kind: SectionKind,
  fields: TemplateField[],
  required = false
): TemplateSection {
  return { id, name, kind, required, fields };
}

/* ---------------------------------------------------------------------------------------------
 * Starter templates
 * ------------------------------------------------------------------------------------------- */

export type StarterId = "chest-ct" | "brain-mri" | "chest-xr" | "blank";

export interface StarterTemplate {
  readonly id: StarterId;
  readonly label: string;
  readonly build: () => ReportTemplateDoc;
}

export const STARTERS: readonly StarterTemplate[] = [
  {
    id: "chest-ct",
    label: "Chest CT — Lung Nodule",
    build: () => ({
      meta: {
        templateId: "sdk-examples-chest-ct-lung-nodule",
        title: "Chest CT — Lung Nodule",
        modality: "CT",
        bodyPart: "Chest",
        description: "Structured follow-up report for pulmonary nodules.",
        version: "1.0",
      },
      sections: [
        section("ct-indication", "Indication", "clinical-information", [
          field("ct-indication-text", "textarea", "Indication", {
            defaultValue: "Screening / evaluation of pulmonary nodule.",
            placeholder: "Reason for the study",
          }),
        ]),
        section("ct-technique", "Technique", "procedure", [
          field("ct-technique-text", "textarea", "Technique", {
            defaultValue: "Axial CT of the chest performed without intravenous contrast.",
          }),
        ]),
        section("ct-findings", "Findings", "findings", [
          field("ct-findings-text", "textarea", "Findings", {
            defaultValue: "No pleural effusion or pneumothorax. Mediastinum is unremarkable.",
            placeholder: "Describe lungs, pleura and mediastinum",
          }),
          field("ct-nodule-type", "select", "Nodule type", {
            options: ["Solid", "Part-solid", "Ground-glass"],
            placeholder: "Select nodule type",
          }),
          field("ct-nodule-size", "number", "Largest nodule, long axis", { unit: "mm", placeholder: "0" }),
          field("ct-nodule-side", "select", "Laterality", {
            options: ["Right", "Left", "Bilateral"],
            placeholder: "Select side",
          }),
        ]),
        section(
          "ct-impression",
          "Impression",
          "impression",
          [field("ct-impression-text", "textarea", "Impression", { placeholder: "Numbered impression" })],
          true
        ),
        section("ct-recommendation", "Recommendation", "recommendation", [
          field("ct-recommendation-text", "textarea", "Recommendation", {
            defaultValue: "Follow-up CT chest as per Fleischner Society guidelines.",
          }),
        ]),
      ],
    }),
  },
  {
    id: "brain-mri",
    label: "Brain MRI — Routine",
    build: () => ({
      meta: {
        templateId: "sdk-examples-brain-mri-routine",
        title: "Brain MRI — Routine",
        modality: "MR",
        bodyPart: "Brain",
        description: "Routine MRI of the brain.",
        version: "1.0",
      },
      sections: [
        section("mr-indication", "Indication", "clinical-information", [
          field("mr-indication-text", "textarea", "Indication", { defaultValue: "Headache." }),
        ]),
        section("mr-technique", "Technique", "procedure", [
          field("mr-technique-text", "textarea", "Technique", {
            defaultValue: "Multiplanar multisequence MRI of the brain without contrast.",
          }),
          field("mr-contrast", "checkbox", "Contrast administered"),
        ]),
        section("mr-findings", "Findings", "findings", [
          field("mr-findings-text", "textarea", "Findings", {
            defaultValue: "No acute infarct or hemorrhage. Ventricles are normal in size.",
          }),
        ]),
        section(
          "mr-impression",
          "Impression",
          "impression",
          [field("mr-impression-text", "textarea", "Impression", { placeholder: "Numbered impression" })],
          true
        ),
      ],
    }),
  },
  {
    id: "chest-xr",
    label: "Chest X-Ray — 2-View",
    build: () => ({
      meta: {
        templateId: "sdk-examples-chest-xray-2-view",
        title: "Chest X-Ray — 2-View",
        modality: "CR",
        bodyPart: "Chest",
        description: "Frontal and lateral chest radiograph.",
        version: "1.0",
      },
      sections: [
        section("xr-indication", "Indication", "clinical-information", [
          field("xr-indication-text", "textarea", "Indication", { defaultValue: "Cough." }),
        ]),
        section("xr-technique", "Technique", "procedure", [
          field("xr-views", "select", "Views", { defaultValue: "PA and lateral", options: ["PA and lateral", "PA only", "AP portable"] }),
        ]),
        section("xr-findings", "Findings", "findings", [
          field("xr-findings-text", "textarea", "Findings", {
            defaultValue: "Heart size is normal. Lungs are clear. No pleural effusion or pneumothorax.",
          }),
        ]),
        section(
          "xr-impression",
          "Impression",
          "impression",
          [field("xr-impression-text", "textarea", "Impression", { placeholder: "Impression" })],
          true
        ),
      ],
    }),
  },
  {
    id: "blank",
    label: "Start Blank",
    build: () => ({
      meta: {
        templateId: "sdk-examples-new-template",
        title: "New Template",
        modality: "CT",
        bodyPart: "",
        description: "",
        version: "1.0",
      },
      sections: [
        section("blank-findings", "Findings", "findings", [field("blank-findings-text", "textarea", "Findings")]),
        section("blank-impression", "Impression", "impression", [
          field("blank-impression-text", "textarea", "Impression", { required: true }),
        ]),
      ],
    }),
  },
];

export function starterTemplate(id: StarterId): ReportTemplateDoc {
  return (STARTERS.find((s) => s.id === id) ?? STARTERS[0]).build();
}

/* ---------------------------------------------------------------------------------------------
 * Editing helpers (pure)
 * ------------------------------------------------------------------------------------------- */

export function updateMeta(doc: ReportTemplateDoc, patch: Partial<TemplateMeta>): ReportTemplateDoc {
  return { ...doc, meta: { ...doc.meta, ...patch } };
}

export const SECTION_PRESETS: readonly { name: string; kind: SectionKind }[] = [
  { name: "Indication", kind: "clinical-information" },
  { name: "Technique", kind: "procedure" },
  { name: "Comparison", kind: "comparison" },
  { name: "Findings", kind: "findings" },
  { name: "Impression", kind: "impression" },
  { name: "Recommendation", kind: "recommendation" },
];

export function createSection(name: string, kind: SectionKind = "other"): TemplateSection {
  return section(newId("sec"), name, kind, [createField("textarea", name)]);
}

export function createField(type: FieldType, label = "New field"): TemplateField {
  return field(newId("fld"), type, label, type === "select" ? { options: ["Option 1", "Option 2"] } : {});
}

function move<T>(list: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function mapSection(
  doc: ReportTemplateDoc,
  sectionId: string,
  fn: (s: TemplateSection) => TemplateSection
): ReportTemplateDoc {
  return { ...doc, sections: doc.sections.map((s) => (s.id === sectionId ? fn(s) : s)) };
}

export function addSection(doc: ReportTemplateDoc, s: TemplateSection, atIndex = doc.sections.length): ReportTemplateDoc {
  const sections = [...doc.sections];
  sections.splice(Math.max(0, Math.min(atIndex, sections.length)), 0, s);
  return { ...doc, sections };
}

export function removeSection(doc: ReportTemplateDoc, sectionId: string): ReportTemplateDoc {
  return { ...doc, sections: doc.sections.filter((s) => s.id !== sectionId) };
}

export function moveSection(doc: ReportTemplateDoc, sectionId: string, delta: -1 | 1): ReportTemplateDoc {
  return { ...doc, sections: move(doc.sections, doc.sections.findIndex((s) => s.id === sectionId), delta) };
}

export function updateSection(
  doc: ReportTemplateDoc,
  sectionId: string,
  patch: Partial<Omit<TemplateSection, "id" | "fields">>
): ReportTemplateDoc {
  return mapSection(doc, sectionId, (s) => ({ ...s, ...patch }));
}

export function addField(doc: ReportTemplateDoc, sectionId: string, f: TemplateField, atIndex = Infinity): ReportTemplateDoc {
  return mapSection(doc, sectionId, (s) => ({ ...s, fields: [...s.fields.slice(0, atIndex), f, ...s.fields.slice(atIndex)] }));
}

export function removeField(doc: ReportTemplateDoc, sectionId: string, fieldId: string): ReportTemplateDoc {
  return mapSection(doc, sectionId, (s) => ({ ...s, fields: s.fields.filter((f) => f.id !== fieldId) }));
}

export function moveField(doc: ReportTemplateDoc, sectionId: string, fieldId: string, delta: -1 | 1): ReportTemplateDoc {
  return mapSection(doc, sectionId, (s) => ({
    ...s,
    fields: move(s.fields, s.fields.findIndex((f) => f.id === fieldId), delta),
  }));
}

export function updateField(
  doc: ReportTemplateDoc,
  sectionId: string,
  fieldId: string,
  patch: Partial<Omit<TemplateField, "id">>
): ReportTemplateDoc {
  return mapSection(doc, sectionId, (s) => ({
    ...s,
    fields: s.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)),
  }));
}

/** Splits the text of the Options box. Empty and repeated names are left out. */
export function parseOptions(text: string): string[] {
  return [...new Set(text.split(",").map((o) => o.trim()).filter(Boolean))];
}

/**
 * The default option after the options were edited. `before` is the field as it was when the editing
 * started, so a default that is only being corrected follows its new name.
 */
export function defaultAfterOptionsEdit(before: Pick<TemplateField, "options" | "defaultValue">, options: readonly string[]): string {
  if (options.includes(before.defaultValue)) return before.defaultValue;
  const at = before.options.indexOf(before.defaultValue);
  const onlyRenamed = at >= 0 && options.length === before.options.length && options.every((o, i) => i === at || o === before.options[i]);
  return onlyRenamed ? options[at] : "";
}

/** What changes with the field type. A default that does not fit the new type is cleared. */
export function changeFieldType(f: TemplateField, type: FieldType): Partial<Omit<TemplateField, "id">> {
  const old = f.type === "checkbox" ? "" : f.defaultValue;
  switch (type) {
    case "number":
      return { type, defaultValue: old.trim() !== "" && Number.isFinite(Number(old)) ? old.trim() : "" };
    case "select": {
      const options = f.options.length > 0 ? f.options : createField("select").options;
      return { type, options, defaultValue: options.includes(old) ? old : "", unit: undefined };
    }
    case "checkbox":
      return { type, defaultValue: "", unit: undefined };
    case "text":
      return { type, defaultValue: old.replace(/\s*\n\s*/g, " "), unit: undefined };
    default:
      return { type, defaultValue: old, unit: undefined };
  }
}

/** "1.0" -> "1.1", "2" -> "3", anything else gets ".1" appended. */
export function bumpVersion(version: string): string {
  const v = version.trim();
  const m = /^(\d+)\.(\d+)$/.exec(v);
  if (m) return m[1] + "." + (Number(m[2]) + 1);
  if (/^\d+$/.test(v)) return String(Number(v) + 1);
  return (v || "1.0") + ".1";
}

/* ---------------------------------------------------------------------------------------------
 * Preview values and required-to-sign validation
 * ------------------------------------------------------------------------------------------- */

/** Values typed into the live preview, keyed by field id. */
export type PreviewValues = Readonly<Record<string, string>>;

export function defaultPreviewValues(doc: ReportTemplateDoc): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of doc.sections) for (const f of s.fields) out[f.id] = f.defaultValue;
  return out;
}

/** What the preview shows: the typed values, and the template's defaults everywhere else. */
export function previewValues(doc: ReportTemplateDoc, typed: PreviewValues): Record<string, string> {
  const out = defaultPreviewValues(doc);
  for (const s of doc.sections) {
    for (const f of s.fields) {
      const v = typed[f.id];
      if (v === undefined) continue;
      // An option that was renamed or removed cannot stay chosen.
      if (f.type === "select" && v !== "" && !f.options.includes(v)) continue;
      out[f.id] = v;
    }
  }
  return out;
}

export function isFieldEmpty(f: TemplateField, value: string | undefined): boolean {
  const v = (value ?? "").trim();
  if (f.type === "checkbox") return v !== "true";
  return v === "";
}

/** A field is required to sign when it is marked required, or its section is. */
export function isRequiredToSign(s: TemplateSection, f: TemplateField): boolean {
  return s.required || f.required;
}

/** The name a field has in messages: its label, or the section name when it has none. */
export function fieldName(s: TemplateSection, f: TemplateField): string {
  return f.label.trim() || s.name.trim();
}

/** Number of required-to-sign fields that are still empty. Fields with the same label count separately. */
export function countMissingFields(doc: ReportTemplateDoc, values: PreviewValues): number {
  return doc.sections.reduce((n, s) => n + s.fields.filter((f) => isRequiredToSign(s, f) && isFieldEmpty(f, values[f.id])).length, 0);
}

/** Problems in the sections and fields that make the template unusable for a report. */
export function structureProblems(doc: ReportTemplateDoc): string[] {
  const out: string[] = [];
  if (doc.sections.every((s) => s.fields.length === 0)) out.push("Add at least one section with a field.");
  doc.sections.forEach((s, i) => {
    const name = s.name.trim();
    if (!name) out.push("Give section " + (i + 1) + " a name.");
    if (s.required && s.fields.length === 0) out.push('Add a field to "' + (name || "section " + (i + 1)) + '", or make the section not required.');
    for (const f of s.fields) {
      if (f.type === "select" && f.options.length === 0) out.push('Add options to the dropdown "' + fieldName(s, f) + '".');
    }
  });
  return out;
}

/** Everything that has to be fixed before the template can be saved, in Mock and in Live mode. */
export function templateProblems(doc: ReportTemplateDoc): string[] {
  const out: string[] = [];
  const id = doc.meta.templateId.trim();
  if (!doc.meta.title.trim()) out.push("Give the template a title.");
  if (!id) out.push("Give the template an id.");
  // "." and ".." are removed from a web address, so the request would go to another route.
  else if (id === "." || id === "..") out.push('The template id cannot be "' + id + '".');
  return [...out, ...structureProblems(doc)];
}

/** Field labels that are used more than once. The API lists each label only once when Sign is refused. */
export function repeatedLabels(doc: ReportTemplateDoc): string[] {
  const names = doc.sections.flatMap((s) => s.fields.map((f) => fieldName(s, f))).filter(Boolean);
  return [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
}

/**
 * Labels of the required-to-sign fields that are still empty, one entry per label, in template order.
 * This is the list the Hartren API returns as missingFields when Sign is refused with HTTP 409.
 */
export function missingRequiredFields(doc: ReportTemplateDoc, values: PreviewValues): string[] {
  const out: string[] = [];
  for (const s of doc.sections) {
    for (const f of s.fields) {
      if (!isRequiredToSign(s, f)) continue;
      if (!isFieldEmpty(f, values[f.id])) continue;
      const label = fieldName(s, f);
      if (!out.includes(label)) out.push(label);
    }
  }
  return out;
}

export interface SignCheckResult {
  /** 400: the template itself has to be fixed first (this demo's own check). */
  readonly status: 200 | 400 | 409;
  readonly missingFields: readonly string[];
  readonly message: string;
}

/** Simulates Sign on a report started from this template. */
export function validateForSign(doc: ReportTemplateDoc, values: PreviewValues): SignCheckResult {
  const problems = structureProblems(doc);
  if (problems.length > 0) return { status: 400, missingFields: [], message: problems.join(" ") };
  const missing = missingRequiredFields(doc, values);
  if (missing.length === 0) return { status: 200, missingFields: [], message: "All required fields are filled. The report can be signed." };
  const one = missing.length === 1;
  return {
    status: 409,
    missingFields: missing,
    message:
      (one ? "This required field is empty." : "These required fields are empty.") +
      " Fill " +
      (one ? "it" : "them") +
      " in before signing.",
  };
}

/* ---------------------------------------------------------------------------------------------
 * Serialization
 * ------------------------------------------------------------------------------------------- */

/** Structured JSON of the authored template (stable key order, 2-space indent). */
export function templateToJson(doc: ReportTemplateDoc): string {
  return JSON.stringify(
    {
      templateId: doc.meta.templateId,
      title: doc.meta.title,
      modality: doc.meta.modality,
      bodyPart: doc.meta.bodyPart,
      description: doc.meta.description,
      version: doc.meta.version,
      sections: doc.sections.map((s) => ({
        id: s.id,
        name: s.name,
        type: s.kind,
        required: s.required,
        fields: s.fields.map((f) => ({
          id: f.id,
          type: f.type,
          label: f.label,
          defaultValue: f.defaultValue,
          placeholder: f.placeholder,
          ...(f.type === "select" ? { options: [...f.options] } : {}),
          ...(f.unit ? { unit: f.unit } : {}),
          required: f.required,
        })),
      })),
    },
    null,
    2
  );
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const WIRE_FIELD_TYPE: Record<FieldType, string> = {
  text: "TEXT",
  textarea: "TEXTAREA",
  select: "SELECT",
  number: "NUMBER",
  checkbox: "CHECKBOX",
};

function fieldHtml(s: TemplateSection, f: TemplateField): string {
  const req = isRequiredToSign(s, f) ? "true" : "false";
  const attrs =
    'id="' + escapeHtml(f.id) + '" data-field-id="' + escapeHtml(f.id) + '" data-field-type="' + WIRE_FIELD_TYPE[f.type] +
    '" data-field-verbal-trigger="' + escapeHtml(f.label) + '" data-field-required="' + req + '"';
  const label = '<label for="' + escapeHtml(f.id) + '">' + escapeHtml(f.label) + "</label>";
  const ph = f.placeholder ? ' placeholder="' + escapeHtml(f.placeholder) + '"' : "";
  switch (f.type) {
    case "textarea":
      return "    <p>" + label + "\n      <textarea " + attrs + ph + ">" + escapeHtml(f.defaultValue) + "</textarea>\n    </p>";
    case "select": {
      const opts = ['<option value="">' + escapeHtml(f.placeholder || "Select...") + "</option>"]
        .concat(
          f.options.map(
            (o) => '<option value="' + escapeHtml(o) + '"' + (o === f.defaultValue ? " selected" : "") + ">" + escapeHtml(o) + "</option>"
          )
        )
        .join("");
      return "    <p>" + label + "\n      <select " + attrs + ">" + opts + "</select>\n    </p>";
    }
    case "number": {
      const unit = f.unit ? ' data-field-unit="' + escapeHtml(f.unit) + '"' : "";
      const val = f.defaultValue ? ' value="' + escapeHtml(f.defaultValue) + '"' : "";
      return (
        "    <p>" + label + '\n      <input type="number" ' + attrs + unit + ph + val + ">" +
        (f.unit ? " " + escapeHtml(f.unit) : "") + "\n    </p>"
      );
    }
    case "checkbox":
      // Like the Hartren template builder: a container with the field id, and an option with a value in it.
      return (
        "    <p>" + label + "\n      <span " + attrs + '>\n        <input type="checkbox" id="' + escapeHtml(f.id) + '-yes" data-field-id="' + escapeHtml(f.id) +
        '" data-field-type="CHECKBOX" data-field-verbal-trigger="Yes" data-field-required="' + req + '" value="Yes"' +
        (f.defaultValue === "true" ? " checked" : "") + "> Yes\n      </span>\n    </p>"
      );
    default: {
      const val = f.defaultValue ? ' value="' + escapeHtml(f.defaultValue) + '"' : "";
      return "    <p>" + label + '\n      <input type="text" ' + attrs + ph + val + ">\n    </p>";
    }
  }
}

/** Stored template document (HTML) as kept by the Hartren template library. */
export function templateToHtml(doc: ReportTemplateDoc, created: Date = doc.meta.created ? new Date(doc.meta.created) : new Date()): string {
  const m = doc.meta;
  const meta = (name: string, content: string) => '    <meta name="' + name + '" content="' + escapeHtml(content) + '">';
  const sections = doc.sections
    .map(
      (s) =>
        '  <section id="' + escapeHtml(s.id) + '" data-section-name="' + escapeHtml(s.name) + '" data-section-required="' +
        (s.required ? "true" : "false") + '">\n' +
        '    <header class="level1">' + escapeHtml(s.name) + "</header>\n" +
        s.fields.map((f) => fieldHtml(s, f)).join("\n") +
        "\n  </section>"
    )
    .join("\n");
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="UTF-8">',
    meta("dcterms.title", m.title),
    meta("dcterms.description", m.description),
    meta("dcterms.created", created.toISOString()),
    meta("dcterms.type", "Report Template"),
    meta("dcterms.version", m.version),
    meta("hartren.modality", m.modality),
    meta("hartren.bodypart", m.bodyPart),
    "    <title>" + escapeHtml(m.title) + "</title>",
    '    <script type="text/xml" id="template_attributes">',
    "      <template_attributes><status>ACTIVE</status></template_attributes>",
    "    <\/script>",
    "  </head>",
    "  <body>",
    "    <h2>" + escapeHtml(m.title) + "</h2>",
    sections,
    "  </body>",
    "</html>",
    "",
  ].join("\n");
}
