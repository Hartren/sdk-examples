export interface ReportMeasurement {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  readonly seriesImage: string;
}

export type ReportStatus = "draft" | "preliminary" | "final" | "amended" | "appended" | "unknown";

/** A section without a field of its own, for example "Comparison". */
export interface ReportSection {
  readonly title: string;
  readonly text: string;
}

export interface ReportAddendum {
  readonly text: string;
  readonly signedBy: string;
  readonly signedAt: string;
}

/** A report to export. Text that is not known is "". */
export interface ExportReport {
  readonly reportId: string;
  readonly accessionNumber: string;
  readonly studyInstanceUid: string;
  readonly procedureCode: string;
  readonly procedureName: string;
  readonly modality: string;
  readonly patientId: string;
  readonly patientName: string;
  readonly status: ReportStatus;
  /** When the study took place. Not the signing time. */
  readonly studyDate: string;
  /** Empty for a report that is not signed. */
  readonly signedBy: string;
  readonly signedAt: string;
  readonly indication: string;
  readonly technique: string;
  readonly findings: string;
  readonly impression: string;
  readonly recommendation: string;
  readonly measurements: readonly ReportMeasurement[];
  readonly otherSections?: readonly ReportSection[];
  readonly addenda?: readonly ReportAddendum[];
}

export const SAMPLE_FINALIZED_REPORTS: readonly ExportReport[] = [
  {
    reportId: "rpt-chest-ct-4410",
    accessionNumber: "ACC-2026-4410",
    studyInstanceUid: "1.2.826.0.1.3680043.10.511.3.4410",
    procedureCode: "71260",
    procedureName: "CT Chest with IV Contrast",
    modality: "CT",
    patientId: "PAT-DEMO-0192",
    patientName: "Demo, Alex",
    status: "final",
    studyDate: "2026-12-18",
    signedBy: "Dr. Samira Vance, MD",
    signedAt: "2026-12-18T15:42:00Z",
    indication: "Persistent cough and follow-up of incidental right upper lobe pulmonary nodule.",
    technique: "Helical CT of the thorax after administration of 80 mL IV iodinated contrast with coronal and sagittal reformats.",
    findings:
      "Lungs: Solitary 8 mm solid non-calcified pulmonary nodule in the right upper lobe (series 3, image 42), unchanged. No focal consolidation, pleural effusion, or pneumothorax.\nMediastinum: Normal cardiac silhouette. Ascending thoracic aorta measures 31 mm. No mediastinal lymphadenopathy.",
    impression:
      "1. Stable 8 mm right upper lobe solid pulmonary nodule.\n2. No acute cardiopulmonary abnormality.",
    recommendation: "Follow-up low-dose chest CT in 6-12 months per Fleischner Society guidelines.",
    measurements: [
      { id: "obs-1", label: "Right upper lobe pulmonary nodule diameter", value: 8.0, unit: "mm", seriesImage: "Series 3, Image 42" },
      { id: "obs-2", label: "Ascending thoracic aorta diameter", value: 31.0, unit: "mm", seriesImage: "Series 3, Image 68" },
    ],
  },
  {
    reportId: "rpt-brain-mri-4422",
    accessionNumber: "ACC-2026-4422",
    studyInstanceUid: "1.2.826.0.1.3680043.10.511.3.4422",
    procedureCode: "70551",
    procedureName: "MRI Brain without Contrast",
    modality: "MR",
    patientId: "PAT-DEMO-0318",
    patientName: "Demo, Jordan",
    status: "final",
    studyDate: "2026-12-18",
    signedBy: "Dr. Elena Brooks, MD",
    signedAt: "2026-12-18T16:10:00Z",
    indication: "New-onset occipital headache.",
    technique: "Sagittal T1, axial T2, FLAIR, DWI/ADC, and SWI sequences of the brain at 3T without contrast.",
    findings:
      "Parenchyma: No restricted diffusion, acute hemorrhage, or mass lesion. Ventricles and cortical sulci are age-appropriate. Normal flow voids at the skull base.",
    impression: "No acute intracranial abnormality.",
    recommendation: "Clinical correlation.",
    measurements: [
      { id: "obs-3", label: "Third ventricle transverse diameter", value: 4.2, unit: "mm", seriesImage: "Series 4, Image 19" },
    ],
  },
];

/** A short code for a text, so that two texts can be told apart. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h.toString(36).padStart(7, "0");
}

/** A safe file name. Letters that are left out, or a cut name, add a short code so that names stay different. */
export function slugifyFilename(base: string, ext: string): string {
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const lossy = slug.length > 64 || /[^\p{ASCII}]/u.test(base.replace(/[^\p{L}\p{N}]/gu, ""));
  const cleanBase = (slug.slice(0, lossy ? 56 : 64).replace(/-+$/, "") || "hartren-report") + (lossy ? "-" + shortHash(base) : "");
  const cleanExt = ext.replace(/^\.+/, "").replace(/[^a-z0-9.]/gi, "") || "txt";
  return cleanBase + "." + cleanExt;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const isSigned = (report: ExportReport): boolean => ["final", "amended", "appended"].includes(report.status);

const STATUS_LABELS: Readonly<Record<ReportStatus, string>> = {
  draft: "DRAFT",
  preliminary: "PRELIMINARY",
  final: "FINAL",
  amended: "AMENDED",
  appended: "FINAL WITH ADDENDUM",
  unknown: "UNKNOWN",
};
export const statusLabel = (report: ExportReport): string => STATUS_LABELS[report.status];

/** "2026-12-18 15:42 UTC". A time without a time zone, or something else, stays as it is. */
export function formatTime(value: string): string {
  if (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value) || Number.isNaN(Date.parse(value))) return value;
  return new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

const signature = (by: string, at: string): string =>
  "Electronically signed by " + (by || "(name not provided)") + (at ? " on " + formatTime(at) : "");

/** The line under the report: who signed it, or that nobody did. */
export function signatureLine(report: ExportReport): string {
  if (isSigned(report)) return signature(report.signedBy, report.signedAt);
  if (report.status === "unknown") return "The status of this report is not known. Do not treat it as signed.";
  return "Not signed. This report is " + (report.status === "draft" ? "a draft." : "preliminary.");
}

/** The details above the report. */
export function reportDetails(report: ExportReport): { readonly label: string; readonly value: string }[] {
  const patient = [report.patientName, report.patientId && "(" + report.patientId + ")"].filter(Boolean).join(" ");
  return [
    { label: "Patient", value: patient || "not provided" },
    { label: "Accession", value: report.accessionNumber || "not provided" },
    { label: "Study date", value: report.studyDate || "not provided" },
    ...(report.modality ? [{ label: "Modality", value: report.modality }] : []),
    { label: "Status", value: statusLabel(report) },
  ];
}

/** Every part of the report that has text, in reading order. All export formats use this list. */
export function reportSections(report: ExportReport): ReportSection[] {
  const other = report.otherSections ?? [];
  const isComparison = (s: ReportSection) => /^comparison/i.test(s.title);
  return [
    { title: "Clinical Indication", text: report.indication },
    { title: "Technique", text: report.technique },
    ...other.filter(isComparison),
    { title: "Findings", text: report.findings },
    { title: "Impression", text: report.impression },
    { title: "Recommendation", text: report.recommendation },
    ...other.filter((s) => !isComparison(s)),
    ...(report.addenda ?? []).map((a) => ({
      title: "Addendum",
      text: a.text + (a.signedBy || a.signedAt ? "\n" + signature(a.signedBy, a.signedAt) : ""),
    })),
  ].filter((s) => s.text.trim());
}

export function toStructuredJson(report: ExportReport): Record<string, unknown> {
  return {
    schema: "hartren.structured-report.v1",
    reportId: report.reportId,
    status: report.status,
    study: {
      accessionNumber: report.accessionNumber,
      studyInstanceUid: report.studyInstanceUid,
      studyDate: report.studyDate,
      modality: report.modality,
      procedureCode: report.procedureCode,
      procedureName: report.procedureName,
    },
    patient: {
      id: report.patientId,
      name: report.patientName,
    },
    sections: {
      indication: report.indication,
      technique: report.technique,
      findings: report.findings,
      impression: report.impression,
      recommendation: report.recommendation,
    },
    ...(report.otherSections?.length ? { otherSections: report.otherSections } : {}),
    measurements: report.measurements,
    signature: isSigned(report) ? { signedBy: report.signedBy, signedAt: report.signedAt } : null,
    ...(report.addenda?.length ? { addenda: report.addenda } : {}),
  };
}

/** The whole report as plain text. */
export function toPlainText(report: ExportReport): string {
  const parts = [
    report.procedureName,
    reportDetails(report)
      .map((d) => d.label + ": " + d.value)
      .join("\n"),
    ...reportSections(report).map((s) => s.title.toUpperCase() + ":\n" + s.text),
  ];
  if (report.measurements.length > 0) {
    parts.push("MEASUREMENTS:\n" + report.measurements.map((m) => `${m.label}: ${m.value} ${m.unit} (${m.seriesImage})`).join("\n"));
  }
  return [...parts, signatureLine(report)].join("\n\n");
}

/** FHIR does not allow empty texts, lists or objects. */
function withoutEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const list = value.map(withoutEmpty).filter((v) => v !== undefined);
    return list.length > 0 ? list : undefined;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([k, v]) => [k, withoutEmpty(v)] as const)
      .filter(([, v]) => v !== undefined);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }
  return value === null || (typeof value === "string" && !value.trim()) ? undefined : value;
}

/** FHIR R4 DiagnosticReport.status */
const FHIR_STATUS: Readonly<Record<ReportStatus, string>> = {
  draft: "partial",
  preliminary: "preliminary",
  final: "final",
  amended: "amended",
  appended: "appended",
  unknown: "unknown",
};

const FHIR_ID = /^[A-Za-z0-9\-.]{1,64}$/;
const FHIR_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const FHIR_DATE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
const OID = /^[0-2](?:\.(?:0|[1-9]\d*))+$/;

function toBase64(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function toFhirDiagnosticReport(report: ExportReport): Record<string, unknown> {
  const subject = {
    reference: FHIR_ID.test(report.patientId) ? "Patient/" + report.patientId : "",
    identifier: { value: report.patientId },
    display: report.patientName,
  };
  const effectiveDateTime = FHIR_DATE.test(report.studyDate) || FHIR_INSTANT.test(report.studyDate) ? report.studyDate : "";
  const observations = report.measurements.map((m) => ({
    resourceType: "Observation",
    id: m.id,
    status: report.status === "unknown" ? "unknown" : isSigned(report) ? "final" : "preliminary",
    category: [
      {
        coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "imaging", display: "Imaging" }],
      },
    ],
    code: { text: m.label },
    subject,
    effectiveDateTime,
    valueQuantity: {
      value: m.value,
      unit: m.unit,
      system: "http://unitsofmeasure.org",
      code: m.unit,
    },
    note: [{ text: m.seriesImage }],
  }));
  const uid = report.studyInstanceUid;

  return withoutEmpty({
    resourceType: "DiagnosticReport",
    id: FHIR_ID.test(report.reportId) ? report.reportId : "",
    contained: observations,
    identifier: [
      report.accessionNumber && { system: "urn:demo:accession", value: report.accessionNumber },
      uid && (OID.test(uid) ? { system: "urn:dicom:uid", value: "urn:oid:" + uid } : { value: uid }),
    ],
    status: FHIR_STATUS[report.status],
    category: [
      {
        coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0074", code: "RAD", display: "Radiology" }],
      },
    ],
    code: {
      coding: report.procedureCode
        ? [{ system: "http://www.ama-assn.org/go/cpt", code: report.procedureCode, display: report.procedureName }]
        : [],
      text: report.procedureName || "Radiology report",
    },
    subject: report.patientId || report.patientName ? subject : null,
    effectiveDateTime,
    issued: isSigned(report) && FHIR_INSTANT.test(report.signedAt) ? report.signedAt : "",
    performer: isSigned(report) ? [{ display: report.signedBy }] : [],
    result: observations.map((o) => ({ reference: "#" + o.id, display: o.code.text })),
    conclusion: report.impression,
    // FHIR has no field for the other sections, so the whole report is attached as text.
    presentedForm: [
      {
        contentType: "text/plain; charset=utf-8",
        data: toBase64(toPlainText(report)),
        title: report.procedureName,
      },
    ],
  }) as Record<string, unknown>;
}

export function toPrintableHtml(report: ExportReport): string {
  const rows = report.measurements
    .map(
      (m) =>
        `<tr><td>${escapeHtml(m.label)}</td><td>${escapeHtml(String(m.value))} ${escapeHtml(m.unit)}</td><td>${escapeHtml(m.seriesImage)}</td></tr>`
    )
    .join("");
  const details = reportDetails(report).map((d) => `${d.label}: <strong>${escapeHtml(d.value)}</strong>`);
  const sections = reportSections(report).map((s) => `<h2>${escapeHtml(s.title)}</h2><p>${escapeHtml(s.text)}</p>`);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.procedureName)} — ${escapeHtml(report.accessionNumber || report.reportId)}</title>
  <style>
    @page { margin: 18mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .meta { font-size: 13px; color: #475569; border-bottom: 1px solid #cbd5e1; padding-bottom: 12px; margin-bottom: 16px; }
    .unsigned { border: 2px solid #b91c1c; color: #b91c1c; font-weight: 700; padding: 8px 12px; margin-bottom: 16px; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #334155; margin: 16px 0 4px; break-after: avoid; }
    p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    tr, .sig { break-inside: avoid; }
    .sig { margin-top: 24px; padding-top: 12px; border-top: 1px solid #cbd5e1; font-size: 13px; }
    @media print { body { margin: 0; } }
  </style>
</head>
<body>
  ${isSigned(report) ? "" : `<div class="unsigned">${escapeHtml(signatureLine(report))}</div>`}
  <h1>${escapeHtml(report.procedureName)}</h1>
  <div class="meta">${details.join(" · ")}</div>
  ${sections.join("\n  ")}
  ${rows ? `<h2>Structured Measurements</h2><table><thead><tr><th>Measurement</th><th>Value</th><th>Location</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
  <div class="sig">${escapeHtml(signatureLine(report))}</div>
</body>
</html>`;
}
