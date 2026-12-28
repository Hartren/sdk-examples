export interface ParsedOrmOrder {
  readonly sendingApp: string;
  readonly sendingFacility: string;
  /** MSH-9 as "ORM^O01"; empty when the message has no type. */
  readonly messageType: string;
  readonly messageControlId: string;
  readonly messageTimestamp: string;
  readonly patientId: string;
  /** PID-3 as received, including the assigning authority, so the result returns the same patient ID. */
  readonly patientIdField: string;
  readonly patientName: string;
  readonly dob: string;
  readonly sex: string;
  readonly orderControl: string;
  readonly placerOrderNumber: string;
  readonly fillerOrderNumber: string;
  readonly accessionNumber: string;
  readonly procedureCode: string;
  readonly procedureName: string;
  readonly modality: string;
  readonly clinicalIndication: string;
  readonly priority: string;
  readonly referringPhysician: string;
}

export interface ReportDraftForOru {
  readonly reportId: string;
  readonly status: "P" | "F";
  readonly signerName: string;
  readonly indication: string;
  readonly technique: string;
  readonly findings: string;
  readonly impression: string;
  readonly recommendation: string;
}

export type AckCode = "AA" | "AE" | "AR";

export interface ParsedAck {
  readonly ackCode: AckCode;
  readonly ackControlId: string;
  readonly acknowledgedControlId: string;
  readonly textMessage: string;
  readonly errorDetail: string | null;
  readonly raw: string;
}

export interface SampleOrmPreset {
  readonly id: string;
  readonly label: string;
  readonly rawOrm: string;
  readonly defaultDraft: Omit<ReportDraftForOru, "reportId" | "status" | "signerName">;
}

export const SAMPLE_ORM_PRESETS: readonly SampleOrmPreset[] = [
  {
    id: "chest-ct",
    label: "CT Chest w/ Contrast (ORM^O01)",
    rawOrm: [
      "MSH|^~\\&|EPIC_RIS|METRO_HOSP|HARTREN|RAD_DEPT|20261218101500||ORM^O01|MSG-20261218-001|P|2.5.1",
      "PID|1||MRN-884120^^^METRO^MR||DEMO^ALEX||19680412|M",
      "PV1|1|O|ED-04^BED2^^^METRO||||12345^PATEL^PRIYA^^^DR",
      "ORC|NW|ORD-99102|FIL-77102|||||20261218101200|||12345^PATEL^PRIYA^^^DR",
      "OBR|1|ORD-99102|ACC-2026-4410|71260^CT CHEST WITH CONTRAST^CPT|||20261218101500|||||||||||||||||CT|O||^ROUTINE||||Persistent cough and incidental pulmonary nodule follow-up",
    ].join("\n"),
    defaultDraft: {
      indication: "Persistent cough and incidental pulmonary nodule follow-up.",
      technique: "Helical CT of the chest with intravenous contrast and multiplanar reformats.",
      findings: "Right upper lobe solid pulmonary nodule measures 8 mm (series 3, image 42), stable. Central airways are patent. No pleural effusion or pneumothorax. Mediastinal lymph nodes are normal in size.",
      impression: "1. Stable 8 mm right upper lobe solid pulmonary nodule.\n2. No acute cardiopulmonary abnormality.",
      recommendation: "Follow-up low-dose chest CT in 6-12 months per Fleischner Society guidelines.",
    },
  },
  {
    id: "brain-mri",
    label: "MRI Brain w/o Contrast (ORM^O01)",
    rawOrm: [
      "MSH|^~\\&|CERNER_RIS|VALLEY_MED|HARTREN|NEURO_RAD|20261218113000||ORM^O01|MSG-20261218-002|P|2.5.1",
      "PID|1||MRN-552901^^^VALLEY^MR||DEMO^JORDAN||19820905|F",
      "PV1|1|O|NEURO-CLN||||67890^CHEN^DAVID^^^DR",
      "ORC|NW|ORD-99215|FIL-77215|||||20261218112500|||67890^CHEN^DAVID^^^DR",
      "OBR|1|ORD-99215|ACC-2026-4422|70551^MRI BRAIN WITHOUT CONTRAST^CPT|||20261218113000|||||||||||||||||MR|O||^STAT||||New-onset severe occipital headache",
    ].join("\n"),
    defaultDraft: {
      indication: "New-onset severe occipital headache.",
      technique: "Multiplanar multisequence MRI of the brain without intravenous contrast.",
      findings: "No acute territorial infarct, intracranial hemorrhage, or mass effect. Ventricles and sulci are normal for age. Major intracranial flow voids are preserved.",
      impression: "No acute intracranial abnormality.",
      recommendation: "Clinical correlation; consider MRA head if vascular etiology remains suspected.",
    },
  },
  {
    id: "lumbar-mri",
    label: "MRI Lumbar Spine (ORM^O01)",
    rawOrm: [
      "MSH|^~\\&|MEDITECH|COASTAL_IMG|HARTREN|MSK_RAD|20261218140500||ORM^O01|MSG-20261218-003|P|2.5.1",
      "PID|1||MRN-310447^^^COASTAL^MR||DEMO^MORGAN||19630319|F",
      "PV1|1|O|ORTHO-02||||45210^NGUYEN^LINH^^^DR",
      "ORC|NW|ORD-99340|FIL-77340|||||20261218140000|||45210^NGUYEN^LINH^^^DR",
      "OBR|1|ORD-99340|ACC-2026-4439|72148^MRI LUMBAR SPINE WITHOUT CONTRAST^CPT|||20261218140500|||||||||||||||||MR|O||^ROUTINE||||Low back pain with left L5 radiculopathy",
    ].join("\n"),
    defaultDraft: {
      indication: "Low back pain with left L5 radiculopathy.",
      technique: "Sagittal and axial T1, T2, and STIR sequences of the lumbar spine without contrast.",
      findings: "At L4-L5, a left paracentral disc protrusion narrows the left lateral recess with mild mass effect on the traversing left L5 nerve root. Conus medullaris terminates normally at L1.",
      impression: "Left paracentral L4-L5 disc protrusion contacting the traversing left L5 nerve root.",
      recommendation: "Correlate clinically with left L5 radicular symptoms.",
    },
  },
];

function segField(fields: readonly string[], idx: number): string {
  return (fields[idx] ?? "").trim();
}

function comp(value: string, idx: number): string {
  return (value.split("^")[idx] ?? "").trim();
}

function formatHl7Name(raw: string): string {
  const parts = raw.split("^").filter(Boolean);
  if (parts.length >= 2) return hl7Unescape(parts[0] + ", " + parts[1]);
  return hl7Unescape(raw) || "Unknown";
}

const HL7_ESCAPES: Record<string, string> = { "\\": "E", "|": "F", "^": "S", "&": "T", "~": "R" };

/** Escapes the HL7 separators in plain text. One pass, so the added backslashes are not escaped again. */
function hl7Escape(text: string): string {
  return text.replace(/\r\n|\r|\n|[\\|^&~]/g, (c) => "\\" + (HL7_ESCAPES[c] ?? ".br") + "\\");
}

/** Reverses hl7Escape for text received in an order. */
function hl7Unescape(text: string): string {
  return text.replace(/\\(E|F|S|T|R|\.br)\\/g, (_, code: string) =>
    code === ".br" ? "\n" : (Object.keys(HL7_ESCAPES).find((c) => HL7_ESCAPES[c] === code) ?? "")
  );
}

/** Escapes a field that has components, keeping the ^ between them. */
function hl7EscapeComponents(field: string): string {
  return field.split("^").map(hl7Escape).join("^");
}

function hl7Timestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

const UNKNOWN_PATIENT_ID = "MRN-UNKNOWN";
const UNKNOWN_ACCESSION = "ACC-UNKNOWN";

/** Message control ID (MSH-10): date, time and a random part. HL7 2.5.1 allows 20 characters. */
function newControlId(timestamp: string): string {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const random = Array.from(crypto.getRandomValues(new Uint32Array(6)), (n) => chars[n % chars.length]).join("");
  return timestamp + random;
}

/** Joins segments for sending. HL7 ends every segment with a carriage return. */
function joinSegments(segments: readonly string[]): string {
  return segments.map((s) => s + "\r").join("");
}

export function parseOrmMessage(raw: string): ParsedOrmOrder {
  const lines = raw
    .split(/\r\n?|\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const bySeg = new Map<string, string[]>();
  for (const line of lines) {
    const parts = line.split("|");
    const name = parts[0]?.toUpperCase();
    if (name && !bySeg.has(name)) bySeg.set(name, parts);
  }

  const msh = bySeg.get("MSH") ?? [];
  const pid = bySeg.get("PID") ?? [];
  const pv1 = bySeg.get("PV1") ?? [];
  const orc = bySeg.get("ORC") ?? [];
  const obr = bySeg.get("OBR") ?? [];

  const obr4 = segField(obr, 4);
  const priorityField = segField(obr, 27);
  const refDocRaw = segField(orc, 12) || segField(pv1, 7);

  return {
    sendingApp: segField(msh, 2) || "RIS",
    sendingFacility: segField(msh, 3) || "HOSPITAL",
    messageType: segField(msh, 8).split("^").slice(0, 2).join("^"),
    messageControlId: segField(msh, 9) || "MSG-UNKNOWN",
    messageTimestamp: segField(msh, 6) || hl7Timestamp(),
    patientId: comp(segField(pid, 3), 0) || UNKNOWN_PATIENT_ID,
    patientIdField: segField(pid, 3) || UNKNOWN_PATIENT_ID,
    patientName: formatHl7Name(segField(pid, 5)),
    dob: segField(pid, 7) || "Unknown",
    sex: segField(pid, 8) || "U",
    orderControl: segField(orc, 1) || "NW",
    placerOrderNumber: segField(orc, 2) || segField(obr, 2) || "ORD-UNKNOWN",
    fillerOrderNumber: segField(orc, 3) || segField(obr, 3) || "FIL-UNKNOWN",
    accessionNumber: segField(obr, 3) || segField(orc, 3) || UNKNOWN_ACCESSION,
    procedureCode: comp(obr4, 0) || "00000",
    procedureName: hl7Unescape(comp(obr4, 1) || obr4) || "Radiology Exam",
    modality: segField(obr, 24) || "OT",
    clinicalIndication: hl7Unescape(segField(obr, 31)) || "Not specified",
    priority: comp(priorityField, 1) || priorityField || "ROUTINE",
    referringPhysician: formatHl7Name(refDocRaw.split("^").slice(1, 3).join("^") || refDocRaw),
  };
}

/** Why a report cannot be signed for this message, or null when it is a usable order. */
export function orderProblem(order: ParsedOrmOrder): string | null {
  if (order.messageType !== "ORM^O01") {
    return "This is not an ORM^O01 order (" + (order.messageType ? "message type " + order.messageType : "no message type found") + ").";
  }
  if (order.patientId === UNKNOWN_PATIENT_ID) return "The order has no patient ID (PID-3).";
  if (order.accessionNumber === UNKNOWN_ACCESSION) return "The order has no accession number (OBR-3).";
  return null;
}

/** Identifies the patient and study an order is for. Report text written for one key must not be used for another. */
export function orderKey(order: ParsedOrmOrder): string {
  return JSON.stringify([order.patientIdField, order.patientName, order.accessionNumber]);
}

export function generateOruMessage(
  order: ParsedOrmOrder,
  report: ReportDraftForOru,
  now: Date = new Date()
): { controlId: string; raw: string } {
  const ts = hl7Timestamp(now);
  const controlId = newControlId(ts);
  const sections: Array<[string, string, string]> = [
    ["IND", "CLINICAL INDICATION", report.indication],
    ["TECH", "TECHNIQUE", report.technique],
    ["FIND", "FINDINGS", report.findings],
    ["IMP", "IMPRESSION", report.impression],
    ["REC", "RECOMMENDATION", report.recommendation],
  ];

  const segments = [
    `MSH|^~\\&|HARTREN_RPT|RAD_DEPT|${order.sendingApp}|${order.sendingFacility}|${ts}||ORU^R01|${controlId}|P|2.5.1`,
    `PID|1||${order.patientIdField}||${hl7Escape(order.patientName).replace(/,\s*/, "^")}||${order.dob}|${order.sex}`,
    `OBR|1|${order.placerOrderNumber}|${order.accessionNumber}|${order.procedureCode}^${hl7Escape(order.procedureName)}^CPT|||${ts}|||||||||||||||||${order.modality}|${report.status}|||||||${hl7EscapeComponents(report.signerName)}`,
    ...sections.map(([code, label, text], idx) =>
      `OBX|${idx + 1}|TX|${code}^${label}^LN||${hl7Escape(text.trim() || "None")}||||||${report.status}`
    ),
  ];

  return { controlId, raw: joinSegments(segments) };
}

/** Builds the reply of the RIS that sent the order. */
export function generateAckMessage(
  order: Pick<ParsedOrmOrder, "sendingApp" | "sendingFacility">,
  oruControlId: string,
  code: AckCode,
  detail?: string,
  now: Date = new Date()
): ParsedAck {
  const ts = hl7Timestamp(now);
  const ackControlId = newControlId(ts);
  const textMessage =
    code === "AA"
      ? "Application Accept — ORU^R01 filed to EHR"
      : code === "AE"
        ? detail?.trim() || "Application Error — accession not matched in RIS"
        : detail?.trim() || "Application Reject — unsupported HL7 version";

  const lines = [
    `MSH|^~\\&|${order.sendingApp}|${order.sendingFacility}|HARTREN_RPT|RAD_DEPT|${ts}||ACK^R01|${ackControlId}|P|2.5.1`,
    `MSA|${code}|${oruControlId}|${hl7Escape(textMessage)}`,
  ];
  if (code !== "AA") {
    lines.push(`ERR|||207^Application internal error^HL70357|E||||${hl7Escape(textMessage)}`);
  }

  return {
    ackCode: code,
    ackControlId,
    acknowledgedControlId: oruControlId,
    textMessage,
    errorDetail: code === "AA" ? null : textMessage,
    raw: joinSegments(lines),
  };
}
