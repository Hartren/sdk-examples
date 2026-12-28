/**
 * Keeps the generated draft, its linked measurements and the exported DICOM SR consistent.
 */
import { activeLinks, measurementOf, type ReportDataItem } from "./dicomSrModel.ts";

const SIZE = /(\d+(?:[.,]\d+)?)[\s-]*(mm|cm|millimet(?:er|re)s?|centimet(?:er|re)s?)\b/gi;
const TOLERANCE_MM = 0.05;

const toMm = (value: string, unit: string) => Number(value.replace(",", ".")) * (/^c/i.test(unit) ? 10 : 1);
const sameSize = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE_MM;

/** Every size written in the text, in millimetres. */
export function sizesInMm(text: string): number[] {
  return [...text.matchAll(SIZE)].map((m) => toMm(m[1], m[2]));
}

/** True when the sentence's size no longer matches the linked measurement (same check Reporting runs on edit). */
export function isMismatch(text: string, measurement: ReportDataItem | undefined): boolean {
  if (!measurement) return false;
  const [inText] = sizesInMm(text);
  const m = measurementOf(measurement);
  const [measured] = sizesInMm(m.value + " " + m.unit);
  return inText !== undefined && measured !== undefined && !sameSize(inText, measured);
}

/** True when the impression gives a size that no finding sentence has. */
export function impressionDiffers(impression: string, findingSentences: readonly string[]): boolean {
  const known = findingSentences.flatMap(sizesInMm);
  return sizesInMm(impression).some((size) => !known.some((k) => sameSize(k, size)));
}

/** What a reader of the exported SR would see as a contradiction. Empty when the draft is consistent. */
export function draftProblems(items: readonly ReportDataItem[], signed: boolean, sentences: readonly string[]): string[] {
  const problems: string[] = [];
  for (const { finding, measurement } of activeLinks(items, signed)) {
    if (measurement && isMismatch(finding.itemText, measurement)) {
      const m = measurementOf(measurement);
      problems.push("“" + finding.itemText + "” does not match its measurement (" + m.value + " " + m.unit + ").");
    }
  }
  for (const i of items) {
    if (i.itemType === "Impression" && impressionDiffers(i.itemText, sentences)) {
      problems.push("The impression gives a size that is not in the findings.");
    }
  }
  return problems;
}

/** Report text for the export, built from what the draft shows now. */
export function draftLetterText(items: readonly ReportDataItem[], sentences: readonly string[]): string {
  const texts = (type: ReportDataItem["itemType"]) => items.filter((i) => i.itemType === type).map((i) => i.itemText);
  return ([["FINDINGS", sentences], ["IMPRESSION", texts("Impression")], ["RECOMMENDATION", texts("Recommendation")]] as const)
    .map(([heading, lines]) => [heading, lines.map((l) => l.trim()).filter(Boolean)] as const)
    .filter(([, lines]) => lines.length > 0)
    .map(([heading, lines]) => heading + ":\n" + lines.join("\n"))
    .join("\n\n");
}
