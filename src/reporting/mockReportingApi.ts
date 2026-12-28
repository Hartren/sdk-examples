/**
 * In-browser stand-in for the Hartren Reporting API, plus the report text rules used by the demo
 * reporting widget. Shapes follow the @hartren/reporting client:
 *  - report status Draft -> Preliminary -> Signed
 *  - signing with a blank required field fails with HTTP 409 and a missingFields list
 *  - ReportingPanel layout: collapsed | docked | expanded
 */
import { LESIONS, SCANS, formatMm, sliceLabel, type ScanKind } from "../viewer/scanModel.ts";
import type { ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import { isViewerAnnotation } from "../viewer/mockViewerAdapter.ts";
import { generateForHost, mergeGenerated, type GeneratedText } from "./hostReport.ts";

export type ReportStatus = "Draft" | "Preliminary" | "Signed";
export type PanelLayout = "collapsed" | "docked" | "expanded";
export const PANEL_LAYOUTS: readonly PanelLayout[] = ["collapsed", "docked", "expanded"];

export type SectionId = "indication" | "technique" | "findings" | "impression" | "recommendation";

export interface SectionDef {
  readonly id: SectionId;
  readonly title: string;
  readonly required: boolean;
}

export const SECTIONS: readonly SectionDef[] = [
  { id: "indication", title: "Indication", required: false },
  { id: "technique", title: "Technique", required: false },
  { id: "findings", title: "Findings", required: false },
  { id: "impression", title: "Impression", required: true },
  { id: "recommendation", title: "Recommendation", required: false },
];

export type ReportSections = Record<SectionId, string>;

export interface ReportTemplate {
  readonly id: ScanKind;
  readonly name: string;
  readonly defaults: ReportSections;
  readonly dictationSamples: readonly string[];
}

export const TEMPLATES: Record<ScanKind, ReportTemplate> = {
  "chest-ct": {
    id: "chest-ct",
    name: "Chest CT",
    defaults: {
      indication: "Screening / evaluation of pulmonary nodule.",
      technique: "Axial CT of the chest performed without intravenous contrast.",
      findings: "",
      impression: "",
      recommendation: "",
    },
    dictationSamples: [
      "Lungs are clear apart from the measured nodule. No pleural effusion.",
      "Mediastinum is unremarkable. No lymphadenopathy.",
      "Impression: solid pulmonary nodule as measured, recommend follow-up CT in 6 months.",
    ],
  },
  "brain-mri": {
    id: "brain-mri",
    name: "Brain MRI",
    defaults: {
      indication: "Headache.",
      technique: "Multiplanar multisequence MRI of the brain without contrast.",
      findings: "",
      impression: "",
      recommendation: "",
    },
    dictationSamples: [
      "No acute infarct or hemorrhage. Ventricles are normal in size.",
      "Focal T2 hyperintensity in the frontal white matter as marked.",
      "Impression: nonspecific frontal white matter lesion, clinical correlation recommended.",
    ],
  },
  "chest-xr": {
    id: "chest-xr",
    name: "Chest X-Ray",
    defaults: {
      indication: "Cough.",
      technique: "Single frontal PA view of the chest.",
      findings: "",
      impression: "",
      recommendation: "",
    },
    dictationSamples: [
      "Heart size is normal. No pleural effusion or pneumothorax.",
      "Rounded opacity in the right upper lung as marked.",
      "Impression: right upper lung opacity, CT chest recommended for further evaluation.",
    ],
  },
};

export class ReportingApiError extends Error {
  readonly status: number;
  readonly missingFields: readonly string[];
  readonly detail: string;

  constructor(status: number, detail: string, missingFields: readonly string[] = []) {
    super(detail);
    this.name = "ReportingApiError";
    this.status = status;
    this.detail = detail;
    this.missingFields = missingFields;
  }
}

/** Report text for a measurement that has only the SDK contract's fields: no slice, region or points. */
function describeMeasurement(m: ViewerMeasurement): string {
  const name = capitalize(m.label ?? m.kind).replace(/\.$/, "");
  if (m.value === undefined) return name + ".";
  const size = m.value + (m.unit ? " " + m.unit : "");
  return name.includes(String(m.value)) ? name + "." : name + ": " + size + ".";
}

export function describeAnnotation(a: ViewerMeasurement): string {
  if (!isViewerAnnotation(a)) return describeMeasurement(a);
  const where = sliceLabel(a.scan, a.slice);
  if (a.kind === "caliper") {
    const lesion = LESIONS[a.scan];
    const nearLesion =
      Math.abs(a.slice - lesion.peakSlice) <= 4 &&
      Math.hypot((a.a.x + a.b.x) / 2 - lesion.x, (a.a.y + a.b.y) / 2 - lesion.y) < lesion.r * 3;
    const noun = nearLesion ? lesion.noun : "measurement";
    return (a.label ?? a.id).split(" ")[0] + ": " + formatMm(a.value ?? 0) + " " + a.region + " " + noun + " on " + where + ".";
  }
  return (a.label ?? a.id).split(" ")[0] + ": finding marked in the " + a.region + " on " + where + ".";
}

export interface DictationSplit {
  readonly body: string[];
  readonly impression: string[];
  readonly recommendation: string[];
}

/**
 * Where the recommendation in an impression line starts, or the length of the line when it has none.
 * Cuts only between parts of the sentence, so "no follow-up needed" never becomes "follow-up needed".
 */
function recommendationStart(text: string): number {
  const word = text.search(/\b(?:recommend(?:ed)?|follow[- ]up)\b/i);
  if (word < 0) return text.length;
  const breaks = [...text.slice(0, word).matchAll(/[,;.!?]\s+/g)];
  const last = breaks[breaks.length - 1];
  return last ? last.index + last[0].length : text.length;
}

/** Split dictation lines into findings, impression, and recommendation buckets. */
export function splitDictation(lines: readonly string[]): DictationSplit {
  const body: string[] = [];
  const impression: string[] = [];
  const recommendation: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const imp = /^impression\s*[:-]\s*/i.exec(line);
    const rec = /^recommendation\s*[:-]\s*/i.exec(line);
    if (imp) {
      const text = line.slice(imp[0].length);
      const at = recommendationStart(text);
      impression.push(capitalize(text.slice(0, at).trim().replace(/[,;]$/, "")));
      if (at < text.length) recommendation.push(capitalize(text.slice(at)));
    } else if (rec) {
      recommendation.push(capitalize(line.slice(rec[0].length)));
    } else if (/\brecommend/i.test(line)) {
      recommendation.push(capitalize(line));
    } else {
      body.push(capitalize(line));
    }
  }
  return { body, impression, recommendation };
}

function capitalize(s: string): string {
  const t = s.trim();
  if (!t) return t;
  const withPeriod = /[.!?]$/.test(t) ? t : t + ".";
  return withPeriod[0].toUpperCase() + withPeriod.slice(1);
}

function numbered(lines: readonly string[]): string {
  return lines.map((l, i) => i + 1 + ". " + l).join("\n");
}

export interface GenerateInput {
  readonly scan: ScanKind;
  readonly sections: ReportSections;
  readonly annotations: readonly ViewerMeasurement[];
  readonly dictation: readonly string[];
}

/**
 * Deterministic stand-in for POST /StructuredReport/Generate: merges template defaults,
 * dictation, and viewer measurements/pins into the structured sections.
 */
export function generateReport(input: GenerateInput): ReportSections {
  const tpl = TEMPLATES[input.scan];
  const split = splitDictation(input.dictation);
  const measured = input.annotations.map(describeAnnotation);

  const findingsLines = [...measured, ...split.body];
  if (findingsLines.length === 0) {
    findingsLines.push(
      input.scan === "brain-mri"
        ? "No acute intracranial abnormality."
        : "No acute cardiopulmonary abnormality."
    );
  }

  const impression =
    split.impression.length > 0
      ? numbered(split.impression)
      : measured.length > 0
        ? numbered(measured.map((m) => m.replace(/^[MF]\d+:\s*/, "")))
        : input.sections.impression;

  let recommendation = split.recommendation.join(" ");
  if (!recommendation && measured.length > 0) {
    recommendation =
      input.scan === "chest-ct"
        ? "Follow-up CT chest in 6 months to assess stability."
        : input.scan === "brain-mri"
          ? "Clinical correlation; follow-up MRI if symptoms persist."
          : "CT chest recommended for further evaluation.";
  }

  return {
    indication: input.sections.indication || tpl.defaults.indication,
    technique: input.sections.technique || tpl.defaults.technique,
    findings: findingsLines.join("\n"),
    impression,
    recommendation: recommendation || input.sections.recommendation,
  };
}

export function missingRequiredFields(sections: ReportSections): string[] {
  return SECTIONS.filter((s) => s.required && !sections[s.id].trim()).map((s) => s.title);
}

export interface ReportRecord {
  readonly reportId: string;
  readonly scan: ScanKind;
  status: ReportStatus;
  sections: ReportSections;
  updatedAt: string;
}

/** The form as it is when Generate starts, and which of its text came from an earlier Generate. */
export interface GenerateDraft {
  readonly sections: ReportSections;
  readonly generated: GeneratedText;
  /** Report template to use. Default: the one for the report's study. */
  readonly template?: ScanKind;
}

export interface GeneratedRecord extends ReportRecord {
  /** What Generate returned. Merge it into the form with mergeGenerated, so typed text is kept. */
  readonly values: GeneratedText;
}

let reportSeq = 0;

/** Mock server holding reports in memory. */
export class MockReportingApi {
  private readonly reports = new Map<string, ReportRecord>();

  async createReport(scan: ScanKind): Promise<ReportRecord> {
    await tick();
    reportSeq += 1;
    const record: ReportRecord = {
      reportId: "rpt-demo-" + reportSeq,
      scan,
      status: "Draft",
      sections: { ...TEMPLATES[scan].defaults },
      updatedAt: new Date().toISOString(),
    };
    this.reports.set(record.reportId, record);
    return { ...record, sections: { ...record.sections } };
  }

  private get(reportId: string): ReportRecord {
    const r = this.reports.get(reportId);
    if (!r) throw new ReportingApiError(404, "Report " + reportId + " was not found.");
    return r;
  }

  private assertEditable(r: ReportRecord): void {
    if (r.status === "Signed") {
      throw new ReportingApiError(409, "Report is signed and can no longer be edited.");
    }
  }

  async saveDraft(reportId: string, sections: ReportSections): Promise<ReportRecord> {
    await tick();
    const r = this.get(reportId);
    this.assertEditable(r);
    r.sections = { ...sections };
    r.updatedAt = new Date().toISOString();
    return { ...r, sections: { ...r.sections } };
  }

  async generate(
    reportId: string,
    annotations: readonly ViewerMeasurement[],
    dictation: readonly string[],
    draft?: GenerateDraft
  ): Promise<GeneratedRecord> {
    await tick(250);
    const r = this.get(reportId);
    this.assertEditable(r);
    const { sections: form, generated } = draft ?? { sections: r.sections, generated: r.sections };
    const values = generateForHost({ scan: draft?.template ?? r.scan, form, generated, annotations, dictation });
    r.sections = mergeGenerated(form, generated, values).form;
    r.updatedAt = new Date().toISOString();
    return { ...r, sections: { ...r.sections }, values };
  }

  async prelim(reportId: string, sections: ReportSections): Promise<ReportRecord> {
    await tick();
    const r = this.get(reportId);
    this.assertEditable(r);
    const missing = missingRequiredFields(sections);
    if (missing.length > 0) {
      throw new ReportingApiError(409, "Cannot prelim: required fields are empty.", missing);
    }
    r.sections = { ...sections };
    r.status = "Preliminary";
    r.updatedAt = new Date().toISOString();
    return { ...r, sections: { ...r.sections } };
  }

  async sign(reportId: string, sections: ReportSections): Promise<ReportRecord> {
    await tick();
    const r = this.get(reportId);
    this.assertEditable(r);
    const missing = missingRequiredFields(sections);
    if (missing.length > 0) {
      throw new ReportingApiError(409, "Cannot sign: required fields are empty.", missing);
    }
    r.sections = { ...sections };
    r.status = "Signed";
    r.updatedAt = new Date().toISOString();
    return { ...r, sections: { ...r.sections } };
  }
}

function tick(ms = 120): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function templateNameFor(scan: ScanKind): string {
  return SCANS[scan].title;
}

/* ---------------------------------------------------------------------------------------------
 * ReportingPanel layout controller (collapsed / docked / expanded), mirroring the ReportingPanel
 * layout API: setLayout, toggle, syncLayout, layout, onLayoutChanged.
 * ------------------------------------------------------------------------------------------- */

export type LayoutListener = (layout: PanelLayout, previous: PanelLayout) => void;

export class ReportingPanelController {
  private current: PanelLayout;
  private lastOpen: PanelLayout = "docked";
  private readonly listeners = new Set<LayoutListener>();

  constructor(initial: PanelLayout = "docked") {
    this.current = initial;
    if (initial !== "collapsed") this.lastOpen = initial;
  }

  get layout(): PanelLayout {
    return this.current;
  }

  onLayoutChanged(listener: LayoutListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private apply(next: PanelLayout): PanelLayout {
    const previous = this.current;
    if (next === previous) return previous;
    this.current = next;
    if (next !== "collapsed") this.lastOpen = next;
    for (const l of this.listeners) l(next, previous);
    return next;
  }

  setLayout(next: PanelLayout): PanelLayout {
    return this.apply(next);
  }

  /** Report the layout the screen actually shows (e.g. after the user collapses it by hand). */
  syncLayout(actual: PanelLayout): PanelLayout {
    return this.apply(actual);
  }

  /** Open to the last open layout when collapsed, otherwise collapse. */
  toggle(): PanelLayout {
    return this.apply(this.current === "collapsed" ? this.lastOpen : "collapsed");
  }
}
