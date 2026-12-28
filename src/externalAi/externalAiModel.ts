/**
 * External Image-AI example: candidate model, intake normalization, prior comparison,
 * reviewer decisions, draft generation gate, and reviewer audit export.
 *
 * An external image-AI pipeline (segmentation or detection) hands its results to Hartren as
 * standard DICOM SR TID 1500 files or as an External AI JSON payload. Every candidate arrives
 * as "pending". A reviewer accepts, edits, or rejects each one; only accepted and edited
 * candidates flow into Generate and the report findings. Every decision is recorded in a
 * reviewer audit trail that can be exported as JSON or CSV.
 *
 * Research demonstration. Not for diagnosis or clinical use.
 */

export const RESEARCH_DISCLAIMER = "Research demonstration. Not for diagnosis or clinical use.";
export const NO_PRIOR_MATCH_LABEL = "No prior match, confirm";
export const EXTERNAL_AI_SOURCE = "ExternalAi";

export type ReviewState = "pending" | "accepted" | "edited" | "rejected";
export type ReviewAction = "accepted" | "edited" | "rejected" | "restored";
export type Timepoint = "prior" | "current";
export type IntakeFormat = "json" | "dicom-sr";

export interface CandidateMeasurement {
  readonly name: string;
  readonly value: number;
  readonly unit: string;
}

export interface CandidateProvenance {
  readonly modelName: string;
  readonly modelVersion: string;
  readonly source: string;
  readonly producer?: string;
}

export interface ExternalAiCandidate {
  readonly candidateId: string;
  readonly studyInstanceUid: string;
  readonly timepoint: Timepoint;
  readonly trackingId: string;
  readonly trackingUniqueIdentifier: string;
  readonly provenance: CandidateProvenance;
  readonly measurements: readonly CandidateMeasurement[];
  readonly findingSite: string;
  readonly laterality: string;
  readonly geometryKind: string;
  /** Where the candidate came from: the External AI JSON payload or a DICOM SR TID 1500 file. */
  readonly intakeFormat: IntakeFormat;
  reviewState: ReviewState;
  /** Reviewer text. Empty until the reviewer edits the candidate. */
  editedText?: string;
}

export interface IntakeBatch {
  readonly studyInstanceUid: string;
  readonly schemaVersion: string;
  readonly idempotencyKey: string;
  readonly timepoint: Timepoint;
  readonly disclaimer: string;
  readonly candidates: ExternalAiCandidate[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function readMeasurements(raw: unknown): CandidateMeasurement[] {
  if (!Array.isArray(raw)) return [];
  const out: CandidateMeasurement[] = [];
  for (const m of raw) {
    if (!isRecord(m)) continue;
    const name = str(m.name);
    const value = typeof m.value === "number" ? m.value : Number(m.value);
    if (!name || !Number.isFinite(value)) continue;
    out.push({ name, value, unit: typeof m.unit === "string" ? m.unit : "" });
  }
  return out;
}

function readProvenance(raw: unknown, fallback?: unknown): CandidateProvenance {
  const p = isRecord(raw) ? raw : isRecord(fallback) ? fallback : {};
  const producer = str(p.producer);
  return {
    modelName: str(p.modelName) || "unknown model",
    modelVersion: str(p.modelVersion) || "unknown",
    source: EXTERNAL_AI_SOURCE,
    ...(producer ? { producer } : {}),
  };
}

function timepointOf(v: unknown, fallback: Timepoint): Timepoint {
  return str(v).toLowerCase() === "prior" ? "prior" : str(v) ? "current" : fallback;
}

/**
 * Parse an External AI JSON payload. Whatever review state the sender put on a candidate, every
 * candidate is stored as "pending": intake never accepts anything on the reviewer's behalf.
 */
export function parseExternalAiJson(input: unknown): IntakeBatch {
  const payload = typeof input === "string" ? (JSON.parse(input) as unknown) : input;
  if (!isRecord(payload)) throw new Error("The External AI JSON payload must be an object.");
  const studyInstanceUid = str(payload.studyInstanceUid);
  if (!studyInstanceUid) throw new Error("The External AI JSON payload is missing studyInstanceUid.");
  if (!Array.isArray(payload.candidates)) throw new Error("The External AI JSON payload is missing candidates.");
  const batchTimepoint = timepointOf(payload.timepoint, "current");

  const candidates: ExternalAiCandidate[] = payload.candidates.map((raw, i) => {
    if (!isRecord(raw)) throw new Error("Candidate " + (i + 1) + " is not an object.");
    const tracking = isRecord(raw.tracking) ? raw.tracking : {};
    const geometry = isRecord(raw.geometry) ? raw.geometry : {};
    const location = isRecord(raw.location) ? raw.location : {};
    const trackingId = str(tracking.trackingId) || str(geometry.trackingId);
    return {
      candidateId: str(raw.candidateId) || batchTimepoint + "-" + (trackingId || String(i + 1)),
      studyInstanceUid,
      timepoint: timepointOf(tracking.timepoint, batchTimepoint),
      trackingId,
      trackingUniqueIdentifier: str(tracking.trackingUniqueIdentifier) || str(geometry.trackingUniqueIdentifier),
      provenance: readProvenance(raw.provenance, payload.provenance),
      measurements: readMeasurements(raw.measurements),
      findingSite: str(location.findingSite),
      laterality: str(location.laterality),
      geometryKind: str(geometry.kind),
      intakeFormat: "json",
      reviewState: "pending",
    };
  });

  return {
    studyInstanceUid,
    schemaVersion: str(payload.schemaVersion) || "1.0",
    idempotencyKey: str(payload.idempotencyKey),
    timepoint: batchTimepoint,
    disclaimer: str(payload.disclaimer) || RESEARCH_DISCLAIMER,
    candidates,
  };
}

/** Map DICOM SR measurement names ("Lung Long axis") onto the External AI JSON names ("Long Axis"). */
export function normalizeMeasurementName(name: string): string {
  const n = name.toLowerCase();
  if (n.includes("long axis") || n.includes("longaxis")) return "Long Axis";
  if (n.includes("short axis") || n.includes("shortaxis")) return "Short Axis";
  if (n.includes("volume")) return "Volume";
  if (n.includes("standardized uptake") || n.includes("suv")) return "SUVmax";
  return name;
}

export interface SrMeasurementInput {
  readonly name: string;
  readonly value: string;
  readonly unit: string;
  readonly findingSite?: string;
  readonly laterality?: string;
  readonly trackingId?: string;
  readonly trackingUid?: string;
}

/**
 * Group the measurements of a parsed DICOM SR TID 1500 file into one pending candidate per
 * tracking identifier. Algorithm name and version come from the SR's Algorithm Identification.
 */
export function candidatesFromDicomSr(input: {
  studyInstanceUid: string;
  timepoint: Timepoint;
  measurements: readonly SrMeasurementInput[];
  algorithm?: { name?: string; version?: string; manufacturer?: string };
}): ExternalAiCandidate[] {
  const groups = new Map<string, SrMeasurementInput[]>();
  for (const m of input.measurements) {
    const key = (m.trackingId ?? "").trim() || (m.trackingUid ?? "").trim() || "untracked-" + (groups.size + 1);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const producer = (input.algorithm?.manufacturer ?? "").trim();
  const provenance: CandidateProvenance = {
    modelName: (input.algorithm?.name ?? "").trim() || "DICOM SR",
    modelVersion: (input.algorithm?.version ?? "").trim() || "unknown",
    source: EXTERNAL_AI_SOURCE,
    ...(producer ? { producer } : {}),
  };
  return [...groups.entries()].map(([trackingId, ms]) => ({
    candidateId: input.timepoint + "-" + trackingId,
    studyInstanceUid: input.studyInstanceUid,
    timepoint: input.timepoint,
    trackingId,
    trackingUniqueIdentifier: (ms.find((m) => m.trackingUid)?.trackingUid ?? "").trim(),
    provenance,
    measurements: ms.map((m) => ({ name: normalizeMeasurementName(m.name), value: Number(m.value), unit: m.unit })),
    findingSite: (ms.find((m) => m.findingSite)?.findingSite ?? "").trim(),
    laterality: (ms.find((m) => m.laterality)?.laterality ?? "").trim(),
    geometryKind: "seg",
    intakeFormat: "dicom-sr",
    reviewState: "pending" as const,
  }));
}

export function measurementValue(c: Pick<ExternalAiCandidate, "measurements">, name: string): number | undefined {
  return c.measurements.find((m) => m.name === name)?.value;
}

export function formatMm(v: number | undefined): string {
  return v === undefined ? "–" : v.toFixed(2) + " mm";
}

export function formatSuv(v: number | undefined): string {
  return v === undefined ? "–" : v.toFixed(1);
}

export interface ComparisonDelta {
  readonly name: string;
  readonly unit: string;
  readonly currentValue: number;
  readonly priorValue?: number;
  readonly changeValue?: number;
  readonly changePct?: number;
}

export interface ComparisonRow {
  readonly matchStatus: "matched" | "unmatched";
  readonly matchLabel?: string;
  readonly current: ExternalAiCandidate;
  readonly prior?: ExternalAiCandidate;
  readonly deltas: ComparisonDelta[];
}

/**
 * Strict prior matching by trackingUniqueIdentifier, falling back to trackingId only when both
 * sides lack a UID. Lesions are never matched by guesswork: an unmatched current lesion is
 * labelled "No prior match, confirm".
 */
export function compareWithPrior(
  current: readonly ExternalAiCandidate[],
  prior: readonly ExternalAiCandidate[]
): ComparisonRow[] {
  return current.map((c) => {
    const match = prior.find((p) =>
      c.trackingUniqueIdentifier && p.trackingUniqueIdentifier
        ? p.trackingUniqueIdentifier === c.trackingUniqueIdentifier
        : !!c.trackingId && p.trackingId === c.trackingId
    );
    const deltas: ComparisonDelta[] = c.measurements.map((m) => {
      const before = match?.measurements.find((x) => x.name === m.name)?.value;
      if (before === undefined) return { name: m.name, unit: m.unit, currentValue: m.value };
      const changeValue = m.value - before;
      return {
        name: m.name,
        unit: m.unit,
        currentValue: m.value,
        priorValue: before,
        changeValue,
        ...(before !== 0 ? { changePct: Math.round((changeValue / before) * 10000) / 100 } : {}),
      };
    });
    return match
      ? { matchStatus: "matched", current: c, prior: match, deltas }
      : { matchStatus: "unmatched", matchLabel: NO_PRIOR_MATCH_LABEL, current: c, deltas };
  });
}

export function formatPct(pct: number | undefined): string {
  if (pct === undefined) return "";
  // Truncate to one decimal so the shown change never rounds up past the measured change.
  const rounded = Math.trunc(pct * 10) / 10;
  return (rounded > 0 ? "+" : "") + rounded.toFixed(1) + "%";
}

/** One-line prior comparison for a row, e.g. "Long axis 7.62 mm → 12.08 mm (+58.6%) · SUVmax 3.2 → 5.6". */
export function describeComparison(row: ComparisonRow): string {
  if (row.matchStatus === "unmatched") return row.matchLabel ?? NO_PRIOR_MATCH_LABEL;
  const parts: string[] = [];
  const long = row.deltas.find((d) => d.name === "Long Axis");
  if (long && long.priorValue !== undefined) {
    parts.push("Long axis " + formatMm(long.priorValue) + " → " + formatMm(long.currentValue) + " (" + formatPct(long.changePct) + ")");
  }
  const suv = row.deltas.find((d) => d.name === "SUVmax");
  if (suv && suv.priorValue !== undefined) {
    parts.push("SUVmax " + formatSuv(suv.priorValue) + " → " + formatSuv(suv.currentValue));
  }
  return parts.join(" · ");
}

export function locationLabel(c: ExternalAiCandidate): string {
  return [c.laterality, c.findingSite].filter(Boolean).join(" ").toLowerCase() || "lesion";
}

/** Default finding sentence for a candidate, used until the reviewer edits it. */
export function candidateFindingText(c: ExternalAiCandidate, row?: ComparisonRow): string {
  const long = measurementValue(c, "Long Axis");
  const suv = measurementValue(c, "SUVmax");
  let text = (c.trackingId ? c.trackingId + ": " : "") + locationLabel(c) + " lesion";
  if (long !== undefined) text += ", long axis " + formatMm(long);
  if (suv !== undefined) text += ", SUVmax " + formatSuv(suv);
  text += ".";
  if (row?.matchStatus === "matched") {
    const d = row.deltas.find((x) => x.name === "Long Axis");
    if (d?.priorValue !== undefined) {
      text += " Prior long axis " + formatMm(d.priorValue) + " (" + formatPct(d.changePct) + ").";
    }
  } else if (row?.matchStatus === "unmatched") {
    text += " " + NO_PRIOR_MATCH_LABEL + ".";
  }
  return text;
}

export function candidateText(c: ExternalAiCandidate, row?: ComparisonRow): string {
  return c.reviewState === "edited" && c.editedText ? c.editedText : candidateFindingText(c, row);
}

/** Generation gate: only accepted and edited candidates enter Generate and the report findings. */
export function flowsIntoGenerate(state: ReviewState): boolean {
  return state === "accepted" || state === "edited";
}

export interface GeneratedDraft {
  readonly findings: string;
  readonly included: readonly string[];
  readonly excluded: readonly string[];
  readonly disclaimer: string;
}

export function generateFindings(
  candidates: readonly ExternalAiCandidate[],
  rows: readonly ComparisonRow[]
): GeneratedDraft {
  const included: string[] = [];
  const excluded: string[] = [];
  const lines: string[] = [];
  for (const c of candidates) {
    if (flowsIntoGenerate(c.reviewState)) {
      included.push(c.candidateId);
      lines.push("- " + candidateText(c, rows.find((r) => r.current.candidateId === c.candidateId)));
    } else {
      excluded.push(c.candidateId);
    }
  }
  return {
    findings: lines.length ? lines.join("\n") : "No accepted external image-AI candidates.",
    included,
    excluded,
    disclaimer: RESEARCH_DISCLAIMER,
  };
}

export interface AuditSnapshot {
  readonly itemType: string;
  readonly itemText: string;
  readonly reviewState: ReviewState;
}

export interface ReviewerAuditEntry {
  readonly auditId: string;
  readonly reportId: string;
  readonly candidateId: string;
  readonly itemId: string;
  readonly action: ReviewAction;
  readonly reviewedBy: string;
  readonly reviewedAt: string;
  readonly provenanceSnapshot: CandidateProvenance;
  readonly beforeSnapshot: AuditSnapshot;
  readonly afterSnapshot: AuditSnapshot;
}

export const AUDIT_CSV_HEADERS = [
  "auditId",
  "reportId",
  "candidateId",
  "itemId",
  "action",
  "reviewedBy",
  "reviewedAt",
  "modelName",
  "modelVersion",
  "source",
  "producer",
  "beforeReviewState",
  "afterReviewState",
  "beforeItemText",
  "afterItemText",
] as const;

/**
 * RFC 4180 CSV cell. Cells whose first non-whitespace character is =, +, -, or @, or that start
 * with a tab, CR, or LF, are prefixed with a single quote so spreadsheets treat them as text.
 */
export function escapeCsvCell(value: string): string {
  let cell = value ?? "";
  const lead = cell.charAt(0);
  const firstVisible = cell.replace(/^[\s]+/, "").charAt(0);
  if (lead === "\t" || lead === "\r" || lead === "\n" || ["=", "+", "-", "@"].includes(firstVisible)) {
    cell = "'" + cell;
  }
  if (/[",\r\n]/.test(cell)) cell = '"' + cell.replace(/"/g, '""') + '"';
  return cell;
}

export function auditToCsv(entries: readonly ReviewerAuditEntry[]): string {
  const rows = entries.map((e) =>
    [
      e.auditId,
      e.reportId,
      e.candidateId,
      e.itemId,
      e.action,
      e.reviewedBy,
      e.reviewedAt,
      e.provenanceSnapshot.modelName,
      e.provenanceSnapshot.modelVersion,
      e.provenanceSnapshot.source,
      e.provenanceSnapshot.producer ?? "",
      e.beforeSnapshot.reviewState,
      e.afterSnapshot.reviewState,
      e.beforeSnapshot.itemText,
      e.afterSnapshot.itemText,
    ]
      .map(escapeCsvCell)
      .join(",")
  );
  return [AUDIT_CSV_HEADERS.join(","), ...rows].join("\r\n") + "\r\n";
}

export function auditToJson(entries: readonly ReviewerAuditEntry[]): string {
  return JSON.stringify({ disclaimer: RESEARCH_DISCLAIMER, entries }, null, 2);
}
