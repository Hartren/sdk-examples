/**
 * Rules for a report form that the doctor also types in (the reporting panel and the headless host):
 * Generate and Derive may add text, but they never delete or replace what the doctor typed.
 */
import {
  SECTIONS,
  TEMPLATES,
  describeAnnotation,
  generateReport,
  splitDictation,
  type ReportSections,
  type SectionId,
} from "./mockReportingApi.ts";
import type { ScanKind } from "../viewer/scanModel.ts";
import type { ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";

/** The text the last Generate produced for each section. Everything else in the form is the doctor's. */
export type GeneratedText = Partial<ReportSections>;

/** Generate adds lines to these sections. In the others, the doctor's text is kept as it is. */
const APPENDABLE: readonly SectionId[] = ["findings", "impression", "recommendation"];
const NUMBER = /^\d+\.\s+/;

const linesOf = (text = ""): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
/** Compares lines without their list number, which changes when a line is added. */
const keyOf = (line: string): string => line.trim().replace(NUMBER, "");

/** The lines of a section that the doctor typed or changed. */
export function ownLines(sections: ReportSections, generated: GeneratedText, id: SectionId): string[] {
  const known = new Set(linesOf(generated[id]).map(keyOf));
  return linesOf(sections[id]).filter((l) => !known.has(keyOf(l)));
}

function mergeSection(id: SectionId, current: string, previous: string, next: string): string {
  if (!current.trim() || current === previous) return next;
  if (!APPENDABLE.includes(id)) return current;
  const before = new Set(linesOf(previous).map(keyOf));
  const after = new Set(linesOf(next).map(keyOf));
  const present = new Set(linesOf(current).map(keyOf));
  // Keep the doctor's lines, and drop generated lines that no longer apply.
  const kept = current.split("\n").filter((l) => !before.has(keyOf(l)) || after.has(keyOf(l)));
  // A generated line the doctor removed or corrected is not added again.
  const added = linesOf(next).filter((l) => !before.has(keyOf(l)) && !present.has(keyOf(l)));
  if (added.length === 0) return kept.join("\n");
  const keptLines = kept.filter((l) => l.trim());
  if (id === "impression" && keptLines.every((l) => NUMBER.test(l.trim()))) {
    return [...keptLines, ...added].map((l, i) => i + 1 + ". " + keyOf(l)).join("\n");
  }
  return [...kept, ...added.map(keyOf)].join("\n");
}

/** Adds a Generate result to the form. Sections missing from the result do not change. */
export function mergeGenerated(
  current: ReportSections,
  generated: GeneratedText,
  next: GeneratedText
): { form: ReportSections; generated: GeneratedText } {
  const form = { ...current };
  for (const { id } of SECTIONS) {
    const text = next[id];
    if (text !== undefined) form[id] = mergeSection(id, current[id], generated[id] ?? "", text);
  }
  return { form, generated: { ...generated, ...next } };
}

export interface HostInput {
  readonly scan: ScanKind;
  readonly form: ReportSections;
  readonly generated: GeneratedText;
  readonly annotations: readonly ViewerMeasurement[];
  readonly dictation: readonly string[];
}

/** Mock Generate for a form with typed text. The result still has to be merged with mergeGenerated. */
export function generateForHost({ scan, form, generated, annotations, dictation }: HostInput): ReportSections {
  const split = splitDictation(dictation);
  const typed = (id: SectionId) => ownLines(form, generated, id).length > 0;
  const next = generateReport({ scan, sections: { ...TEMPLATES[scan].defaults }, annotations, dictation });
  // Default sentences are only for a report where the doctor said nothing else.
  const nothingFound = annotations.length === 0 && split.body.length === 0;
  if (nothingFound && (typed("findings") || typed("impression") || split.impression.length > 0)) next.findings = "";
  if (typed("impression") && split.impression.length === 0) next.impression = "";
  if (typed("recommendation") && split.recommendation.length === 0) next.recommendation = "";
  return next;
}

/** Mock Derive: the dictated impression, or else all findings that were measured, pinned, dictated or typed. */
export function deriveImpressionText({ scan, form, annotations, dictation }: Omit<HostInput, "generated">): string {
  const normal = scan === "brain-mri" ? "No acute intracranial abnormality." : "No acute cardiopulmonary abnormality.";
  const split = splitDictation(dictation);
  let lines = split.impression;
  if (lines.length === 0) {
    const findings = [...annotations.map(describeAnnotation), ...split.body, ...linesOf(form.findings)];
    lines = [...new Set(findings.map((l) => l.replace(/^[MF]\d+:\s*/, "")))].filter((l) => l !== normal);
  }
  if (lines.length === 0) lines = linesOf(form.impression).map(keyOf);
  if (lines.length === 0) lines = [normal];
  return lines.map((l, i) => i + 1 + ". " + l).join("\n");
}
