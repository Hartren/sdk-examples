import { normalizeApiBaseUrl } from "../config.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";
import type { HttpTraceListener } from "../reporting/liveReportingApi.ts";
import { serverReason } from "../shared/serverReason.ts";
import { SAMPLE_FINALIZED_REPORTS, escapeHtml, type ExportReport, type ReportAddendum, type ReportStatus } from "./documentModel.ts";
import { htmlToText, parseReportBody, sectionField, type ParsedSections } from "./reportBody.ts";

export interface DocumentExtractResult {
  readonly mode: "mock" | "live";
  readonly fileName: string;
  readonly extractedText: string;
  /** True when the document is longer than the text that came back. */
  readonly truncated?: boolean;
}

export const SAMPLE_PRIOR_REPORT =
  "PRIOR REPORT (2025-12-10) — CT CHEST WITHOUT CONTRAST\nFINDINGS: 8 mm solid right upper lobe pulmonary nodule (series 2, image 39). No pleural effusion.\nIMPRESSION: Solitary 8 mm RUL pulmonary nodule; recommend follow-up CT.";

export const DOCUMENT_ACCEPT = ".pdf,.html,.htm";

/** Why POST /api/Document/ExtractText cannot read this file, or null. */
export function documentFileProblem(file: Pick<File, "name" | "size" | "type">): string | null {
  const known = /\.(?:pdf|html?)$/i.test(file.name) || /^(?:application\/pdf|text\/html|application\/xhtml\+xml)$/.test(file.type);
  if (!known) return '"' + file.name + '" cannot be read. Upload a PDF or HTML file.';
  return file.size === 0 ? '"' + file.name + '" is empty.' : null;
}

export interface DocumentClient {
  fetchReport(
    reportId: string,
    session?: string
  ): Promise<{ mode: "mock" | "live"; report: ExportReport }>;
  extractText(file: File | { name: string; sampleText?: string }): Promise<DocumentExtractResult>;
}

export class MockDocumentApi implements DocumentClient {
  async fetchReport(reportId: string) {
    const found = SAMPLE_FINALIZED_REPORTS.find((r) => r.reportId === reportId.trim());
    if (!found) {
      const ids = SAMPLE_FINALIZED_REPORTS.map((r) => r.reportId).join(" and ");
      throw new ReportingApiError(404, "Report not found. The built-in Mock has only " + ids + ".");
    }
    return { mode: "mock" as const, report: found };
  }

  async extractText(file: File | { name: string; sampleText?: string }): Promise<DocumentExtractResult> {
    await new Promise((r) => setTimeout(r, 80));
    const sample = "sampleText" in file && file.sampleText ? file.sampleText : SAMPLE_PRIOR_REPORT;
    return {
      mode: "mock",
      fileName: file.name,
      extractedText: sample,
    };
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

const httpError = (what: string, status: number, parsed: unknown): string => {
  const reason = serverReason(parsed);
  return what + " returned HTTP " + status + (reason ? ": " + reason : ".");
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The API's letterStatus: Draft, Preliminary, Signed or Signed (addended). Anything else is not treated as signed. */
function mapStatus(letterStatus: string): ReportStatus {
  switch (letterStatus.trim().toLowerCase()) {
    case "draft":
      return "draft";
    case "preliminary":
      return "preliminary";
    case "signed":
    case "final":
      return "final";
    case "signed (addended)":
      return "appended";
    case "amended":
      return "amended";
    default:
      return "unknown";
  }
}

/** A UTC time that may come without its "Z". */
const utc = (v: unknown): string => (/T[\d:.]+$/.test(str(v)) ? str(v) + "Z" : str(v));

/** Report items that are part of the report. Instructions, prior reports and patient data are not. */
const ITEM_SECTIONS: Readonly<Record<string, string>> = {
  clinicalinfo: "Indication",
  indication: "Indication",
  technique: "Technique",
  comparison: "Comparison",
  finding: "Findings",
  impression: "Impression",
  recommendation: "Recommendation",
  summary: "Summary",
};

/**
 * Maps the documented GET /api/StructuredReport response (RadiologyReportData:
 * reportID, studyID, reportDate, author, letterStatus, templateId, header.*, items[], bodyHtml, signedAtUtc, addenda[])
 * onto the demo's report model. Fields the API does not return stay empty; sample data is never substituted.
 */
export function mapStructuredReportResponse(parsed: unknown, requestedReportId: string): ExportReport {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ReportingApiError(200, "StructuredReport returned an unexpected response (expected a report object).");
  }
  const d = parsed as Record<string, unknown>;
  const header = obj(d.header);
  const items = Array.isArray(d.items) ? d.items.map(obj) : [];
  const recognized =
    typeof d.reportID === "string" ||
    typeof d.studyID === "string" ||
    typeof d.bodyHtml === "string" ||
    Array.isArray(d.items) ||
    (d.header !== undefined && d.header !== null);
  if (!recognized) {
    throw new ReportingApiError(200, "StructuredReport response did not contain a report (no reportID, header, items, or bodyHtml).");
  }

  const status = mapStatus(str(d.letterStatus));
  const signed = status === "final" || status === "amended" || status === "appended";
  const author = str(d.author);

  // The body repeats each addendum after the signed text. They are kept apart here.
  const addenda: ReportAddendum[] = (Array.isArray(d.addenda) ? d.addenda.map(obj) : [])
    .map((a) => ({ text: str(a.text), signedBy: str(a.authorName), signedAt: utc(a.createdAtUtc) }))
    .filter((a) => a.text.trim());
  const addendumHtml = /<section\b[^>]*\bhartren-addendum\b[^>]*>([\s\S]*?)<\/section>/gi;
  const fullBody = str(d.bodyHtml) || str(d.letterHtml);
  if (addenda.length === 0) {
    for (const [, html] of fullBody.matchAll(addendumHtml)) addenda.push({ text: htmlToText(html), signedBy: "", signedAt: "" });
  }
  const body = fullBody.replace(addendumHtml, "");

  // The signature has its own field.
  const content: ParsedSections = htmlToText(body)
    ? parseReportBody(body, (line) => signed && author !== "" && line.startsWith("Electronically signed by " + author))
    : { fields: {}, other: [] };
  // A section that the body leaves empty is filled from the matching section items.
  const empty = new Set(
    Object.values(ITEM_SECTIONS).filter((title) => {
      const field = sectionField(title);
      return field ? !content.fields[field]?.trim() : !content.other.some((s) => sameTitle(s.title, title) && s.text.trim());
    })
  );
  for (const item of items) {
    const title = ITEM_SECTIONS[str(item.itemType).toLowerCase()];
    if (title && empty.has(title)) addText(content, title, str(item.itemText).trim());
  }
  // The API sends a measurement as text, without a separate value and unit.
  const written = [...Object.values(content.fields), ...content.other.map((s) => s.text)].join("\n");
  for (const item of items) {
    const text = str(item.itemText).trim();
    if (str(item.itemType).toLowerCase() === "measurement" && text && !containsValue(written, text)) addText(content, "Measurements", text);
  }

  return {
    reportId: str(d.reportID) || requestedReportId,
    accessionNumber: str(header.accessionNumber),
    studyInstanceUid: str(d.studyID),
    procedureCode: "",
    procedureName: str(d.templateId) ? "Template " + str(d.templateId) : "Structured report",
    modality: "",
    patientId: str(header.patientId),
    patientName: str(header.patientName),
    status,
    // The response has no study date. reportDate is when the report was made.
    studyDate: "",
    signedBy: signed ? author : "",
    // The body of an addended report was updated by the addendum, after the signing.
    signedAt: !signed ? "" : utc(d.signedAtUtc) || (addenda.length > 0 ? "" : str(d.bodyUpdatedAt) || str(d.letterUpdatedAt)),
    indication: content.fields.indication ?? "",
    technique: content.fields.technique ?? "",
    findings: content.fields.findings ?? "",
    impression: content.fields.impression ?? "",
    recommendation: content.fields.recommendation ?? "",
    measurements: [],
    otherSections: content.other,
    addenda,
  };
}

const sameTitle = (a: string, b: string): boolean => a.replace(/[\s:]+$/, "").trim().toLowerCase() === b.toLowerCase();

/** True when `text` appears in `written` as a whole value, not inside a longer number or word ("8 mm" is not in "18 mm"). */
function containsValue(written: string, text: string): boolean {
  const escaped = text.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}.,])" + escaped + "(?![\\p{L}\\p{N}]|[.,]\\p{N})", "u").test(written);
}

function addText(content: ParsedSections, title: string, text: string): void {
  if (!text) return;
  const field = sectionField(title);
  if (field) {
    content.fields[field] = [content.fields[field], text].filter(Boolean).join("\n");
    return;
  }
  const i = content.other.findIndex((s) => s.title === title);
  if (i >= 0) content.other[i] = { title, text: content.other[i].text + "\n" + text };
  else content.other.push({ title, text });
}

export interface LiveDocumentOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: HttpTraceListener;
}

export class LiveDocumentApi implements DocumentClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;

  constructor(opts: LiveDocumentOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    if (!/^https?:\/\/[^\s/]+/i.test(this.baseUrl)) {
      throw new ReportingApiError(0, "The API base URL must start with http:// or https://.");
    }
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  async fetchReport(reportId: string, session = ""): Promise<{ mode: "mock" | "live"; report: ExportReport }> {
    const started = performance.now();
    const structuredReportId = reportId.trim();
    const sessionId = session.trim();
    if (!structuredReportId) throw new ReportingApiError(0, "Enter a report ID.");
    if (!sessionId) {
      throw new ReportingApiError(0, "Enter the session id that owns the report: GET /api/StructuredReport needs session and structuredReportId.");
    }
    const path =
      "/StructuredReport?session=" +
      encodeURIComponent(sessionId) +
      "&structuredReportId=" +
      encodeURIComponent(structuredReportId);
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + this.token,
        },
      });
    } catch {
      this.onTrace?.({ method: "GET", path, url: this.baseUrl + path, status: 0, ms: Math.round(performance.now() - started), response: { error: "network" } });
      throw new ReportingApiError(0, "Could not reach /api/StructuredReport (network or CORS error).");
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    this.onTrace?.({ method: "GET", path, url: this.baseUrl + path, status: res.status, ms: Math.round(performance.now() - started), response: parsed });
    if (!res.ok) throw new ReportingApiError(res.status, httpError("StructuredReport API", res.status, parsed));
    return { mode: "live", report: mapStructuredReportResponse(parsed, structuredReportId) };
  }

  async extractText(file: File | { name: string; sampleText?: string }): Promise<DocumentExtractResult> {
    const started = performance.now();
    const path = "/Document/ExtractText";
    const form = new FormData();
    if (file instanceof File) {
      form.append("file", file);
    } else {
      // The API reads PDF and HTML.
      const html = "<!doctype html><html><body><pre>" + escapeHtml(file.sampleText ?? SAMPLE_PRIOR_REPORT) + "</pre></body></html>";
      form.append("file", new Blob([html], { type: "text/html" }), file.name);
    }
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method: "POST",
        headers: { Authorization: "Bearer " + this.token },
        body: form,
      });
    } catch {
      this.onTrace?.({ method: "POST", path, url: this.baseUrl + path, status: 0, ms: Math.round(performance.now() - started), request: { file: file.name }, response: { error: "network" } });
      throw new ReportingApiError(0, "Could not reach /api/Document/ExtractText.");
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : "";
    } catch {
      // plain text allowed
    }
    this.onTrace?.({ method: "POST", path, url: this.baseUrl + path, status: res.status, ms: Math.round(performance.now() - started), request: { file: file.name }, response: parsed });
    if (!res.ok) throw new ReportingApiError(res.status, httpError("Document extraction", res.status, parsed));
    const d = obj(parsed);
    const extractedText = [parsed, d.text, d.content].find((t): t is string => typeof t === "string");
    if (extractedText === undefined) throw new ReportingApiError(res.status, "Document extraction returned an unexpected response.");
    if (!extractedText.trim()) throw new ReportingApiError(res.status, 'No readable text was found in "' + file.name + '".');
    return { mode: "live", fileName: file.name, extractedText, ...(d.truncated === true ? { truncated: true } : {}) };
  }
}
