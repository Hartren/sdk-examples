/**
 * Browser-side DICOM Structured Report (SR) parser for TID 1500 (Measurement Report)
 * and TID 2000 (Basic Text SR).
 *
 * Accepts either a raw DICOM Part 10 binary (.dcm ArrayBuffer / Uint8Array) or an
 * already-naturalised DICOM metadata object. Zero external binary dependencies;
 * raw files never leave the browser and no patient data is logged.
 */

export const DICOM_SR_MAX_BYTES = 10 * 1024 * 1024;
export const DICOM_SR_ACCEPT = ".dcm,application/dicom";
export const DICOM_SR_SOURCE = "DicomSr";
export const DICOM_SR_BADGE_LABEL = "From DICOM SR";

export const DICOM_SR_SOP_CLASS_UIDS: ReadonlySet<string> = new Set([
  "1.2.840.10008.5.1.4.1.1.88.11", // Basic Text SR
  "1.2.840.10008.5.1.4.1.1.88.22", // Enhanced SR
  "1.2.840.10008.5.1.4.1.1.88.33", // Comprehensive SR
  "1.2.840.10008.5.1.4.1.1.88.34", // Comprehensive 3D SR
]);

export type DicomSrTemplate = "TID1500" | "TID2000";

export type DicomSrErrorCode =
  | "too_large"
  | "not_dicom"
  | "incomplete"
  | "deflated"
  | "not_sr"
  | "unsupported_template"
  | "empty_sr";

const ERROR_MESSAGES: Record<DicomSrErrorCode, string> = {
  too_large: "The DICOM SR file is too large. The limit is 10 MB.",
  not_dicom: "That file could not be read as a DICOM (.dcm) file.",
  incomplete: "The DICOM SR file is incomplete or damaged. Nothing was imported.",
  deflated: "That DICOM file is compressed (deflated), which this reader does not support.",
  not_sr: "That DICOM file is not a Structured Report (SR).",
  unsupported_template: "Only TID 1500 Measurement Reports and TID 2000 Basic Text SRs are supported.",
  empty_sr: "No measurements or report text were found in that DICOM SR.",
};

export class DicomSrError extends Error {
  readonly code: DicomSrErrorCode;

  constructor(code: DicomSrErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "DicomSrError";
    this.code = code;
  }
}

export interface DicomSrMeasurement {
  name: string;
  value: string;
  unit: string;
  findingSite?: string;
  laterality?: string;
  trackingId?: string;
  trackingUid?: string;
  studyUid?: string;
  seriesUid?: string;
  sopUid?: string;
  frame?: number;
}

export interface DicomSrFinding {
  text: string;
  findingSite?: string;
  trackingId?: string;
}

export interface DicomSrSection {
  heading: string;
  lines: string[];
}

export interface ParsedDicomSr {
  template: DicomSrTemplate;
  sopClassUid?: string;
  sopInstanceUid?: string;
  studyInstanceUid?: string;
  seriesInstanceUid?: string;
  patientName?: string;
  patientId?: string;
  studyDate?: string;
  studyDescription?: string;
  seriesDescription?: string;
  documentTitle?: string;
  measurements: DicomSrMeasurement[];
  findings: DicomSrFinding[];
  sections: DicomSrSection[];
  priorText: string;
}

export interface DicomSrCandidateItem {
  itemType: "Measurement" | "Finding";
  itemText: string;
  source: typeof DICOM_SR_SOURCE;
}

// ---- Low-level DICOM Part 10 / Dataset binary parser ----------------------------------------

type DicomDataset = Record<string, unknown>;

const TAG_NAMES: Readonly<Record<string, string>> = {
  "00020010": "TransferSyntaxUID",
  "00080016": "SOPClassUID",
  "00080018": "SOPInstanceUID",
  "00080020": "StudyDate",
  "00080060": "Modality",
  "00080100": "CodeValue",
  "00080102": "CodingSchemeDesignator",
  "00080104": "CodeMeaning",
  "00081030": "StudyDescription",
  "0008103E": "SeriesDescription",
  "00081150": "ReferencedSOPClassUID",
  "00081155": "ReferencedSOPInstanceUID",
  "00081160": "ReferencedFrameNumber",
  "00081199": "ReferencedSOPSequence",
  "00100010": "PatientName",
  "00100020": "PatientID",
  "0020000D": "StudyInstanceUID",
  "0020000E": "SeriesInstanceUID",
  "004008EA": "MeasurementUnitsCodeSequence",
  "0040A010": "RelationshipType",
  "0040A040": "ValueType",
  "0040A043": "ConceptNameCodeSequence",
  "0040A124": "UID",
  "0040A160": "TextValue",
  "0040A168": "ConceptCodeSequence",
  "0040A300": "MeasuredValueSequence",
  "0040A30A": "NumericValue",
  "0040A375": "CurrentRequestedProcedureEvidenceSequence",
  "0040A385": "PertinentOtherEvidenceSequence",
  "0040A504": "ContentTemplateSequence",
  "0040A730": "ContentSequence",
  "0040DB00": "TemplateIdentifier",
  "00700022": "GraphicData",
  "00700023": "GraphicType",
};

/** Deepest SQ nesting read before a file is rejected, so crafted files cannot overflow the stack. */
const MAX_SQ_DEPTH = 64;

const KNOWN_SQ_TAGS: ReadonlySet<string> = new Set([
  "00081115", // ReferencedSeriesSequence
  "00081199",
  "004008EA",
  "0040A043",
  "0040A168",
  "0040A300",
  "0040A375",
  "0040A385",
  "0040A504",
  "0040A730",
]);

const LONG_EXPLICIT_VRS: ReadonlySet<string> = new Set([
  "OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT", "SV", "UV",
]);

const BINARY_VRS: ReadonlySet<string> = new Set(["OB", "OD", "OF", "OL", "OW", "UN"]);

let cachedUtf8Decoder: TextDecoder | null | undefined;

function decodeUtf8(slice: Uint8Array): string {
  if (cachedUtf8Decoder === undefined) {
    cachedUtf8Decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : null;
  }
  if (cachedUtf8Decoder) {
    return cachedUtf8Decoder.decode(slice);
  }
  // Fallback for environments (e.g. jsdom) without global TextDecoder
  let out = "";
  for (let i = 0; i < slice.length; i += 1) {
    out += String.fromCharCode(slice[i]);
  }
  try {
    return decodeURIComponent(escape(out));
  } catch {
    return out;
  }
}

function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, "0");
}

function isAsciiVr(b0: number, b1: number): boolean {
  return b0 >= 0x41 && b0 <= 0x5a && b1 >= 0x41 && b1 <= 0x5a;
}

function decodeDicomString(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) {
    end -= 1;
  }
  return decodeUtf8(bytes.subarray(0, end)).trim();
}

function isZeroFilled(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) if (bytes[i] !== 0) return false;
  return true;
}

interface ParseOptions {
  explicitVr: boolean;
  littleEndian: boolean;
}

function readUint16(view: DataView, offset: number, le: boolean): number {
  return view.getUint16(offset, le);
}

function readUint32(view: DataView, offset: number, le: boolean): number {
  return view.getUint32(offset, le);
}

function readDatasetElements(
  bytes: Uint8Array,
  view: DataView,
  startOffset: number,
  endOffset: number,
  opts: ParseOptions,
  stopAtItemDelim: boolean,
  maxGroup?: number,
  depth = 0,
): { dataset: DicomDataset; nextOffset: number } {
  if (depth > MAX_SQ_DEPTH) {
    throw new DicomSrError("not_dicom");
  }
  // Data that ends early must fail: a partly read SR looks like a complete one with fewer measurements.
  const incomplete = () => new DicomSrError("incomplete");
  const dataset: DicomDataset = {};
  let offset = startOffset;

  while (offset + 8 <= endOffset) {
    const group = readUint16(view, offset, opts.littleEndian);
    const element = readUint16(view, offset + 2, opts.littleEndian);

    // Item / Sequence Delimitation Items (always group FFFE)
    if (group === 0xfffe) {
      if (element === 0xe00d) {
        // Item Delimitation Item
        offset += 8;
        if (stopAtItemDelim) {
          return { dataset, nextOffset: offset };
        }
        continue;
      }
      if (element === 0xe0dd) {
        // Sequence Delimitation Item
        offset += 8;
        return { dataset, nextOffset: offset };
      }
    }

    if (maxGroup !== undefined && group > maxGroup) {
      return { dataset, nextOffset: offset };
    }

    // Zero padding after the last element of the file
    if (depth === 0 && group === 0 && element === 0 && isZeroFilled(bytes, offset, endOffset)) {
      return { dataset, nextOffset: endOffset };
    }

    const tag = hex4(group) + hex4(element);
    offset += 4;

    let vr = "";
    let length = 0;

    if (opts.explicitVr) {
      const b0 = bytes[offset];
      const b1 = bytes[offset + 1];
      if (!isAsciiVr(b0, b1)) {
        throw incomplete();
      }
      vr = String.fromCharCode(b0, b1);
      if (LONG_EXPLICIT_VRS.has(vr)) {
        if (offset + 8 > endOffset) throw incomplete();
        length = readUint32(view, offset + 4, opts.littleEndian);
        offset += 8;
      } else {
        length = readUint16(view, offset + 2, opts.littleEndian);
        offset += 4;
      }
    } else {
      length = readUint32(view, offset, opts.littleEndian);
      offset += 4;
      if (KNOWN_SQ_TAGS.has(tag) || length === 0xffffffff) {
        vr = "SQ";
      }
    }

    // UN with undefined length holds a sequence in Implicit VR Little Endian (PS3.5 6.2.2)
    const isUnknownSequence = vr === "UN" && length === 0xffffffff;
    const isSequence = vr === "SQ" || isUnknownSequence || (length === 0xffffffff && KNOWN_SQ_TAGS.has(tag));

    if (isSequence) {
      if (length !== 0xffffffff && offset + length > endOffset) throw incomplete();
      const seqEnd = length === 0xffffffff ? endOffset : offset + length;
      const itemOpts = isUnknownSequence ? { explicitVr: false, littleEndian: true } : opts;
      let closed = length !== 0xffffffff;
      const items: DicomDataset[] = [];
      while (offset + 8 <= seqEnd) {
        const itemGroup = readUint16(view, offset, opts.littleEndian);
        const itemElem = readUint16(view, offset + 2, opts.littleEndian);
        const itemLen = readUint32(view, offset + 4, opts.littleEndian);
        offset += 8;

        if (itemGroup === 0xfffe && itemElem === 0xe0dd) {
          closed = true;
          break;
        }
        if (itemGroup !== 0xfffe || itemElem !== 0xe000) {
          throw incomplete();
        }

        if (itemLen === 0xffffffff) {
          const parsedItem = readDatasetElements(bytes, view, offset, seqEnd, itemOpts, true, undefined, depth + 1);
          items.push(parsedItem.dataset);
          offset = parsedItem.nextOffset;
        } else {
          const itemEnd = offset + itemLen;
          if (itemEnd > seqEnd) throw incomplete();
          const parsedItem = readDatasetElements(bytes, view, offset, itemEnd, itemOpts, false, undefined, depth + 1);
          items.push(parsedItem.dataset);
          offset = itemEnd;
        }
      }
      if (!closed) throw incomplete();
      if (length !== 0xffffffff) {
        offset = seqEnd;
      }
      const key = TAG_NAMES[tag] ?? tag;
      dataset[key] = items;
      continue;
    }

    if (length === 0xffffffff) {
      // Skip undefined-length non-SQ value (e.g. encapsulated pixel data) until FFFE,E0DD
      let closed = false;
      while (offset + 8 <= endOffset) {
        const g = readUint16(view, offset, opts.littleEndian);
        const e = readUint16(view, offset + 2, opts.littleEndian);
        const l = readUint32(view, offset + 4, opts.littleEndian);
        offset += 8;
        if (g === 0xfffe && e === 0xe0dd) {
          closed = true;
          break;
        }
        if (l !== 0xffffffff && offset + l <= endOffset) {
          offset += l;
        }
      }
      if (!closed) throw incomplete();
      continue;
    }

    if (offset + length > endOffset) {
      throw incomplete();
    }

    const key = TAG_NAMES[tag];
    if (key) {
      const slice = bytes.subarray(offset, offset + length);
      if (vr === "US" && length >= 2) {
        dataset[key] = view.getUint16(offset, opts.littleEndian);
      } else if (vr === "SS" && length >= 2) {
        dataset[key] = view.getInt16(offset, opts.littleEndian);
      } else if (vr === "UL" && length >= 4) {
        dataset[key] = view.getUint32(offset, opts.littleEndian);
      } else if (vr === "SL" && length >= 4) {
        dataset[key] = view.getInt32(offset, opts.littleEndian);
      } else if (vr === "FL" && length >= 4) {
        dataset[key] = view.getFloat32(offset, opts.littleEndian);
      } else if (vr === "FD" && length >= 8) {
        dataset[key] = view.getFloat64(offset, opts.littleEndian);
      } else if (!BINARY_VRS.has(vr)) {
        const decoded = decodeDicomString(slice);
        dataset[key] = decoded.includes("\\") ? decoded.split("\\").map((s) => s.trim()) : decoded;
      }
    }

    offset += length;
  }

  // An item that must be closed by a delimiter was not, or a few stray bytes are left over.
  if (stopAtItemDelim || (offset < endOffset && !isZeroFilled(bytes, offset, endOffset))) {
    throw incomplete();
  }
  return { dataset, nextOffset: offset };
}

/**
 * Parses a raw DICOM Part 10 (.dcm) binary or raw DICOM dataset into a naturalised object.
 */
export function parseDicomBuffer(input: ArrayBuffer | Uint8Array): DicomDataset {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > DICOM_SR_MAX_BYTES) {
    throw new DicomSrError("too_large");
  }
  if (bytes.byteLength < 12) {
    throw new DicomSrError("not_dicom");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let hasPart10Header = false;

  if (
    bytes.byteLength >= 132 &&
    bytes[128] === 0x44 && // D
    bytes[129] === 0x49 && // I
    bytes[130] === 0x43 && // C
    bytes[131] === 0x4d // M
  ) {
    offset = 132;
    hasPart10Header = true;
  }

  let transferSyntaxUid = "1.2.840.10008.1.2.1"; // Explicit VR Little Endian default
  const merged: DicomDataset = {};

  if (hasPart10Header) {
    const meta = readDatasetElements(
      bytes,
      view,
      offset,
      bytes.byteLength,
      { explicitVr: true, littleEndian: true },
      false,
      0x0002,
    );
    Object.assign(merged, meta.dataset);
    offset = meta.nextOffset;
    if (typeof meta.dataset.TransferSyntaxUID === "string" && meta.dataset.TransferSyntaxUID) {
      transferSyntaxUid = meta.dataset.TransferSyntaxUID;
    }
  } else {
    // Check if raw dataset starts with valid group (0002 or 0008) in LE
    const firstGroup = readUint16(view, 0, true);
    if (firstGroup !== 0x0002 && firstGroup !== 0x0008) {
      throw new DicomSrError("not_dicom");
    }
    const maybeExplicit = isAsciiVr(bytes[4], bytes[5]);
    transferSyntaxUid = maybeExplicit ? "1.2.840.10008.1.2.1" : "1.2.840.10008.1.2";
  }

  if (transferSyntaxUid === "1.2.840.10008.1.2.1.99") {
    throw new DicomSrError("deflated");
  }
  const explicitVr = transferSyntaxUid !== "1.2.840.10008.1.2";
  const littleEndian = transferSyntaxUid !== "1.2.840.10008.1.2.2";

  const body = readDatasetElements(
    bytes,
    view,
    offset,
    bytes.byteLength,
    { explicitVr, littleEndian },
    false,
  );
  Object.assign(merged, body.dataset);

  if (Object.keys(merged).length === 0) {
    throw new DicomSrError("not_dicom");
  }

  return merged;
}

// ---- Naturalised DICOM JSON helpers ---------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getField(node: Record<string, unknown>, keyword: string, tag?: string): unknown {
  if (keyword in node) return node[keyword];
  if (tag && tag in node) {
    const raw = node[tag];
    if (isRecord(raw) && "Value" in raw) return raw.Value;
    return raw;
  }
  return undefined;
}

function firstString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const s = firstString(entry);
      if (s) return s;
    }
  }
  if (isRecord(value)) {
    if (typeof value.Alphabetic === "string") return value.Alphabetic.trim();
    if ("Value" in value) return firstString(value.Value);
  }
  return "";
}

function asSequence(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord);
  }
  if (isRecord(value)) {
    if (Array.isArray(value.Value)) {
      return value.Value.filter(isRecord);
    }
    return [value];
  }
  return [];
}

interface CodeItem {
  value: string;
  scheme: string;
  meaning: string;
}

function readCodeSequence(node: Record<string, unknown>, keyword: string, tag?: string): CodeItem | null {
  const seq = asSequence(getField(node, keyword, tag));
  if (seq.length === 0) return null;
  const first = seq[0];
  const value = firstString(getField(first, "CodeValue", "00080100"));
  const scheme = firstString(getField(first, "CodingSchemeDesignator", "00080102"));
  const meaning = firstString(getField(first, "CodeMeaning", "00080104"));
  if (!value && !meaning) return null;
  return { value, scheme, meaning };
}

function normalizeUnit(codeValue: string, codeMeaning: string): string {
  const raw = (codeValue || codeMeaning).trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (lower === "[hnsf'u]" || lower === "hu" || lower === "hounsfield unit") return "HU";
  if (lower === "mm" || lower === "millimeter" || lower === "millimeters") return "mm";
  if (lower === "cm" || lower === "centimeter" || lower === "centimeters") return "cm";
  if (lower === "mm2" || lower === "mm^2") return "mm2";
  if (lower === "cm2" || lower === "cm^2") return "cm2";
  if (lower === "mm3" || lower === "mm^3") return "mm3";
  if (lower === "cm3" || lower === "cm^3") return "cm3";
  if (lower === "ml" || lower === "milliliter") return "mL";
  if (lower === "%" || lower === "percent") return "%";
  if (lower === "1" || lower === "no units" || lower === "{ratio}") return "";
  return codeValue || codeMeaning;
}

function formatStudyDate(raw: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : raw.trim();
}

function parseFrameNumber(raw: unknown): number | undefined {
  const s = firstString(raw);
  if (!s) return undefined;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function extractImageReference(node: Record<string, unknown>): { sopUid?: string; frame?: number } {
  const refSeq = asSequence(getField(node, "ReferencedSOPSequence", "00081199"));
  if (refSeq.length > 0) {
    const first = refSeq[0];
    const sopUid = firstString(getField(first, "ReferencedSOPInstanceUID", "00081155")) || undefined;
    const frame = parseFrameNumber(getField(first, "ReferencedFrameNumber", "00081160"));
    if (sopUid || frame !== undefined) {
      return { sopUid, frame };
    }
  }
  const children = asSequence(getField(node, "ContentSequence", "0040A730"));
  for (const child of children) {
    const childType = firstString(getField(child, "ValueType", "0040A040")).toUpperCase();
    if (childType === "IMAGE" || childType === "SCOORD" || childType === "SCOORD3D") {
      const ref = extractImageReference(child);
      if (ref.sopUid || ref.frame !== undefined) return ref;
    }
  }
  return {};
}

// ---- Template detection & content tree traversal --------------------------------------------

const TRACKING_ID_CODES = new Set(["112039"]);
const TRACKING_UID_CODES = new Set(["112040"]);
const FINDING_CODES = new Set(["121071", "121070"]);
const FINDING_SITE_CODES = new Set(["G-C0E3", "363698007", "RID5825"]);
const LATERALITY_CODES = new Set(["G-C171", "272741003"]);
const MEASUREMENT_GROUP_CODES = new Set(["125007"]);
const QUALITATIVE_CONTAINER_CODES = new Set(["C0034375", "126011"]);
const NARRATIVE_FINDING_CODES = new Set(["121071", "121073", "121077"]);

function isCodeMatch(code: CodeItem | null, values: ReadonlySet<string>, meaningPattern?: RegExp): boolean {
  if (!code) return false;
  if (code.value && values.has(code.value)) return true;
  if (meaningPattern && code.meaning && meaningPattern.test(code.meaning)) return true;
  return false;
}

function hasNumContent(nodes: Record<string, unknown>[]): boolean {
  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    if (vt === "NUM") return true;
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    if (concept && (concept.value === "126010" || concept.value === "125007")) return true;
    const children = asSequence(getField(node, "ContentSequence", "0040A730"));
    if (children.length > 0 && hasNumContent(children)) return true;
  }
  return false;
}

function detectTemplate(dataset: Record<string, unknown>, contentSeq: Record<string, unknown>[]): DicomSrTemplate | null {
  const tplSeq = asSequence(getField(dataset, "ContentTemplateSequence", "0040A504"));
  for (const item of tplSeq) {
    const id = firstString(getField(item, "TemplateIdentifier", "0040DB00")).replace(/^TID\s*/i, "");
    if (id === "1500") return "TID1500";
    if (id === "2000") return "TID2000";
    if (id) return null; // Explicit unsupported template (e.g. 5000, 5200, 10001 RDSR)
  }
  if (hasNumContent(contentSeq)) return "TID1500";
  if (contentSeq.length > 0) return "TID2000";
  return null;
}

// ---- Finding text written as Comment ---------------------------------------------------------

/**
 * Device Observer UIDs of DICOM SR files exported by Hartren Reporting: the current UID under the
 * registered Hartren OID root, and the earlier 2.25 UID written before that root.
 */
const HARTREN_DEVICE_OBSERVER_UIDS: ReadonlySet<string> = new Set([
  "1.3.6.1.4.1.68283.1.2",
  "2.25.167005870502236183675450677396692496664",
]);

/**
 * True when the SR was exported by Hartren Reporting, which writes free-text findings as Comment (121106, DCM).
 * Other producers use Comment for labels, so their comments are not read as findings.
 */
function writesFindingsAsComments(root: Record<string, unknown>[]): boolean {
  return root.some(
    (n) =>
      firstString(getField(n, "ValueType", "0040A040")).toUpperCase() === "UIDREF" &&
      readCodeSequence(n, "ConceptNameCodeSequence", "0040A043")?.value === "121012" &&
      HARTREN_DEVICE_OBSERVER_UIDS.has(firstString(getField(n, "UID", "0040A124")).trim()),
  );
}

const isComment = (node: Record<string, unknown>): boolean =>
  firstString(getField(node, "ValueType", "0040A040")).toUpperCase() === "TEXT" &&
  readCodeSequence(node, "ConceptNameCodeSequence", "0040A043")?.value === "121106";

/** Comment items of a measurement group that hold finding text. Without a NUM, the last Comment is the measurement itself. */
function findingComments(group: Record<string, unknown>[]): Set<Record<string, unknown>> {
  const comments = group.filter(isComment);
  const hasNum = group.some((n) => firstString(getField(n, "ValueType", "0040A040")).toUpperCase() === "NUM");
  if (!hasNum) comments.pop();
  return new Set(comments);
}

interface DocContext {
  findingsAsComments: boolean;
}

interface GroupContext {
  doc?: DocContext;
  inMeasurementGroup?: boolean;
  trackingId?: string;
  trackingUid?: string;
  finding?: string;
  findingSite?: string;
  laterality?: string;
  sopUid?: string;
  frame?: number;
  inQualitative?: boolean;
}

function composeMeasurementName(conceptMeaning: string, ctx: GroupContext): string {
  const parts: string[] = [];
  if (ctx.laterality && (!ctx.findingSite || !ctx.findingSite.toLowerCase().includes(ctx.laterality.toLowerCase()))) {
    parts.push(ctx.laterality);
  }
  if (ctx.findingSite) parts.push(ctx.findingSite);
  if (ctx.finding && (!ctx.findingSite || ctx.finding.toLowerCase() !== ctx.findingSite.toLowerCase())) {
    parts.push(ctx.finding);
  }
  const base = conceptMeaning.trim() || "Measurement";
  if (parts.length === 0) {
    return ctx.trackingId ? `${ctx.trackingId} ${base}` : base;
  }
  const prefix = parts.join(" ");
  if (prefix.toLowerCase().includes(base.toLowerCase())) {
    return prefix;
  }
  return `${prefix} ${base}`;
}

function extractTid1500(
  nodes: Record<string, unknown>[],
  studyUid: string | undefined,
  seriesUid: string | undefined,
  measurements: DicomSrMeasurement[],
  findings: DicomSrFinding[],
  sections: DicomSrSection[],
  ctx: GroupContext = {},
): void {
  // First pass on sibling metadata within a Measurement Group or Container so NUM/TEXT children inherit it
  const localCtx: GroupContext = { ...ctx };
  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    if (vt === "TEXT" && isCodeMatch(concept, TRACKING_ID_CODES, /^tracking identifier$/i)) {
      localCtx.trackingId = firstString(getField(node, "TextValue", "0040A160")) || localCtx.trackingId;
    } else if (vt === "UIDREF" && isCodeMatch(concept, TRACKING_UID_CODES, /^tracking unique identifier$/i)) {
      localCtx.trackingUid = firstString(getField(node, "UID", "0040A124")) || localCtx.trackingUid;
    } else if (vt === "CODE" && isCodeMatch(concept, FINDING_CODES, /^finding$/i)) {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) localCtx.finding = codeVal.meaning;
    } else if (vt === "CODE" && isCodeMatch(concept, FINDING_SITE_CODES, /^finding site$/i)) {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) localCtx.findingSite = codeVal.meaning;
      // Check laterality nested under Finding Site
      const siteChildren = asSequence(getField(node, "ContentSequence", "0040A730"));
      for (const sc of siteChildren) {
        const scConcept = readCodeSequence(sc, "ConceptNameCodeSequence", "0040A043");
        if (isCodeMatch(scConcept, LATERALITY_CODES, /^laterality$/i)) {
          const lat = readCodeSequence(sc, "ConceptCodeSequence", "0040A168");
          if (lat?.meaning) localCtx.laterality = lat.meaning;
        }
      }
    } else if (vt === "CODE" && isCodeMatch(concept, LATERALITY_CODES, /^laterality$/i)) {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) localCtx.laterality = codeVal.meaning;
    } else if (vt === "IMAGE" || vt === "SCOORD" || vt === "SCOORD3D") {
      const ref = extractImageReference(node);
      if (ref.sopUid && !localCtx.sopUid) localCtx.sopUid = ref.sopUid;
      if (ref.frame !== undefined && localCtx.frame === undefined) localCtx.frame = ref.frame;
    }
  }

  const groupComments =
    localCtx.inMeasurementGroup && localCtx.doc?.findingsAsComments ? findingComments(nodes) : undefined;

  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    const children = asSequence(getField(node, "ContentSequence", "0040A730"));

    if (vt === "CONTAINER") {
      const isMeasGroup = isCodeMatch(concept, MEASUREMENT_GROUP_CODES, /^measurement group$/i);
      const isQualitative = isCodeMatch(concept, QUALITATIVE_CONTAINER_CODES, /^qualitative evaluations$/i);
      const nextCtx: GroupContext = isMeasGroup
        ? { doc: localCtx.doc, inMeasurementGroup: true, inQualitative: false }
        : { ...localCtx, inMeasurementGroup: false, inQualitative: localCtx.inQualitative || isQualitative };
      if (children.length > 0) {
        extractTid1500(children, studyUid, seriesUid, measurements, findings, sections, nextCtx);
      }
      continue;
    }

    if (vt === "NUM") {
      const mvSeq = asSequence(getField(node, "MeasuredValueSequence", "0040A300"));
      const mv = mvSeq[0];
      const rawValue = mv ? firstString(getField(mv, "NumericValue", "0040A30A")) : "";
      const unitCode = mv ? readCodeSequence(mv, "MeasurementUnitsCodeSequence", "004008EA") : null;
      const unit = unitCode ? normalizeUnit(unitCode.value, unitCode.meaning) : "";
      const imgRef = extractImageReference(node);
      const sopUid = imgRef.sopUid ?? localCtx.sopUid;
      const frame = imgRef.frame ?? localCtx.frame;

      if (rawValue) {
        measurements.push({
          name: composeMeasurementName(concept?.meaning || "", localCtx),
          value: rawValue,
          unit,
          ...(localCtx.findingSite ? { findingSite: localCtx.findingSite } : {}),
          ...(localCtx.laterality ? { laterality: localCtx.laterality } : {}),
          ...(localCtx.trackingId ? { trackingId: localCtx.trackingId } : {}),
          ...(localCtx.trackingUid ? { trackingUid: localCtx.trackingUid } : {}),
          ...(studyUid ? { studyUid } : {}),
          ...(seriesUid ? { seriesUid } : {}),
          ...(sopUid ? { sopUid } : {}),
          ...(frame !== undefined ? { frame } : {}),
        });
      }
      continue;
    }

    if (vt === "TEXT") {
      if (isCodeMatch(concept, TRACKING_ID_CODES, /^tracking identifier$/i)) continue;
      const text = firstString(getField(node, "TextValue", "0040A160"));
      if (!text) continue;
      const isFindingComment =
        !!groupComments?.has(node) || (!!localCtx.inQualitative && !!localCtx.doc?.findingsAsComments && isComment(node));
      const isNarrative = isFindingComment || isCodeMatch(concept, NARRATIVE_FINDING_CODES, /finding|impression|conclusion/i);
      if (localCtx.inQualitative || isNarrative) {
        const heading = isFindingComment ? "Finding" : concept?.meaning || "Finding";
        const formatted =
          localCtx.findingSite && !text.toLowerCase().includes(localCtx.findingSite.toLowerCase())
            ? `${localCtx.findingSite}: ${text}`
            : text;
        findings.push({
          text: formatted,
          ...(localCtx.findingSite ? { findingSite: localCtx.findingSite } : {}),
          ...(localCtx.trackingId ? { trackingId: localCtx.trackingId } : {}),
        });
        sections.push({ heading, lines: [formatted] });
      }
      continue;
    }

    if (vt === "CODE" && localCtx.inQualitative) {
      if (isCodeMatch(concept, FINDING_SITE_CODES) || isCodeMatch(concept, LATERALITY_CODES)) continue;
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) {
        const label = concept?.meaning ? `${concept.meaning}: ${codeVal.meaning}` : codeVal.meaning;
        findings.push({
          text: label,
          ...(localCtx.findingSite ? { findingSite: localCtx.findingSite } : {}),
          ...(localCtx.trackingId ? { trackingId: localCtx.trackingId } : {}),
        });
        sections.push({ heading: "Qualitative Evaluations", lines: [label] });
      }
    }
  }
}

function extractTid2000(nodes: Record<string, unknown>[], sections: DicomSrSection[], currentHeading = "Report"): void {
  const bucketLines: string[] = [];

  for (const node of nodes) {
    const vt = firstString(getField(node, "ValueType", "0040A040")).toUpperCase();
    const concept = readCodeSequence(node, "ConceptNameCodeSequence", "0040A043");
    const children = asSequence(getField(node, "ContentSequence", "0040A730"));

    if (vt === "CONTAINER") {
      const heading = concept?.meaning || currentHeading;
      if (children.length > 0) {
        extractTid2000(children, sections, heading);
      }
      continue;
    }

    if (vt === "TEXT") {
      const text = firstString(getField(node, "TextValue", "0040A160"));
      if (text) {
        const label = concept?.meaning;
        const line =
          label && label.toLowerCase() !== currentHeading.toLowerCase() && !/^text$/i.test(label)
            ? `${label}: ${text}`
            : text;
        bucketLines.push(line);
      }
    } else if (vt === "CODE") {
      const codeVal = readCodeSequence(node, "ConceptCodeSequence", "0040A168");
      if (codeVal?.meaning) {
        const label = concept?.meaning;
        bucketLines.push(label ? `${label}: ${codeVal.meaning}` : codeVal.meaning);
      }
    }

    if (children.length > 0) {
      extractTid2000(children, sections, concept?.meaning || currentHeading);
    }
  }

  if (bucketLines.length > 0) {
    const existing = sections.find((s) => s.heading.toLowerCase() === currentHeading.toLowerCase());
    if (existing) {
      existing.lines.push(...bucketLines);
    } else {
      sections.push({ heading: currentHeading, lines: bucketLines });
    }
  }
}

export function formatDicomSrPriorText(parsed: Omit<ParsedDicomSr, "priorText">, maxChars = 200000): string {
  const lines: string[] = [];
  const label = parsed.template === "TID1500" ? "TID 1500 Measurement Report" : "TID 2000 Basic Text SR";
  lines.push(`DICOM SR Prior (${label})`);
  if (parsed.studyDate) lines.push(`Study Date: ${parsed.studyDate}`);
  if (parsed.studyDescription) lines.push(`Study: ${parsed.studyDescription}`);
  if (parsed.documentTitle) lines.push(`Title: ${parsed.documentTitle}`);

  if (parsed.measurements.length > 0) {
    lines.push("", "Measurements:");
    for (const m of parsed.measurements) {
      const qty = m.unit ? `${m.value} ${m.unit}` : m.value;
      const meta: string[] = [];
      if (m.findingSite && !m.name.toLowerCase().includes(m.findingSite.toLowerCase())) {
        meta.push(m.findingSite);
      }
      if (m.trackingId) meta.push(`ID: ${m.trackingId}`);
      const suffix = meta.length > 0 ? ` (${meta.join(", ")})` : "";
      lines.push(`- ${m.name}: ${qty}${suffix}`);
    }
  }

  if (parsed.template === "TID1500" && parsed.findings.length > 0) {
    lines.push("", "Findings:");
    for (const f of parsed.findings) {
      lines.push(`- ${f.text}`);
    }
  } else if (parsed.sections.length > 0) {
    for (const sec of parsed.sections) {
      lines.push("", `${sec.heading}:`);
      for (const line of sec.lines) {
        lines.push(line);
      }
    }
  }

  const full = lines.join("\n").trim();
  return full.length > maxChars ? full.slice(0, maxChars).trimEnd() : full;
}

/**
 * Parses a naturalised DICOM SR dataset object (e.g. from parseDicomBuffer or OHIF metadata).
 */
export function parseDicomSrDataset(input: unknown): ParsedDicomSr {
  if (!isRecord(input)) {
    throw new DicomSrError("not_dicom");
  }

  const sopClassUid = firstString(getField(input, "SOPClassUID", "00080016")) || undefined;
  const modality = firstString(getField(input, "Modality", "00080060")).toUpperCase();
  const contentSeq = asSequence(getField(input, "ContentSequence", "0040A730"));

  const isSr =
    (sopClassUid !== undefined && DICOM_SR_SOP_CLASS_UIDS.has(sopClassUid)) ||
    modality === "SR" ||
    contentSeq.length > 0;

  if (!isSr) {
    throw new DicomSrError("not_sr");
  }

  const template = detectTemplate(input, contentSeq);
  if (!template) {
    throw new DicomSrError("unsupported_template");
  }

  const sopInstanceUid = firstString(getField(input, "SOPInstanceUID", "00080018")) || undefined;
  const studyInstanceUid = firstString(getField(input, "StudyInstanceUID", "0020000D")) || undefined;
  const seriesInstanceUid = firstString(getField(input, "SeriesInstanceUID", "0020000E")) || undefined;
  const patientName = firstString(getField(input, "PatientName", "00100010")) || undefined;
  const patientId = firstString(getField(input, "PatientID", "00100020")) || undefined;
  const rawDate = firstString(getField(input, "StudyDate", "00080020"));
  const studyDate = rawDate ? formatStudyDate(rawDate) : undefined;
  const studyDescription = firstString(getField(input, "StudyDescription", "00081030")) || undefined;
  const seriesDescription = firstString(getField(input, "SeriesDescription", "0008103E")) || undefined;
  const titleCode = readCodeSequence(input, "ConceptNameCodeSequence", "0040A043");
  const documentTitle = titleCode?.meaning || undefined;

  const measurements: DicomSrMeasurement[] = [];
  const findings: DicomSrFinding[] = [];
  const sections: DicomSrSection[] = [];

  if (template === "TID1500") {
    extractTid1500(contentSeq, studyInstanceUid, seriesInstanceUid, measurements, findings, sections, {
      doc: { findingsAsComments: writesFindingsAsComments(contentSeq) },
    });
  } else {
    extractTid2000(contentSeq, sections, documentTitle || "Report");
  }

  if (measurements.length === 0 && findings.length === 0 && sections.length === 0) {
    throw new DicomSrError("empty_sr");
  }

  const base: Omit<ParsedDicomSr, "priorText"> = {
    template,
    ...(sopClassUid ? { sopClassUid } : {}),
    ...(sopInstanceUid ? { sopInstanceUid } : {}),
    ...(studyInstanceUid ? { studyInstanceUid } : {}),
    ...(seriesInstanceUid ? { seriesInstanceUid } : {}),
    ...(patientName ? { patientName } : {}),
    ...(patientId ? { patientId } : {}),
    ...(studyDate ? { studyDate } : {}),
    ...(studyDescription ? { studyDescription } : {}),
    ...(seriesDescription ? { seriesDescription } : {}),
    ...(documentTitle ? { documentTitle } : {}),
    measurements,
    findings,
    sections,
  };

  return {
    ...base,
    priorText: formatDicomSrPriorText(base),
  };
}

/**
 * Parses a raw .dcm binary buffer into a ParsedDicomSr.
 */
export function parseDicomSrBuffer(input: ArrayBuffer | Uint8Array): ParsedDicomSr {
  return parseDicomSrDataset(parseDicomBuffer(input));
}

/**
 * Parses a browser File (.dcm) into a ParsedDicomSr.
 */
export async function parseDicomSrFile(file: File): Promise<ParsedDicomSr> {
  if (file.size > DICOM_SR_MAX_BYTES) {
    throw new DicomSrError("too_large");
  }
  const buffer = await file.arrayBuffer();
  return parseDicomSrBuffer(buffer);
}

/**
 * True when an item is an unverified candidate imported from a DICOM SR.
 */
export function isDicomSrItem(item: { source?: string | null; Source?: string | null } | null | undefined): boolean {
  const source = String(item?.source ?? item?.Source ?? "").trim().toLowerCase();
  return source === DICOM_SR_SOURCE.toLowerCase();
}

/**
 * Builds Report Data candidate items (Measurements + qualitative Findings) from a parsed TID 1500 SR.
 */
export function buildDicomSrReportItems(parsed: ParsedDicomSr): DicomSrCandidateItem[] {
  const items: DicomSrCandidateItem[] = [];

  for (const m of parsed.measurements) {
    const locationParts = [m.laterality, m.findingSite].filter(Boolean);
    const payload: Record<string, unknown> = {
      name: m.name,
      value: m.value,
      unit: m.unit,
      ...(locationParts.length > 0 ? { location: locationParts.join(" ") } : {}),
      ...(m.studyUid ? { studyUid: m.studyUid } : {}),
      ...(m.seriesUid ? { seriesUid: m.seriesUid } : {}),
      ...(m.sopUid ? { sopUid: m.sopUid } : {}),
      ...(m.frame !== undefined ? { frame: m.frame } : {}),
      ...(m.trackingId ? { trackingId: m.trackingId } : {}),
      ...(m.trackingUid ? { trackingUid: m.trackingUid } : {}),
    };
    items.push({
      itemType: "Measurement",
      itemText: JSON.stringify(payload),
      source: DICOM_SR_SOURCE,
    });
  }

  for (const f of parsed.findings) {
    const text = f.text.trim();
    if (!text) continue;
    items.push({
      itemType: "Finding",
      itemText: text,
      source: DICOM_SR_SOURCE,
    });
  }

  return items;
}

interface MeasurementKey {
  text: string;
  name: string;
  value: string;
  unit: string;
  trackingUid: string;
  trackingId: string;
  studyUid: string;
  image: string;
}

function measurementKey(text: string): MeasurementKey {
  let p: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) p = parsed;
  } catch {
    // Not JSON: compared as plain text below.
  }
  const s = (k: string) => String(p[k] ?? "").trim();
  const value = s("value");
  return {
    text: text.trim().toLowerCase(),
    name: s("name").toLowerCase(),
    value: value !== "" && Number.isFinite(Number(value)) ? String(Number(value)) : value,
    unit: s("unit").toLowerCase(),
    trackingUid: s("trackingUid"),
    trackingId: s("trackingId"),
    studyUid: s("studyUid"),
    image: s("sopUid") ? s("sopUid") + "#" + s("frame") : "",
  };
}

const agrees = (a: string, b: string) => !a || !b || a === b;

/** The same measurement with the same result. */
function isSameMeasurement(a: MeasurementKey, b: MeasurementKey): boolean {
  if (!a.name || !b.name) return a.text === b.text;
  return (
    a.name === b.name &&
    a.value === b.value &&
    a.unit === b.unit &&
    agrees(a.trackingUid, b.trackingUid) &&
    agrees(a.trackingId, b.trackingId) &&
    agrees(a.studyUid, b.studyUid) &&
    agrees(a.image, b.image)
  );
}

/** The same tracked measurement in the same study, whatever its value. */
function isSameTracked(a: MeasurementKey, b: MeasurementKey): boolean {
  return !!a.trackingUid && a.trackingUid === b.trackingUid && a.name === b.name && agrees(a.studyUid, b.studyUid);
}

export interface DicomSrMatch {
  candidate: DicomSrCandidateItem;
  /** Index of the existing item whose value this candidate changes; undefined for a new item. */
  replacesIndex?: number;
}

/**
 * Compares candidates with the items already in the report. Unchanged items are left out, a new
 * value for a measurement that is already there points to that item, and everything else is new.
 * Each existing measurement matches one candidate, so two lesions of the same size both stay.
 */
export function matchDicomSrItems(
  candidates: readonly DicomSrCandidateItem[],
  existingItems: readonly { itemType?: string; ItemType?: string; itemText?: string; ItemText?: string }[],
): DicomSrMatch[] {
  const typeOf = (i: (typeof existingItems)[number]) => String(i.itemType ?? i.ItemType ?? "");
  const textOf = (i: (typeof existingItems)[number]) => String(i.itemText ?? i.ItemText ?? "").trim();
  const findings = new Set(existingItems.filter((i) => typeOf(i) === "Finding").map((i) => textOf(i).toLowerCase()));
  const open = new Map<number, MeasurementKey>();
  existingItems.forEach((item, index) => {
    if (typeOf(item) === "Measurement") open.set(index, measurementKey(textOf(item)));
  });

  const keys = candidates.map((c) => (c.itemType === "Measurement" ? measurementKey(c.itemText) : null));
  const unchanged = new Set<number>();
  const replaces = new Map<number, number>();
  const pair = (test: (a: MeasurementKey, b: MeasurementKey) => boolean, onMatch: (candidate: number, existing: number) => void) => {
    keys.forEach((key, c) => {
      if (!key || unchanged.has(c)) return;
      for (const [index, existing] of open) {
        if (test(key, existing)) {
          open.delete(index);
          onMatch(c, index);
          return;
        }
      }
    });
  };
  // Tracked matches first, so an untracked item with the same numbers cannot take their place.
  pair((a, b) => isSameTracked(a, b) && isSameMeasurement(a, b), (c) => unchanged.add(c));
  pair(isSameMeasurement, (c) => unchanged.add(c));
  pair(isSameTracked, (c, index) => replaces.set(c, index));

  const out: DicomSrMatch[] = [];
  candidates.forEach((candidate, c) => {
    if (keys[c]) {
      if (!unchanged.has(c)) out.push({ candidate, ...(replaces.has(c) ? { replacesIndex: replaces.get(c) } : {}) });
      return;
    }
    const text = candidate.itemText.trim().toLowerCase();
    if (findings.has(text)) return;
    findings.add(text);
    out.push({ candidate });
  });
  return out;
}

/**
 * Filters out candidates that already exist in the report so re-importing never duplicates
 * or overwrites radiologist edits. A changed value counts as new: see matchDicomSrItems.
 */
export function filterNewDicomSrItems(
  candidates: readonly DicomSrCandidateItem[],
  existingItems: readonly { itemType?: string; ItemType?: string; itemText?: string; ItemText?: string }[],
): DicomSrCandidateItem[] {
  return matchDicomSrItems(candidates, existingItems).map((m) => m.candidate);
}
