/**
 * Minimal DICOM Part 10 writer (Explicit VR Little Endian, 1.2.840.10008.1.2.1) and a
 * TID 1500 / TID 2000 Structured Report builder used by the built-in mock of the DICOM SR demos.
 *
 * The output follows the same SR layout the Hartren API writes for
 * POST /api/StructuredReport/DicomSr: a Comprehensive 3D SR with the TID 1500 template,
 * observation context (person and device observer), an Image Library, Measurement Groups with
 * tracking identifiers and linked findings, and Qualitative Evaluations with the report text.
 *
 * Every identifier here is synthetic. The UIDs Hartren generates use the registered Hartren OID root
 * 1.3.6.1.4.1.68283: 1.3.6.1.4.1.68283.1.1 (Implementation Class UID), 1.3.6.1.4.1.68283.1.2 (Device Observer UID),
 * 1.3.6.1.4.1.68283.1.3.N (SR SOP Instance and Series Instance UIDs) and 1.3.6.1.4.1.68283.1.4.N (Tracking UIDs).
 */

export const EXPLICIT_VR_LITTLE_ENDIAN = "1.2.840.10008.1.2.1";
export const COMPREHENSIVE_3D_SR_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.88.34";
export const BASIC_TEXT_SR_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.88.11";
export const CT_IMAGE_STORAGE_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.2";

/** Registered Hartren OID root (IANA Private Enterprise Number 68283). */
export const HARTREN_OID_ROOT = "1.3.6.1.4.1.68283";
export const IMPLEMENTATION_CLASS_UID = HARTREN_OID_ROOT + ".1.1";
export const DEVICE_OBSERVER_UID = HARTREN_OID_ROOT + ".1.2";
/** Device Observer UID written by Hartren exports before the registered root. Import still recognizes it. */
export const EARLIER_DEVICE_OBSERVER_UID = "2.25.167005870502236183675450677396692496664";
export const IMPLEMENTATION_VERSION_NAME = "HARTREN_SR_1";
export const MANUFACTURER = "Hartren";
export const MANUFACTURER_MODEL_NAME = "Hartren Reporting";
export const SOFTWARE_VERSION = "1.0";
export const SANDBOX_WATERMARK_TEXT = "SANDBOX — NOT FOR CLINICAL USE";

export type Code = readonly [value: string, scheme: string, meaning: string];

export type SrNode =
  | { kind: "container"; rel: string; concept: Code; children: SrNode[] }
  | { kind: "text"; rel: string; concept: Code; text: string; children?: SrNode[] }
  | { kind: "code"; rel: string; concept: Code; value: Code }
  | { kind: "uidref"; rel: string; concept: Code; uid: string }
  | { kind: "pname"; rel: string; concept: Code; name: string }
  | { kind: "num"; rel: string; concept: Code; value: string; unit: Code; children?: SrNode[] }
  | { kind: "image"; rel: string; sopClassUid: string; sopInstanceUid: string; frame?: number; concept?: Code }
  | { kind: "scoord3d"; rel: string; graphicType: string; concept?: Code; points: readonly (readonly [x: number, y: number, z: number])[]; frameOfReferenceUid?: string }
  | { kind: "scoord"; rel: string; graphicType: string; concept?: Code; points: readonly (readonly [column: number, row: number])[]; children?: SrNode[] };

interface El {
  group: number;
  element: number;
  vr: string;
  value?: Uint8Array;
  items?: El[][];
}

const encoder = new TextEncoder();
const LONG_VRS = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT"]);

function padEven(bytes: Uint8Array, pad: number): Uint8Array {
  if (bytes.length % 2 === 0) return bytes;
  const out = new Uint8Array(bytes.length + 1);
  out.set(bytes);
  out[bytes.length] = pad;
  return out;
}

function str(group: number, element: number, vr: string, value: string): El {
  return { group, element, vr, value: padEven(encoder.encode(value), vr === "UI" ? 0x00 : 0x20) };
}

function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}

function seq(group: number, element: number, items: El[][]): El {
  return { group, element, vr: "SQ", items };
}

function codeItem([value, scheme, meaning]: Code): El[] {
  return [str(0x0008, 0x0100, "SH", value), str(0x0008, 0x0102, "SH", scheme), str(0x0008, 0x0104, "LO", meaning)];
}

function encodeElements(elements: readonly El[]): Uint8Array {
  const sorted = [...elements].sort((a, b) => a.group - b.group || a.element - b.element);
  const parts: Uint8Array[] = [];
  for (const el of sorted) {
    const long = LONG_VRS.has(el.vr);
    const header = new Uint8Array(long ? 12 : 8);
    const view = new DataView(header.buffer);
    view.setUint16(0, el.group, true);
    view.setUint16(2, el.element, true);
    header[4] = el.vr.charCodeAt(0);
    header[5] = el.vr.charCodeAt(1);
    let body: Uint8Array;
    if (el.items) {
      const itemParts: Uint8Array[] = [];
      for (const item of el.items) {
        const content = encodeElements(item);
        const ih = new Uint8Array(8);
        const iv = new DataView(ih.buffer);
        iv.setUint16(0, 0xfffe, true);
        iv.setUint16(2, 0xe000, true);
        iv.setUint32(4, content.length, true);
        itemParts.push(ih, content);
      }
      body = concat(itemParts);
    } else {
      body = el.value ?? new Uint8Array(0);
    }
    if (long) view.setUint32(8, body.length, true);
    else view.setUint16(6, body.length, true);
    parts.push(header, body);
  }
  return concat(parts);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function encodeNode(node: SrNode): El[] {
  const rel = str(0x0040, 0xa010, "CS", node.rel);
  const concept = (c: Code) => seq(0x0040, 0xa043, [codeItem(c)]);
  const children = (c?: SrNode[]) => (c && c.length ? [seq(0x0040, 0xa730, c.map(encodeNode))] : []);
  switch (node.kind) {
    case "container":
      return [
        str(0x0040, 0xa040, "CS", "CONTAINER"),
        concept(node.concept),
        str(0x0040, 0xa050, "CS", "SEPARATE"),
        rel,
        ...children(node.children),
      ];
    case "text":
      return [str(0x0040, 0xa040, "CS", "TEXT"), concept(node.concept), str(0x0040, 0xa160, "UT", node.text), rel, ...children(node.children)];
    case "code":
      return [str(0x0040, 0xa040, "CS", "CODE"), concept(node.concept), seq(0x0040, 0xa168, [codeItem(node.value)]), rel];
    case "uidref":
      return [str(0x0040, 0xa040, "CS", "UIDREF"), concept(node.concept), str(0x0040, 0xa124, "UI", node.uid), rel];
    case "pname":
      return [str(0x0040, 0xa040, "CS", "PNAME"), concept(node.concept), str(0x0040, 0xa123, "PN", node.name), rel];
    case "num": {
      const measured: El[] = [
        str(0x0040, 0xa30a, "DS", node.value),
        seq(0x0040, 0x08ea, [codeItem(node.unit)]),
      ];
      return [str(0x0040, 0xa040, "CS", "NUM"), concept(node.concept), seq(0x0040, 0xa300, [measured]), rel, ...children(node.children)];
    }
    case "image": {
      const ref: El[] = [
        str(0x0008, 0x1150, "UI", node.sopClassUid),
        str(0x0008, 0x1155, "UI", node.sopInstanceUid),
        ...(node.frame && node.frame > 0 ? [str(0x0008, 0x1160, "IS", String(node.frame))] : []),
      ];
      return [str(0x0040, 0xa040, "CS", "IMAGE"), ...(node.concept ? [concept(node.concept)] : []), seq(0x0008, 0x1199, [ref]), rel];
    }
    case "scoord": {
      const floats = new Uint8Array(node.points.length * 2 * 4);
      const view = new DataView(floats.buffer);
      node.points.forEach(([column, row], i) => {
        view.setFloat32(i * 2 * 4, column, true);
        view.setFloat32((i * 2 + 1) * 4, row, true);
      });
      return [
        str(0x0040, 0xa040, "CS", "SCOORD"),
        ...(node.concept ? [concept(node.concept)] : []),
        str(0x0070, 0x0023, "CS", node.graphicType),
        { group: 0x0070, element: 0x0022, vr: "OF", value: floats },
        rel,
        ...children(node.children),
      ];
    }
    case "scoord3d": {
      const floats = new Uint8Array(node.points.length * 3 * 4);
      const view = new DataView(floats.buffer);
      node.points.forEach(([x, y, z], i) => {
        view.setFloat32(i * 3 * 4, x, true);
        view.setFloat32((i * 3 + 1) * 4, y, true);
        view.setFloat32((i * 3 + 2) * 4, z, true);
      });
      return [
        str(0x0040, 0xa040, "CS", "SCOORD3D"),
        ...(node.concept ? [concept(node.concept)] : []),
        str(0x0070, 0x0023, "CS", node.graphicType),
        { group: 0x0070, element: 0x0022, vr: "OF", value: floats },
        ...(node.frameOfReferenceUid ? [str(0x3006, 0x0024, "UI", node.frameOfReferenceUid)] : []),
        rel,
      ];
    }
  }
}

export interface SrFileHeader {
  sopClassUid: string;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  studyInstanceUid: string;
  studyDate: string; // YYYYMMDD
  studyTime: string; // HHMMSS
  accessionNumber: string;
  studyDescription: string;
  seriesDescription: string;
  patientName: string;
  patientId: string;
  patientSex?: string;
  signed: boolean;
  templateId: "1500" | "2000";
  title: Code;
  content: SrNode[];
}

/** Encodes a complete Part 10 file: 128-byte preamble, "DICM", file meta, dataset. */
export function writeSrFile(h: SrFileHeader): Uint8Array {
  const meta: El[] = [
    { group: 0x0002, element: 0x0001, vr: "OB", value: new Uint8Array([0x00, 0x01]) },
    str(0x0002, 0x0002, "UI", h.sopClassUid),
    str(0x0002, 0x0003, "UI", h.sopInstanceUid),
    str(0x0002, 0x0010, "UI", EXPLICIT_VR_LITTLE_ENDIAN),
    str(0x0002, 0x0012, "UI", IMPLEMENTATION_CLASS_UID),
    str(0x0002, 0x0013, "SH", IMPLEMENTATION_VERSION_NAME),
  ];
  const metaBody = encodeElements(meta);
  const groupLength = new Uint8Array(12);
  const gv = new DataView(groupLength.buffer);
  gv.setUint16(0, 0x0002, true);
  gv.setUint16(2, 0x0000, true);
  groupLength[4] = "U".charCodeAt(0);
  groupLength[5] = "L".charCodeAt(0);
  gv.setUint16(6, 4, true);
  gv.setUint32(8, metaBody.length, true);

  const dataSet: El[] = [
    str(0x0008, 0x0005, "CS", "ISO_IR 192"),
    str(0x0008, 0x0016, "UI", h.sopClassUid),
    str(0x0008, 0x0018, "UI", h.sopInstanceUid),
    str(0x0008, 0x0020, "DA", h.studyDate),
    str(0x0008, 0x0023, "DA", h.studyDate),
    str(0x0008, 0x0030, "TM", h.studyTime),
    str(0x0008, 0x0033, "TM", h.studyTime),
    str(0x0008, 0x0050, "SH", h.accessionNumber),
    str(0x0008, 0x0060, "CS", "SR"),
    str(0x0008, 0x0070, "LO", MANUFACTURER),
    str(0x0008, 0x0090, "PN", ""),
    str(0x0008, 0x1030, "LO", h.studyDescription),
    str(0x0008, 0x103e, "LO", h.seriesDescription),
    str(0x0008, 0x1090, "LO", MANUFACTURER_MODEL_NAME),
    str(0x0010, 0x0010, "PN", h.patientName),
    str(0x0010, 0x0020, "LO", h.patientId),
    str(0x0010, 0x0030, "DA", ""),
    str(0x0010, 0x0040, "CS", h.patientSex ?? ""),
    str(0x0018, 0x1020, "LO", SOFTWARE_VERSION),
    str(0x0020, 0x000d, "UI", h.studyInstanceUid),
    str(0x0020, 0x000e, "UI", h.seriesInstanceUid),
    str(0x0020, 0x0010, "SH", ""),
    str(0x0020, 0x0011, "IS", "999"),
    str(0x0020, 0x0013, "IS", "1"),
    str(0x0040, 0xa040, "CS", "CONTAINER"),
    seq(0x0040, 0xa043, [codeItem(h.title)]),
    str(0x0040, 0xa050, "CS", "SEPARATE"),
    str(0x0040, 0xa491, "CS", h.signed ? "COMPLETE" : "PARTIAL"),
    // Signed exports stay COMPLETE but UNVERIFIED: VERIFIED needs a verifying observer and organization, which is not recorded.
    str(0x0040, 0xa493, "CS", "UNVERIFIED"),
    seq(0x0040, 0xa504, [[str(0x0008, 0x0105, "CS", "DCMR"), str(0x0040, 0xdb00, "CS", h.templateId)]]),
    seq(0x0040, 0xa730, h.content.map(encodeNode)),
  ];

  const preamble = new Uint8Array(132);
  preamble.set(encoder.encode("DICM"), 128);
  return concat([preamble, groupLength, metaBody, encodeElements(dataSet)]);
}

// ---- Synthetic UID helpers ------------------------------------------------------------------

export function isValidDicomUid(uid: string | undefined | null): boolean {
  const u = (uid ?? "").trim();
  return u.length > 0 && u.length <= 64 && /^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*))*$/.test(u);
}

/** 1.3.6.1.4.1.68283.1.<arc>.<decimal 128-bit> UID from 16 bytes. N has no leading zero. */
function uidFromBytes(bytes: Uint8Array, arc: "3" | "4"): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return HARTREN_OID_ROOT + ".1." + arc + "." + n.toString(10);
}

/** New random SR SOP Instance or Series Instance UID: 1.3.6.1.4.1.68283.1.3.N. */
export function randomUid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return uidFromBytes(b, "3");
}

/** Deterministic instance UID from a key (SHA-256, first 16 bytes): 1.3.6.1.4.1.68283.1.3.N. Used for stable sample fixtures. */
export async function deterministicUid(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(key)));
  return uidFromBytes(digest.slice(0, 16), "3");
}

async function deterministicUidOnArc(key: string, arc: "3" | "4"): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(key)));
  return uidFromBytes(digest.slice(0, 16), arc);
}

/**
 * Tracking UID for a measurement without a stored UID: deterministic from the report and
 * measurement identity, so every export of the same report carries the same Tracking UID.
 */
export function deterministicTrackingUid(reportId: string, measurementId: string, index: number): Promise<string> {
  const key = measurementId.trim() ? measurementId.trim() : "#" + index;
  return deterministicUidOnArc("hartren-dicom-sr-tracking|" + reportId.trim() + "|" + key, "4");
}
