/**
 * DICOM SR export client.
 *
 * Live calls (base URL already includes /api):
 *   POST /api/StructuredReport/DicomSr?session=<session>
 *        body { structuredReportId, metadata? }            -> application/dicom (.dcm download)
 *        response headers: X-Hartren-DicomSr-SopInstanceUid, X-Hartren-DicomSr-SeriesInstanceUid,
 *                          X-Hartren-Sandbox, Content-Disposition
 *   POST /api/StructuredReport/DicomSr/StowRs?session=<session>
 *        body { structuredReportId, stowRsUrl, authorizationHeader?, metadata? }
 *        -> { stored, statusCode, sopInstanceUid, seriesInstanceUid, sandbox, error }
 *
 * DICOM SR import is done in the browser by the Reporting SDK parser (see dicomSrParser.ts);
 * accepted candidates are saved as Report Data items with
 *   POST  /api/StructuredReport/StructuredReportItem   { itemType, itemText, source: "DicomSr" }
 *   PATCH /api/StructuredReport/StructuredReportItem   { itemID, source: "User" }   (accept)
 */

import { normalizeApiBaseUrl } from "../config.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";
import type { HttpTraceListener } from "../reporting/liveReportingApi.ts";
import { buildTid1500, type ExportMetadata, type SampleReport, type SrTreeNode } from "./dicomSrModel.ts";

export interface DicomSrExportResult {
  mode: "mock" | "live";
  blob: Blob;
  fileName: string;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  sandbox: boolean;
  /** Present for the built-in mock, which knows the SR content tree it wrote. */
  tree?: SrTreeNode;
  measurementCount?: number;
  linkCount?: number;
}

export interface StowRsResult {
  mode: "mock" | "live";
  stored: boolean;
  statusCode: number;
  sopInstanceUid: string;
  seriesInstanceUid: string;
  sandbox: boolean;
  error: string | null;
}

export interface StowRsOptions {
  stowRsUrl: string;
  authorizationHeader?: string;
}

export interface DicomSrExportClient {
  exportDicomSr(report: SampleReport, session: string, metadata?: ExportMetadata): Promise<DicomSrExportResult>;
  stowDicomSr(report: SampleReport, session: string, stow: StowRsOptions, metadata?: ExportMetadata): Promise<StowRsResult>;
}

export class MockDicomSrApi implements DicomSrExportClient {
  async exportDicomSr(report: SampleReport, _session: string, metadata?: ExportMetadata): Promise<DicomSrExportResult> {
    await new Promise((r) => setTimeout(r, 60));
    const built = await buildTid1500(report, { metadata });
    return {
      mode: "mock",
      blob: new Blob([built.bytes as BlobPart], { type: "application/dicom" }),
      fileName: built.fileName,
      sopInstanceUid: built.sopInstanceUid,
      seriesInstanceUid: built.seriesInstanceUid,
      sandbox: built.sandbox,
      tree: built.tree,
      measurementCount: built.measurementCount,
      linkCount: built.linkCount,
    };
  }

  async stowDicomSr(report: SampleReport, session: string, stow: StowRsOptions, metadata?: ExportMetadata): Promise<StowRsResult> {
    if (!/^https?:\/\/\S+/i.test(stow.stowRsUrl.trim())) {
      throw new ReportingApiError(400, "stowRsUrl must be an http(s) DICOMweb STOW-RS URL.");
    }
    const exported = await this.exportDicomSr(report, session, metadata);
    await new Promise((r) => setTimeout(r, 120));
    return {
      mode: "mock",
      stored: true,
      statusCode: 200,
      sopInstanceUid: exported.sopInstanceUid,
      seriesInstanceUid: exported.seriesInstanceUid,
      sandbox: exported.sandbox,
      error: null,
    };
  }
}

function fileNameFrom(disposition: string, sandbox: boolean): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return match?.[1] || (sandbox ? "hartren-sandbox-sr.dcm" : "hartren-sr.dcm");
}

export class LiveDicomSrApi implements DicomSrExportClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;

  constructor(opts: { baseUrl: string; token: string; fetchImpl?: typeof fetch; onTrace?: HttpTraceListener }) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  private requireIds(report: SampleReport, session: string) {
    if (!session.trim()) throw new ReportingApiError(0, "Enter the session id that owns the report (session query parameter).");
    if (!report.reportId.trim()) throw new ReportingApiError(400, "structuredReportId is required.");
  }

  async exportDicomSr(report: SampleReport, session: string, metadata?: ExportMetadata): Promise<DicomSrExportResult> {
    this.requireIds(report, session);
    const path = "/StructuredReport/DicomSr?session=" + encodeURIComponent(session.trim());
    const body = { structuredReportId: report.reportId.trim(), ...(metadata ? { metadata } : {}) };
    const started = performance.now();
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/dicom", Authorization: "Bearer " + this.token },
        body: JSON.stringify(body),
      });
    } catch {
      throw new ReportingApiError(0, "Could not reach /api/StructuredReport/DicomSr (network or CORS error).");
    }
    const ms = Math.round(performance.now() - started);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      this.onTrace?.({ method: "POST", path, url: this.baseUrl + path, status: res.status, ms, request: body, response: text });
      throw new ReportingApiError(res.status, "DICOM SR export returned HTTP " + res.status + (text ? ": " + text.slice(0, 200) : "."));
    }
    const blob = await res.blob();
    const sandbox = (res.headers.get("X-Hartren-Sandbox") || "").toLowerCase() === "true";
    this.onTrace?.({ method: "POST", path, url: this.baseUrl + path, status: res.status, ms, request: body, response: { bytes: blob.size } });
    return {
      mode: "live",
      blob,
      fileName: fileNameFrom(res.headers.get("Content-Disposition") || "", sandbox),
      sopInstanceUid: res.headers.get("X-Hartren-DicomSr-SopInstanceUid") || "",
      seriesInstanceUid: res.headers.get("X-Hartren-DicomSr-SeriesInstanceUid") || "",
      sandbox,
    };
  }

  async stowDicomSr(report: SampleReport, session: string, stow: StowRsOptions, metadata?: ExportMetadata): Promise<StowRsResult> {
    this.requireIds(report, session);
    if (!stow.stowRsUrl.trim()) throw new ReportingApiError(400, "stowRsUrl is required.");
    const path = "/StructuredReport/DicomSr/StowRs?session=" + encodeURIComponent(session.trim());
    const body = {
      structuredReportId: report.reportId.trim(),
      stowRsUrl: stow.stowRsUrl.trim(),
      ...(stow.authorizationHeader?.trim() ? { authorizationHeader: stow.authorizationHeader.trim() } : {}),
      ...(metadata ? { metadata } : {}),
    };
    const started = performance.now();
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + this.token },
        body: JSON.stringify(body),
      });
    } catch {
      throw new ReportingApiError(0, "Could not reach /api/StructuredReport/DicomSr/StowRs (network or CORS error).");
    }
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = { raw: text };
    }
    const ms = Math.round(performance.now() - started);
    this.onTrace?.({ method: "POST", path, url: this.baseUrl + path, status: res.status, ms, request: { ...body, authorizationHeader: body.authorizationHeader ? "***" : undefined }, response: parsed });
    if (!res.ok) {
      const msg = typeof parsed.message === "string" ? parsed.message : text.slice(0, 200);
      throw new ReportingApiError(res.status, "STOW-RS write-back returned HTTP " + res.status + (msg ? ": " + msg : "."));
    }
    return {
      mode: "live",
      stored: parsed.stored === true,
      statusCode: typeof parsed.statusCode === "number" ? parsed.statusCode : res.status,
      sopInstanceUid: typeof parsed.sopInstanceUid === "string" ? parsed.sopInstanceUid : "",
      seriesInstanceUid: typeof parsed.seriesInstanceUid === "string" ? parsed.seriesInstanceUid : "",
      sandbox: parsed.sandbox === true,
      error: typeof parsed.error === "string" ? parsed.error : null,
    };
  }
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
