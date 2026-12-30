/**
 * Report Data model and synthetic (PHI-free) sample reports for the DICOM SR demos.
 *
 * Item shapes follow the Report Data items used by Reporting:
 *   Measurement  itemText is JSON { name, value, unit, location?, studyUid?, seriesUid?, sopUid?, frame?, trackingId?, trackingUid?,
 *                srGeometry?, coordinates? }
 *                srGeometry is explicit typed geometry: kind "image" holds 2D image-pixel points [column, row] on the
 *                referenced image, kind "patient" holds 3D points [x, y, z] in a Frame of Reference, and kind "reference"
 *                has no shape. coordinates holds legacy 3D patient-space tool handles.
 *   Finding      itemText is the finding sentence; links[] holds finding-measurement links
 *                { linkId, measurementItemId, state: "linked" | "suggested" | "rejected", method }
 *   Impression / Recommendation / PriorReport  itemText is plain text
 * Imported DICOM SR candidates carry source "DicomSr" ("From DICOM SR") until they are accepted (source "User").
 */

import {
  BASIC_TEXT_SR_SOP_CLASS,
  COMPREHENSIVE_3D_SR_SOP_CLASS,
  CT_IMAGE_STORAGE_SOP_CLASS,
  DEVICE_OBSERVER_UID,
  MANUFACTURER,
  MANUFACTURER_MODEL_NAME,
  SANDBOX_WATERMARK_TEXT,
  deterministicTrackingUid,
  deterministicUid,
  isValidDicomUid,
  randomUid,
  writeSrFile,
  type SrNode,
} from "./dicomWriter.ts";
import {
  addMeasurementSources,
  readLegacyCoordinates,
  readStoredGeometry,
  resolveImage,
  resolveSource,
  type PatientPoint,
  type ParsedGeometry,
  type StoredGeometry,
} from "./srGeometry.ts";

export type LinkState = "linked" | "suggested" | "rejected";

export interface FindingLink {
  linkId: string;
  measurementItemId: string;
  state: LinkState;
  method: "label" | "value" | "manual" | "time" | "generate";
}

export type ReportItemType = "Measurement" | "Finding" | "Impression" | "Recommendation" | "PriorReport";

export interface ReportDataItem {
  itemID: string;
  itemType: ReportItemType;
  itemText: string;
  source?: "User" | "DicomSr" | "Dicom" | "Order";
  links?: FindingLink[];
}

export interface MeasurementPayload {
  name: string;
  value: string;
  unit: string;
  location?: string;
  type?: string;
  studyUid?: string;
  seriesUid?: string;
  sopUid?: string;
  frame?: number;
  trackingId?: string;
  trackingUid?: string;
  /** Legacy 3D patient-space tool handles. */
  coordinates?: PatientPoint[];
  /** Explicit geometry: 2D image-pixel points on one image, 3D points in a Frame of Reference, or a reference only. */
  srGeometry?: StoredGeometry;
}

export interface SampleReport {
  reportId: string;
  label: string;
  accessionNumber: string;
  studyInstanceUid: string;
  studyDescription: string;
  studyDate: string; // YYYYMMDD
  patientName: string;
  patientId: string;
  author: string;
  signed: boolean;
  items: ReportDataItem[];
  letterText: string;
}

export type ParsedMeasurement = Omit<MeasurementPayload, "srGeometry"> & { srGeometry?: ParsedGeometry };

export function measurementOf(item: ReportDataItem): ParsedMeasurement {
  try {
    const parsed = JSON.parse(item.itemText) as Record<string, unknown>;
    const s = (k: string) => (typeof parsed[k] === "string" ? (parsed[k] as string) : undefined);
    return {
      name: s("name") ?? "Measurement",
      value: parsed.value === undefined ? "" : String(parsed.value),
      unit: s("unit") ?? "",
      location: s("location"),
      type: s("type"),
      studyUid: s("studyUid"),
      seriesUid: s("seriesUid"),
      sopUid: s("sopUid"),
      frame: typeof parsed.frame === "number" ? parsed.frame : undefined,
      trackingId: s("trackingId"),
      trackingUid: s("trackingUid"),
      coordinates: readLegacyCoordinates(parsed.coordinates),
      srGeometry: readStoredGeometry(parsed.srGeometry),
    };
  } catch {
    return { name: item.itemText, value: "", unit: "" };
  }
}

export function measurementLabel(m: Pick<MeasurementPayload, "name" | "value" | "unit">): string {
  const qty = m.unit ? m.value + " " + m.unit : m.value;
  return (m.name + (qty ? ": " + qty : "")).trim();
}

// ---- Synthetic identifiers (2.25.* derived from fixed keys, never real UIDs) -------------------

export const SYNTHETIC_STUDY_UID_CHEST = "2.25.31415926535897932384626433832795028841";
export const SYNTHETIC_STUDY_UID_PRIOR = "2.25.27182818284590452353602874713526624977";
const SYN_SERIES_CHEST = "2.25.16180339887498948482045868343656381177";
const SYN_IMAGE_CHEST_42 = "2.25.14142135623730950488016887242096980785";
const SYN_IMAGE_CHEST_57 = "2.25.17320508075688772935274463415058723669";

const meas = (id: string, m: MeasurementPayload): ReportDataItem => ({
  itemID: id,
  itemType: "Measurement",
  itemText: JSON.stringify(m),
  source: "User",
});

export const SAMPLE_CHEST_CT_REPORT: SampleReport = {
  reportId: "rep-example-001",
  label: "CT chest (synthetic) — draft with finding-measurement links",
  accessionNumber: "SYN-ACC-0001",
  studyInstanceUid: SYNTHETIC_STUDY_UID_CHEST,
  studyDescription: "CT CHEST W/O CONTRAST (SYNTHETIC)",
  studyDate: "20261201",
  patientName: "SYNTHETIC^SAMPLE",
  patientId: "SYN-0001",
  author: "Example^Reader",
  signed: false,
  items: [
    meas("m-rul-nodule", {
      name: "RUL nodule long axis",
      value: "12.4",
      unit: "mm",
      location: "Right upper lobe",
      type: "length",
      studyUid: SYNTHETIC_STUDY_UID_CHEST,
      seriesUid: SYN_SERIES_CHEST,
      sopUid: SYN_IMAGE_CHEST_42,
      frame: 42,
      trackingId: "M1",
      // 2D image-pixel points [column, row] on the referenced CT image (512 x 512, about 0.7 mm pixels).
      srGeometry: {
        kind: "image",
        graphicType: "POLYLINE",
        points: [
          [318.5, 142.0],
          [336.2, 143.1],
        ],
      },
      // Legacy 3D patient-space handles (mm) of the same line, used only when the measurement is not on one image.
      coordinates: [
        [-42.5, 18.0, -112.0],
        [-30.1, 18.0, -112.0],
      ],
    }),
    meas("m-lll-nodule", {
      name: "LLL nodule",
      value: "6",
      unit: "mm",
      location: "Left lower lobe",
      type: "length",
      studyUid: SYNTHETIC_STUDY_UID_CHEST,
      seriesUid: SYN_SERIES_CHEST,
      sopUid: SYN_IMAGE_CHEST_57,
      frame: 57,
      trackingId: "M2",
    }),
    meas("m-aorta", {
      name: "Ascending aorta diameter",
      value: "3.4",
      unit: "cm",
      location: "Ascending aorta",
      type: "length",
      studyUid: SYNTHETIC_STUDY_UID_CHEST,
      seriesUid: SYN_SERIES_CHEST,
      sopUid: SYN_IMAGE_CHEST_42,
      frame: 30,
      trackingId: "M3",
    }),
    {
      itemID: "f-rul-nodule",
      itemType: "Finding",
      itemText: "Solid right upper lobe pulmonary nodule measuring 12.4 mm.",
      source: "User",
      links: [{ linkId: "lnk-rul", measurementItemId: "m-rul-nodule", state: "linked", method: "value" }],
    },
    {
      itemID: "f-lll-nodule",
      itemType: "Finding",
      itemText: "Small 6 mm nodule in the left lower lobe.",
      source: "User",
      links: [{ linkId: "lnk-lll", measurementItemId: "m-lll-nodule", state: "suggested", method: "label" }],
    },
    {
      itemID: "f-effusion",
      itemType: "Finding",
      itemText: "No pleural effusion or pneumothorax.",
      source: "User",
    },
    { itemID: "i-1", itemType: "Impression", itemText: "12.4 mm solid right upper lobe nodule; 6 mm left lower lobe nodule." },
    { itemID: "r-1", itemType: "Recommendation", itemText: "Follow-up CT chest in 6-12 months, per Fleischner guidelines." },
  ],
  letterText:
    "FINDINGS:\nLungs: Solid right upper lobe pulmonary nodule measuring 12.4 mm. Small 6 mm nodule in the left lower lobe. No pleural effusion or pneumothorax.\nMediastinum: Ascending aorta measures 3.4 cm.\n\nIMPRESSION:\n12.4 mm solid right upper lobe nodule; 6 mm left lower lobe nodule.\n\nRECOMMENDATION:\nFollow-up CT chest in 6-12 months, per Fleischner guidelines.",
};

export const SAMPLE_SIGNED_REPORT: SampleReport = {
  ...SAMPLE_CHEST_CT_REPORT,
  reportId: "rep-example-002",
  label: "CT chest (synthetic) — signed report",
  signed: true,
};

export const SAMPLE_REPORTS: readonly SampleReport[] = [SAMPLE_CHEST_CT_REPORT, SAMPLE_SIGNED_REPORT];

// ---- Finding-measurement links ---------------------------------------------------------------

export interface ResolvedLink {
  link: FindingLink;
  finding: ReportDataItem;
  measurement: ReportDataItem | undefined;
}

/** Links that count as evidence: never rejected; on a signed report only confirmed "linked". */
export function activeLinks(items: readonly ReportDataItem[], signed: boolean): ResolvedLink[] {
  const out: ResolvedLink[] = [];
  for (const f of items) {
    if (f.itemType !== "Finding" || !f.links) continue;
    for (const link of f.links) {
      if (link.state === "rejected") continue;
      if (signed && link.state !== "linked") continue;
      out.push({ link, finding: f, measurement: items.find((i) => i.itemID === link.measurementItemId) });
    }
  }
  return out;
}

// ---- TID 1500 build (mirrors the API export) --------------------------------------------------

export interface ExportMetadata {
  studyInstanceUid?: string;
  accessionNumber?: string;
  patientName?: string;
  patientId?: string;
  studyDescription?: string;
  frameOfReferenceUid?: string;
  /** Referenced SOP Instance UID to its own Frame of Reference UID. */
  frameOfReferenceUids?: Record<string, string>;
}

export interface BuiltSr {
  bytes: Uint8Array;
  fileName: string;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  studyInstanceUid: string;
  sandbox: boolean;
  measurementCount: number;
  findingCount: number;
  linkCount: number;
  tree: SrTreeNode;
}

export interface SrTreeNode {
  label: string;
  value?: string;
  kind?: string;
  children?: SrTreeNode[];
}

const firstNonEmpty = (...v: (string | undefined)[]) => v.map((x) => (x ?? "").trim()).find(Boolean);

function ucum(unit: string): readonly [string, string, string] {
  const u = unit.trim();
  const lower = u.toLowerCase();
  if (lower === "mm" || lower === "cm" || lower === "ml") return [lower === "ml" ? "ml" : lower, "UCUM", u];
  if (lower === "hu") return ["[hnsf'U]", "UCUM", "Hounsfield unit"];
  if (lower === "%" ) return ["%", "UCUM", "percent"];
  if (!u) return ["1", "UCUM", "no units"];
  return [u, "UCUM", u];
}

function conceptFor(m: Pick<MeasurementPayload, "type" | "name">): readonly [string, string, string] {
  const t = (m.type ?? "").toLowerCase() + " " + m.name.toLowerCase();
  if (/area/.test(t)) return ["42798000", "SCT", "Area"];
  if (/volume/.test(t)) return ["118565006", "SCT", "Volume"];
  if (/angle/.test(t)) return ["112227", "DCM", "Angle"];
  return ["121206", "DCM", "Distance"];
}

export interface BuildOptions {
  sandbox?: boolean;
  metadata?: ExportMetadata;
  /** Fixed timestamp for deterministic sample files. */
  now?: Date;
  /** Deterministic SOP/Series UIDs (sample fixtures). Otherwise random 1.3.6.1.4.1.68283.1.3.N UIDs like the API. */
  deterministicIds?: boolean;
}

export async function buildTid1500(report: SampleReport, opts: BuildOptions = {}): Promise<BuiltSr> {
  const now = opts.now ?? new Date();
  const meta = opts.metadata ?? {};
  const sandbox = !!opts.sandbox;
  const items = report.items;
  const measurements = items.filter((i) => i.itemType === "Measurement");
  const findings = items.filter((i) => i.itemType === "Finding");
  const links = activeLinks(items, report.signed);
  const findingByMeasurement = new Map<string, string>();
  for (const l of links) {
    if (!findingByMeasurement.has(l.link.measurementItemId)) findingByMeasurement.set(l.link.measurementItemId, l.finding.itemText);
  }

  const parsed = measurements.map((m) => ({ item: m, m: measurementOf(m) }));
  const studyUid =
    [report.studyInstanceUid, ...parsed.map((p) => p.m.studyUid), meta.studyInstanceUid].find((u) => isValidDicomUid(u)) ?? "";

  const sopInstanceUid = opts.deterministicIds ? await deterministicUid("sample-sop|" + report.reportId) : randomUid();
  const seriesInstanceUid = opts.deterministicIds ? await deterministicUid("sample-series|" + report.reportId) : randomUid();

  const content: SrNode[] = [];
  content.push({ kind: "code", rel: "HAS CONCEPT MOD", concept: ["121049", "DCM", "Language of Content Item and Descendants"], value: ["en", "RFC5646", "English"] });
  content.push({ kind: "code", rel: "HAS OBS CONTEXT", concept: ["121005", "DCM", "Observer Type"], value: ["121006", "DCM", "Person"] });
  if (report.author) content.push({ kind: "pname", rel: "HAS OBS CONTEXT", concept: ["121008", "DCM", "Person Observer Name"], name: report.author });
  content.push({ kind: "code", rel: "HAS OBS CONTEXT", concept: ["121005", "DCM", "Observer Type"], value: ["121007", "DCM", "Device"] });
  content.push({ kind: "uidref", rel: "HAS OBS CONTEXT", concept: ["121012", "DCM", "Device Observer UID"], uid: DEVICE_OBSERVER_UID });
  content.push({ kind: "text", rel: "HAS OBS CONTEXT", concept: ["121013", "DCM", "Device Observer Name"], text: MANUFACTURER_MODEL_NAME });
  content.push({ kind: "text", rel: "HAS OBS CONTEXT", concept: ["121014", "DCM", "Device Observer Manufacturer"], text: MANUFACTURER });
  content.push({ kind: "text", rel: "HAS OBS CONTEXT", concept: ["121015", "DCM", "Device Observer Model Name"], text: MANUFACTURER_MODEL_NAME });
  if (sandbox) content.push({ kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Comment"], text: SANDBOX_WATERMARK_TEXT });

  // Image Library
  const refs: { sop: string; frame?: number }[] = [];
  const addRef = (sop?: string, frame?: number) => {
    if (!isValidDicomUid(sop)) return;
    const f = frame && frame > 0 ? frame : undefined;
    if (!refs.some((r) => r.sop === sop && r.frame === f)) refs.push({ sop: sop!.trim(), frame: f });
  };
  const imageByMeasurement = parsed.map((p) => resolveImage(p.m));
  imageByMeasurement.forEach((img) => {
    if (img) addRef(img.sopInstanceUid, img.frame);
  });
  if (refs.length) {
    content.push({
      kind: "container",
      rel: "CONTAINS",
      concept: ["111028", "DCM", "Image Library"],
      children: [
        {
          kind: "container",
          rel: "CONTAINS",
          concept: ["126200", "DCM", "Image Library Group"],
          children: refs.map((r) => ({ kind: "image", rel: "CONTAINS", sopClassUid: CT_IMAGE_STORAGE_SOP_CLASS, sopInstanceUid: r.sop, frame: r.frame })),
        },
      ],
    });
  }

  // Imaging Measurements
  let linkCount = 0;
  if (parsed.length) {
    const groups: SrNode[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const { item, m } = parsed[i];
      const children: SrNode[] = [];
      const trackingId = firstNonEmpty(m.trackingId, m.name, item.itemID) ?? "Measurement " + (i + 1);
      children.push({ kind: "text", rel: "HAS OBS CONTEXT", concept: ["112039", "DCM", "Tracking Identifier"], text: trackingId });
      const trackingUid = isValidDicomUid(m.trackingUid) ? m.trackingUid!.trim() : await deterministicTrackingUid(report.reportId, item.itemID, i);
      children.push({ kind: "uidref", rel: "HAS OBS CONTEXT", concept: ["112040", "DCM", "Tracking Unique Identifier"], uid: trackingUid });
      const linked = findingByMeasurement.get(item.itemID);
      if (linked && linked.trim()) {
        linkCount += 1;
        children.push({ kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Comment"], text: linked.trim() });
      } else if (m.location) {
        children.push({ kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Comment"], text: m.name + " (" + m.location + ")" });
      }
      // One inference source: 2D SCOORD with SELECTED FROM the source image when the measurement lies on one image,
      // otherwise SCOORD3D when a Frame of Reference UID is known, otherwise the image reference. SCOORD3D has no image
      // child, so a referenced image is then written beside it in the group as Source of Measurement.
      const source = resolveSource(m, imageByMeasurement[i], meta);
      const num = /-?\d+(?:[.,]\d+)?/.exec(m.value)?.[0]?.replace(",", ".");
      if (num !== undefined) {
        addMeasurementSources(children, source, {
          attach: (inferred) => children.push({ kind: "num", rel: "CONTAINS", concept: conceptFor(m), value: num, unit: ucum(m.unit), children: inferred }),
        });
      } else {
        addMeasurementSources(children, source, {
          label: { kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Comment"], text: m.value ? m.name + ": " + m.value + " " + m.unit : m.name },
        });
      }
      groups.push({ kind: "container", rel: "CONTAINS", concept: ["125007", "DCM", "Measurement Group"], children });
    }
    content.push({ kind: "container", rel: "CONTAINS", concept: ["126010", "DCM", "Imaging Measurements"], children: groups });
  }

  // Qualitative Evaluations
  const qual: SrNode[] = [];
  for (const f of findings) if (f.itemText.trim()) qual.push({ kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Comment"], text: f.itemText.trim() });
  for (const f of items.filter((i) => i.itemType === "Impression")) if (f.itemText.trim()) qual.push({ kind: "text", rel: "CONTAINS", concept: ["121073", "DCM", "Impression"], text: f.itemText.trim() });
  for (const f of items.filter((i) => i.itemType === "Recommendation")) if (f.itemText.trim()) qual.push({ kind: "text", rel: "CONTAINS", concept: ["121075", "DCM", "Recommendation"], text: f.itemText.trim() });
  if (report.letterText.trim()) qual.push({ kind: "text", rel: "CONTAINS", concept: ["121070", "DCM", "Findings"], text: report.letterText.trim() });
  if (qual.length) content.push({ kind: "container", rel: "CONTAINS", concept: ["C0034375", "UMLS", "Qualitative Evaluations"], children: qual });

  const pad = (n: number) => String(n).padStart(2, "0");
  const stampDate = "" + now.getUTCFullYear() + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate());
  const stampTime = pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + pad(now.getUTCSeconds());

  const bytes = writeSrFile({
    sopClassUid: COMPREHENSIVE_3D_SR_SOP_CLASS,
    sopInstanceUid,
    seriesInstanceUid,
    studyInstanceUid: studyUid,
    studyDate: firstNonEmpty(report.studyDate, stampDate) ?? stampDate,
    studyTime: stampTime,
    accessionNumber: firstNonEmpty(report.accessionNumber, meta.accessionNumber) ?? "",
    studyDescription: firstNonEmpty(report.studyDescription, meta.studyDescription) ?? "",
    seriesDescription: sandbox ? SANDBOX_WATERMARK_TEXT + " — Hartren Structured Report" : "Hartren Structured Report",
    patientName: firstNonEmpty(report.patientName, meta.patientName) ?? "",
    patientId: firstNonEmpty(report.patientId, meta.patientId) ?? "",
    signed: report.signed,
    templateId: "1500",
    title: ["126000", "DCM", "Imaging Measurement Report"],
    content,
  });

  const stamp = stampDate + "-" + stampTime.slice(0, 4);
  return {
    bytes,
    fileName: (sandbox ? "hartren-sandbox-sr-" : "hartren-sr-") + stamp + ".dcm",
    sopInstanceUid,
    seriesInstanceUid,
    studyInstanceUid: studyUid,
    sandbox,
    measurementCount: parsed.length,
    findingCount: findings.length,
    linkCount,
    tree: treeOf(["126000", "DCM", "Imaging Measurement Report"], content),
  };
}

function treeOf(title: readonly [string, string, string], content: SrNode[]): SrTreeNode {
  const conv = (n: SrNode): SrTreeNode => {
    switch (n.kind) {
      case "container":
        return { label: n.concept[2], kind: "CONTAINER", children: n.children.map(conv) };
      case "text":
        return { label: n.concept[2], kind: "TEXT", value: n.text, children: n.children?.map(conv) };
      case "code":
        return { label: n.concept[2], kind: "CODE", value: n.value[2] };
      case "uidref":
        return { label: n.concept[2], kind: "UIDREF", value: n.uid };
      case "pname":
        return { label: n.concept[2], kind: "PNAME", value: n.name };
      case "num":
        return { label: n.concept[2], kind: "NUM", value: n.value + " " + n.unit[2], children: n.children?.map(conv) };
      case "image":
        return { label: "Image reference", kind: "IMAGE", value: n.sopInstanceUid + (n.frame ? " (frame " + n.frame + ")" : "") };
      case "scoord":
        return { label: "Coordinates", kind: "SCOORD", value: n.points.map((p) => "(" + p.join(", ") + ")").join(" → "), children: n.children?.map(conv) };
      case "scoord3d":
        return { label: "Coordinates", kind: "SCOORD3D", value: n.points.map((p) => "(" + p.join(", ") + ")").join(" → ") };
    }
  };
  return { label: title[2] + " (TID 1500)", kind: "CONTAINER", children: content.map(conv) };
}

// ---- TID 2000 Basic Text SR (prior reports) --------------------------------------------------

export interface TextSrSection {
  heading: string;
  lines: string[];
}

export async function buildTid2000(input: {
  key: string;
  studyDate: string;
  studyDescription: string;
  studyInstanceUid: string;
  accessionNumber: string;
  title: string;
  sections: TextSrSection[];
}): Promise<Uint8Array> {
  const content: SrNode[] = [
    ...input.sections.map(
      (s): SrNode => ({
        kind: "container",
        rel: "CONTAINS",
        concept: ["121071", "DCM", s.heading],
        children: s.lines.map((line): SrNode => ({ kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Text"], text: line })),
      }),
    ),
  ];
  return writeSrFile({
    sopClassUid: BASIC_TEXT_SR_SOP_CLASS,
    sopInstanceUid: await deterministicUid("sample-text-sop|" + input.key),
    seriesInstanceUid: await deterministicUid("sample-text-series|" + input.key),
    studyInstanceUid: input.studyInstanceUid,
    studyDate: input.studyDate,
    studyTime: "101500",
    accessionNumber: input.accessionNumber,
    studyDescription: input.studyDescription,
    seriesDescription: "Prior report (synthetic)",
    patientName: "SYNTHETIC^SAMPLE",
    patientId: "SYN-0001",
    signed: true,
    templateId: "2000",
    title: ["18748-4", "LN", input.title],
    content,
  });
}

export const SAMPLE_PRIOR_TEXT_SR = {
  key: "prior-chest-ct-2025",
  studyDate: "20251210",
  studyDescription: "CT CHEST W/O CONTRAST (SYNTHETIC PRIOR)",
  studyInstanceUid: SYNTHETIC_STUDY_UID_PRIOR,
  accessionNumber: "SYN-ACC-PRIOR-01",
  title: "Diagnostic imaging report",
  sections: [
    { heading: "Findings", lines: ["8 mm solid right upper lobe pulmonary nodule.", "No pleural effusion."] },
    { heading: "Impression", lines: ["Solitary 8 mm right upper lobe pulmonary nodule."] },
    { heading: "Recommendation", lines: ["Follow-up CT in 12 months."] },
  ],
};
