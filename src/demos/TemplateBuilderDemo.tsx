import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { QuestionBox } from "../shared/QuestionBox.tsx";
import { EventLogDrawer, useEventLog } from "../shared/EventLogDrawer.tsx";
import { liveConfigProblem, useApiMode } from "../shared/apiMode.tsx";
import { LiveTemplateApi, MockTemplateApi, type TemplateSaveClient } from "../template/templateApi.ts";
import { TemplateDraftStore, type OpenRequest } from "../template/templateDraft.ts";
import {
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  MODALITIES,
  MODALITY_LABELS,
  SECTION_PRESETS,
  STARTERS,
  addField,
  addSection,
  changeFieldType,
  countMissingFields,
  createField,
  createSection,
  defaultAfterOptionsEdit,
  fieldName,
  fileNameFor,
  isFieldEmpty,
  isRequiredToSign,
  moveField,
  moveSection,
  parseOptions,
  previewValues,
  repeatedLabels,
  structureProblems,
  templateToHtml,
  templateToJson,
  updateField,
  updateMeta,
  updateSection,
  type FieldType,
  type Modality,
  type ReportTemplateDoc,
  type StarterId,
  type TemplateField,
  type TemplateSection,
} from "../template/templateModel.ts";

/** The Inline demo has a fixed set of report templates. */
const INLINE_NOTE = "The Inline demo uses its own templates. Your template stays open here.";

type RightTab = "preview" | "json";
type CodeView = "json" | "html";

function download(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Keeps the text as it was typed. The template gets the cleaned list of options. */
function OptionsInput({ field, onChange }: { field: TemplateField; onChange: (patch: Partial<TemplateField>) => void }) {
  const saved = field.options.join(", ");
  const [text, setText] = useState(saved);
  /** The field when the editing started, so a default that is only being corrected is not lost. */
  const before = useRef(field);
  // The typed text, unless the options were changed from outside.
  const shown = parseOptions(text).join(", ") === saved ? text : saved;
  const names = shown.split(",").map((o) => o.trim()).filter(Boolean);
  const repeated = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  return (
    <label className="field">
      <span>Options (comma separated)</span>
      <input
        value={shown}
        onFocus={() => {
          before.current = field;
        }}
        onChange={(e) => {
          setText(e.target.value);
          const options = parseOptions(e.target.value);
          onChange({ options, defaultValue: defaultAfterOptionsEdit(before.current, options) });
        }}
      />
      {repeated.length > 0 && <span className="tb-warning">Repeated option, used once: {repeated.join(", ")}</span>}
    </label>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Editor: one field row
 * ------------------------------------------------------------------------------------------- */

function FieldEditor({
  section,
  field,
  index,
  count,
  onChange,
  onTypeChange,
  onMove,
  onRemove,
}: {
  section: TemplateSection;
  field: TemplateField;
  index: number;
  count: number;
  onChange: (patch: Partial<Omit<TemplateField, "id">>) => void;
  onTypeChange: (type: FieldType) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}) {
  const inherited = section.required && !field.required;
  return (
    <div className="tb-field" data-testid={"tb-field-" + field.id}>
      <div className="tb-field-row">
        <label className="field tb-grow">
          <span>Label</span>
          <input value={field.label} onChange={(e) => onChange({ label: e.target.value })} />
        </label>
        <label className="field">
          <span>Type</span>
          <select value={field.type} onChange={(e) => onTypeChange(e.target.value as FieldType)}>
            {FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {FIELD_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <div className="tb-order">
          <button type="button" className="btn small" disabled={index === 0} onClick={() => onMove(-1)} title="Move field up" aria-label="Move field up">
            ↑
          </button>
          <button type="button" className="btn small" disabled={index === count - 1} onClick={() => onMove(1)} title="Move field down" aria-label="Move field down">
            ↓
          </button>
          <button type="button" className="btn small tb-danger" onClick={onRemove} title="Remove field" aria-label="Remove field">
            ✕
          </button>
        </div>
      </div>
      <div className="tb-field-row">
        {field.type === "checkbox" ? (
          <label className="toggle tb-default-check">
            <input type="checkbox" checked={field.defaultValue === "true"} onChange={(e) => onChange({ defaultValue: e.target.checked ? "true" : "" })} />
            Checked by default
          </label>
        ) : field.type === "select" ? (
          <label className="field tb-grow">
            <span>Default option</span>
            <select value={field.defaultValue} onChange={(e) => onChange({ defaultValue: e.target.value })}>
              <option value="">(none)</option>
              {field.options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="field tb-grow">
            <span>Default text</span>
            {field.type === "textarea" ? (
              <textarea rows={2} value={field.defaultValue} onChange={(e) => onChange({ defaultValue: e.target.value })} placeholder="Normal / default value" />
            ) : (
              <input
                type={field.type === "number" ? "number" : "text"}
                value={field.defaultValue}
                onChange={(e) => onChange({ defaultValue: e.target.value })}
                placeholder="Normal / default value"
              />
            )}
          </label>
        )}
        {field.type !== "checkbox" && (
          <label className="field tb-grow">
            <span>Placeholder</span>
            <input value={field.placeholder} onChange={(e) => onChange({ placeholder: e.target.value })} />
          </label>
        )}
        {field.type === "number" && (
          <label className="field tb-unit">
            <span>Unit</span>
            <input value={field.unit ?? ""} onChange={(e) => onChange({ unit: e.target.value })} placeholder="mm" />
          </label>
        )}
      </div>
      {field.type === "select" && <OptionsInput field={field} onChange={onChange} />}
      <label className="toggle tb-required" title={inherited ? "Required because the section is required to sign" : undefined}>
        <input
          type="checkbox"
          checked={field.required || section.required}
          disabled={section.required}
          onChange={(e) => onChange({ required: e.target.checked })}
        />
        Required to Sign{inherited ? " (from section)" : ""}
      </label>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Live preview: the authored template as a reporting form
 * ------------------------------------------------------------------------------------------- */

function PreviewField({
  section,
  field,
  value,
  missing,
  onChange,
}: {
  section: TemplateSection;
  field: TemplateField;
  value: string;
  missing: boolean;
  onChange: (v: string) => void;
}) {
  const req = isRequiredToSign(section, field);
  if (field.type === "checkbox") {
    return (
      <label className={"toggle tb-preview-check" + (missing ? " missing" : "")}>
        <input type="checkbox" checked={value === "true"} onChange={(e) => onChange(e.target.checked ? "true" : "")} />
        {field.label} {req && <em className="req">*</em>}
        {missing && <em className="missing-text small">required</em>}
      </label>
    );
  }
  return (
    <label className={"field" + (missing ? " missing" : "")} data-field={field.id}>
      <span>
        {field.label} {req && <em className="req">*</em>} {missing && <em className="missing-text">— required to sign</em>}
      </span>
      {field.type === "textarea" ? (
        <textarea rows={3} value={value} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : field.type === "select" ? (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{field.placeholder || "Select..."}</option>
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : field.type === "number" ? (
        <span className="tb-number">
          <input type="number" value={value} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
          {field.unit && <span className="muted small">{field.unit}</span>}
        </span>
      ) : (
        <input type="text" value={value} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------------------------- */

/** Outside the component, so the template and the saved list are still there after visiting another demo. */
const store = new TemplateDraftStore();

function warnBeforeLeaving(e: BeforeUnloadEvent): void {
  if (store.get().dirty) e.preventDefault();
}

export function TemplateBuilderDemo() {
  const api = useApiMode();
  const log = useEventLog();
  const { starter, doc, typed, dirty, savedAs, savedList, signCheck, removed, question, saving, saveError, notice } = useSyncExternalStore(
    store.subscribe,
    store.get
  );
  const [tab, setTab] = useState<RightTab>("preview");
  const [codeView, setCodeView] = useState<CodeView>("json");
  const [copied, setCopied] = useState<string | null>(null);
  const [newSection, setNewSection] = useState(SECTION_PRESETS[0].name);

  // Stays when the page closes: unsaved work is kept while another demo is open, and a reload would lose it.
  useEffect(() => window.addEventListener("beforeunload", warnBeforeLeaving), []);

  const setDoc = (next: ReportTemplateDoc) => store.edit(next);

  const json = useMemo(() => templateToJson(doc), [doc]);
  const html = useMemo(() => templateToHtml(doc), [doc]);
  const values = useMemo(() => previewValues(doc, typed), [doc, typed]);
  const structure = structureProblems(doc);
  const repeated = repeatedLabels(doc);
  const missingCount = countMissingFields(doc, values);
  const missingShown = signCheck?.missingFields ?? [];

  const open = (request: OpenRequest, discard = false) => {
    if (!store.open(request, discard)) return;
    const { meta, sections } = store.get().doc;
    log.push("host", "template.load", {
      ...(request.kind === "starter" ? { starter: request.id } : { templateId: meta.templateId, version: meta.version }),
      title: meta.title,
      sections: sections.length,
    });
  };

  const resetPreview = () => {
    store.resetPreview();
    log.push("reporting", "preview.reset", { title: doc.meta.title });
  };

  const validate = () => {
    const result = store.validate();
    log.push("reporting", result.status === 200 ? "sign.allowed" : "sign.refused", {
      status: result.status,
      ...(result.status === 409 ? { error: "required-fields-empty", missingFields: result.missingFields } : {}),
      ...(result.status === 400 ? { error: "template-not-ready", message: result.message } : {}),
    });
  };

  const save = async (answer?: "replace" | "new") => {
    const live = api.mode === "live";
    const client: TemplateSaveClient = live
      ? new LiveTemplateApi({
          baseUrl: api.baseUrl,
          token: api.token,
          onTrace: (t) => log.push("api", t.method + " " + t.path + " → " + t.status, { request: t.request, response: t.response, ms: t.ms }),
        })
      : new MockTemplateApi();
    const configProblem = live ? liveConfigProblem(api) : null;
    const problem = configProblem ? configProblem + " Use Configure in the top bar." : undefined;
    const outcome = await store.save({ id: live ? api.baseUrl : "mock", client, problem }, answer);
    if (outcome.status === "saved") {
      const { mode, templateId, version } = outcome.saved;
      if (!live) log.push("api", "mock PUT /StructuredReportTemplate/" + templateId + " → 200", { version });
      log.push("host", "template.saved", { mode, templateId, version });
    } else if (outcome.status === "failed") {
      log.push("host", "template.saveFailed", { error: outcome.message });
    }
  };

  /** Shown next to the control that asked. */
  const discardQuestion = (kind: OpenRequest["kind"]) =>
    question?.kind === "discard" &&
    question.open.kind === kind && (
      <QuestionBox
        text={'"' + (doc.meta.title.trim() || "Untitled template") + '" has unsaved changes. They will be lost if you open another template.'}
        cancel="Keep editing"
        onCancel={() => store.dismissQuestion()}
      >
        <button type="button" className="btn small tb-danger" onClick={() => open(question.open, true)} data-testid="tb-discard">
          Discard changes
        </button>
      </QuestionBox>
    );

  const undoBox = (what: string, id: string) => (
    <div key={id} className="alert info tb-undo" role="status" data-testid="tb-undo">
      <span>{'"' + what + '" was removed.'}</span>
      <button type="button" className="btn small" autoFocus onClick={() => store.undoRemove()}>
        Undo
      </button>
    </div>
  );
  /** Shown where the section was. */
  const removedSection = (index: number) =>
    removed?.kind === "section" && Math.min(removed.index, doc.sections.length) === index && undoBox(removed.section.name || "Section", removed.section.id);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next = tab === "preview" ? "json" : "preview";
    setTab(next);
    e.currentTarget.querySelector<HTMLElement>('[data-testid="tb-tab-' + next + '"]')?.focus();
  };

  const flash = (what: string) => {
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  };

  const code = codeView === "json" ? json : html;
  const fileBase = fileNameFor(doc.meta.title);

  return (
    <div className="demo-page">
      <DemoHeader
        title="Template Builder & Authoring"
        subtitle="Author a structured report template: sections, fields, defaults and required-to-sign rules, with a live report preview."
      >
        <span className={"badge " + (api.mode === "live" ? "api-live" : "api-mock")}>{api.mode === "live" ? "Live API" : "Built-in Mock"}</span>
        <span role="status">
          {dirty ? (
            <span className="pill">Unsaved changes</span>
          ) : (
            savedAs &&
            !saveError && (
              <span className="pill ok" data-testid="tb-saved-badge">
                ✓ Saved v{savedAs.version} · {savedAs.mode === "live" ? "Live API" : "Mock"}
              </span>
            )
          )}
        </span>
        <button type="button" className="btn primary" onClick={() => save()} disabled={saving} data-testid="tb-save">
          {saving ? "Saving…" : "Save Template"}
        </button>
      </DemoHeader>

      <div className="tb-flow" aria-label="Workflow">
        <span className="tb-step active">1 · Author template</span>
        <span className="tb-arrow">→</span>
        <a className="tb-step" href="#/inline-react" title={INLINE_NOTE}>2 · Read &amp; dictate</a>
        <span className="tb-arrow">→</span>
        <a className="tb-step" href="#/inline-react" title={INLINE_NOTE}>3 · Sign report</a>
      </div>

      {saveError && (
        <div className="alert error" role="alert" data-testid="tb-save-error">
          Not saved. {saveError}
        </div>
      )}
      {notice && (
        <div className="alert info" role="status" data-testid="tb-notice">
          {notice}
        </div>
      )}
      {question?.kind === "overwrite" && (
        <QuestionBox
          text={'"' + question.existing.title + '" v' + question.existing.version + " is already saved with this template id. Saving now can replace it."}
          cancel="Cancel"
          onCancel={() => store.dismissQuestion()}
        >
          <button type="button" className="btn small" onClick={() => save("new")} data-testid="tb-save-new">
            Save as a new template
          </button>
          <button type="button" className="btn small tb-danger" onClick={() => save("replace")} data-testid="tb-save-replace">
            Replace it
          </button>
        </QuestionBox>
      )}

      <div className="split tb-split">
        {/* Left: authoring editor */}
        <section className="panel tb-editor" data-testid="tb-editor">
          <div className="row">
            <h2>Template editor</h2>
            <label className="field inline">
              <span>Starter</span>
              <select value={starter} onChange={(e) => open({ kind: "starter", id: e.target.value as StarterId })} data-testid="tb-starter">
                {starter === "" && (
                  <option value="" disabled>
                    Choose a starter
                  </option>
                )}
                {STARTERS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {discardQuestion("starter")}

          <div className="tb-meta">
            <label className="field tb-span2">
              <span>Title</span>
              <input
                value={doc.meta.title}
                onChange={(e) => store.setTitle(e.target.value)}
                data-testid="tb-title"
              />
            </label>
            <label className="field">
              <span>Modality</span>
              <select value={doc.meta.modality} onChange={(e) => setDoc(updateMeta(doc, { modality: e.target.value as Modality }))}>
                {MODALITIES.map((m) => (
                  <option key={m} value={m}>
                    {MODALITY_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Body part</span>
              <input value={doc.meta.bodyPart} onChange={(e) => setDoc(updateMeta(doc, { bodyPart: e.target.value }))} />
            </label>
            <label className="field">
              <span>Version</span>
              <input value={doc.meta.version} onChange={(e) => setDoc(updateMeta(doc, { version: e.target.value }))} />
            </label>
            <label className="field tb-span2">
              <span>Description</span>
              <input value={doc.meta.description} onChange={(e) => setDoc(updateMeta(doc, { description: e.target.value }))} />
            </label>
            <label className="field tb-span2">
              <span>Template id</span>
              <input value={doc.meta.templateId} onChange={(e) => store.setTemplateId(e.target.value)} />
            </label>
          </div>

          <div className="tb-sections">
            {doc.sections.map((s, si) => (
              <Fragment key={s.id}>
                {removedSection(si)}
                <div className={"tb-section" + (s.required ? " required" : "")} data-testid={"tb-section-" + s.id}>
                  <div className="tb-section-head">
                    <input
                      className="tb-section-name"
                      value={s.name}
                      aria-label="Section name"
                      onChange={(e) => setDoc(updateSection(doc, s.id, { name: e.target.value }))}
                    />
                    <label className="toggle tb-required">
                      <input type="checkbox" checked={s.required} onChange={(e) => setDoc(updateSection(doc, s.id, { required: e.target.checked }))} />
                      Required to Sign
                    </label>
                    <div className="tb-order">
                      <button type="button" className="btn small" disabled={si === 0} onClick={() => setDoc(moveSection(doc, s.id, -1))} title="Move section up" aria-label="Move section up">
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={si === doc.sections.length - 1}
                        onClick={() => setDoc(moveSection(doc, s.id, 1))}
                        title="Move section down"
                        aria-label="Move section down"
                      >
                        ↓
                      </button>
                      <button type="button" className="btn small tb-danger" onClick={() => store.removeSection(s.id)} title="Remove section" aria-label="Remove section">
                        ✕
                      </button>
                    </div>
                  </div>
                  {s.fields.map((f, fi) => (
                    <Fragment key={f.id}>
                      {removed?.kind === "field" && removed.sectionId === s.id && removed.index === fi && undoBox(removed.field.label || "Field", removed.field.id)}
                      <FieldEditor
                        section={s}
                        field={f}
                        index={fi}
                        count={s.fields.length}
                        onChange={(patch) => setDoc(updateField(doc, s.id, f.id, patch))}
                        onMove={(delta) => setDoc(moveField(doc, s.id, f.id, delta))}
                        onTypeChange={(type) => {
                          setDoc(updateField(doc, s.id, f.id, changeFieldType(f, type)));
                          store.clearValue(f.id);
                        }}
                        onRemove={() => store.removeField(s.id, f.id)}
                      />
                    </Fragment>
                  ))}
                  {removed?.kind === "field" && removed.sectionId === s.id && removed.index >= s.fields.length && undoBox(removed.field.label || "Field", removed.field.id)}
                  <div className="tb-add-field">
                    {FIELD_TYPES.map((t) => (
                      <button key={t} type="button" className="chip small" onClick={() => setDoc(addField(doc, s.id, createField(t)))}>
                        + {FIELD_TYPE_LABELS[t]}
                      </button>
                    ))}
                  </div>
                </div>
              </Fragment>
            ))}
            {removedSection(doc.sections.length)}
          </div>

          <div className="tb-add-section">
            <select value={newSection} onChange={(e) => setNewSection(e.target.value)} aria-label="New section">
              {SECTION_PRESETS.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
              <option value="Custom section">Custom section</option>
            </select>
            <button
              type="button"
              className="btn"
              data-testid="tb-add-section"
              onClick={() => {
                const preset = SECTION_PRESETS.find((p) => p.name === newSection);
                setDoc(addSection(doc, createSection(newSection, preset?.kind ?? "other")));
              }}
            >
              + Add section
            </button>
          </div>

          {savedList.length > 0 && (
            <div className="tb-saved-list" data-testid="tb-saved-list">
              <div className="tray-head">Saved templates (kept until you reload the page)</div>
              {discardQuestion("saved")}
              <ul className="tray-list">
                {savedList.map((s) => (
                  <li key={s.target + s.templateId + "@" + s.version}>
                    <span className="tray-item tb-saved-item">
                      <span>
                        <b>{s.title}</b>{" "}
                        <span className="muted small">
                          v{s.version} · {s.mode === "live" ? "Live API" : "Mock"} · {s.templateId} · {new Date(s.savedAt).toLocaleTimeString()}
                        </span>
                      </span>
                      <button type="button" className="btn small" onClick={() => open({ kind: "saved", entry: s })} aria-label={"Open " + s.title + " v" + s.version}>
                        Open
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Right: live preview and schema */}
        <section className="panel tb-right" data-testid="tb-right">
          <div className="row">
            <div className="layout-switch" role="tablist" aria-label="Template output" onKeyDown={onTabKey}>
              <button type="button" role="tab" id="tb-tab-preview" aria-selected={tab === "preview"} aria-controls="tb-panel" tabIndex={tab === "preview" ? 0 : -1} className={"seg" + (tab === "preview" ? " active" : "")} onClick={() => setTab("preview")} data-testid="tb-tab-preview">
                Live Report Preview
              </button>
              <button type="button" role="tab" id="tb-tab-json" aria-selected={tab === "json"} aria-controls="tb-panel" tabIndex={tab === "json" ? 0 : -1} className={"seg" + (tab === "json" ? " active" : "")} onClick={() => setTab("json")} data-testid="tb-tab-json">
                Template JSON
              </button>
            </div>
            {tab === "preview" && (
              <button type="button" className="link" onClick={resetPreview}>
                Reset to defaults
              </button>
            )}
          </div>

          {tab === "preview" ? (
            <div className="tb-preview" role="tabpanel" id="tb-panel" aria-labelledby="tb-tab-preview" data-testid="tb-preview">
              <div className="reporting-header tb-preview-head">
                <div className="reporting-title">
                  <b>{doc.meta.title || "Untitled template"}</b>
                  <span className="badge status-draft">Draft</span>
                </div>
                <span className="muted small">
                  {doc.meta.modality}
                  {doc.meta.bodyPart ? " · " + doc.meta.bodyPart : ""} · v{doc.meta.version}
                </span>
              </div>
              <div className="tb-preview-body">
                {doc.sections.length === 0 && <p className="muted">Add a section to see the report preview.</p>}
                {doc.sections.map((s) => (
                  <div className="tb-preview-section" key={s.id}>
                    <h3>
                      {s.name.toUpperCase()} {s.required && <em className="req">*</em>}
                    </h3>
                    <div className="sections">
                      {s.fields.map((f) => {
                        const isMissing = missingShown.includes(fieldName(s, f)) && isRequiredToSign(s, f) && isFieldEmpty(f, values[f.id]);
                        return (
                          <PreviewField
                            key={f.id}
                            section={s}
                            field={f}
                            value={values[f.id] ?? ""}
                            missing={isMissing}
                            onChange={(v) => store.setValue(f.id, v)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="tb-preview-actions">
                <button type="button" className="btn sign" onClick={validate} data-testid="tb-validate">
                  Validate for Sign
                </button>
                <a className="btn" href="#/inline-react" data-testid="tb-open-inline">
                  Try the Inline Demo →
                </a>
                <span className="muted small">
                  {structure.length > 0
                    ? "The template is not ready yet."
                    : missingCount === 0
                      ? "All required fields are filled."
                      : missingCount + (missingCount === 1 ? " required field is" : " required fields are") + " still empty."}
                </span>
                <span className="muted small tb-inline-note">{INLINE_NOTE}</span>
              </div>
              {repeated.length > 0 && (
                <p className="tb-warning tb-preview-warning" data-testid="tb-repeated">
                  More than one field is named {repeated.map((l) => '"' + l + '"').join(", ")}. The sign check lists each name once, so give them different names.
                </p>
              )}
              <div role="status">
                {signCheck && (
                  <div className={"alert " + (signCheck.status === 200 ? "ok" : "error")} data-testid="tb-sign-result">
                    {signCheck.status === 400 ? (
                      <>
                        <b>Not ready.</b> {signCheck.message}
                      </>
                    ) : signCheck.status === 409 ? (
                      <>
                        <b>HTTP 409 · required-fields-empty</b> — {signCheck.message}
                        <div className="small">
                          missingFields: <code>{JSON.stringify(signCheck.missingFields)}</code>
                        </div>
                      </>
                    ) : (
                      <>
                        <b>Ready to sign.</b> {signCheck.message}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="tb-code" role="tabpanel" id="tb-panel" aria-labelledby="tb-tab-json" data-testid="tb-json">
              <div className="row">
                <div className="layout-switch">
                  <button type="button" className={"seg" + (codeView === "json" ? " active" : "")} onClick={() => setCodeView("json")}>
                    JSON model
                  </button>
                  <button type="button" className={"seg" + (codeView === "html" ? " active" : "")} onClick={() => setCodeView("html")}>
                    Stored HTML
                  </button>
                </div>
                <div className="chips">
                  <button
                    type="button"
                    className="btn small"
                    onClick={async () => flash((await copyText(code)) ? "Copied" : "Copy failed")}
                    data-testid="tb-copy"
                  >
                    {copied ?? (codeView === "json" ? "Copy JSON" : "Copy HTML")}
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      codeView === "json"
                        ? download(fileBase + ".json", json, "application/json")
                        : download(fileBase + ".html", html, "text/html")
                    }
                    data-testid="tb-download"
                  >
                    {codeView === "json" ? "Download .json" : "Download .html"}
                  </button>
                </div>
              </div>
              <p className="muted small">
                {codeView === "json"
                  ? "The structured template model used by this demo."
                  : "The template document stored by the Hartren template library (PUT /api/StructuredReportTemplate/{templateId})."}
              </p>
              <pre className="code tb-pre">{code}</pre>
            </div>
          )}
        </section>
      </div>

      <EventLogDrawer log={log} defaultOpen />
    </div>
  );
}
