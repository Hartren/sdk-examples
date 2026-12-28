/**
 * Reviewer audit export selection for the External Image-AI demo.
 *
 * The audit preview and the Download button always describe the same content:
 * when a live review audit has been fetched, both use that fetched content, its
 * own format and its own report ID; otherwise both use the in-browser audit in
 * the selected tab format.
 */

export type AuditFormat = "json" | "csv";

export interface LiveAudit {
  content: string;
  format: AuditFormat;
  reportId: string;
}

export interface AuditExport {
  source: "live" | "local";
  content: string;
  format: AuditFormat;
  filename: string;
  mime: "application/json" | "text/csv";
  reportId: string;
}

/** Keep a report ID safe to use inside a download filename. */
export function sanitizeReportId(reportId: string): string {
  const cleaned = reportId.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "");
  return cleaned || "report";
}

export function auditMime(format: AuditFormat): "application/json" | "text/csv" {
  return format === "json" ? "application/json" : "text/csv";
}

export function selectAuditExport(input: {
  liveAudit: LiveAudit | null;
  auditFormat: AuditFormat;
  localJson: string;
  localCsv: string;
  localReportId: string;
}): AuditExport {
  const { liveAudit } = input;
  if (liveAudit) {
    return {
      source: "live",
      content: liveAudit.content,
      format: liveAudit.format,
      filename: "review-audit-" + sanitizeReportId(liveAudit.reportId) + "." + liveAudit.format,
      mime: auditMime(liveAudit.format),
      reportId: liveAudit.reportId,
    };
  }
  const format = input.auditFormat;
  return {
    source: "local",
    content: format === "json" ? input.localJson : input.localCsv,
    format,
    filename: "review-audit-" + sanitizeReportId(input.localReportId) + "." + format,
    mime: auditMime(format),
    reportId: input.localReportId,
  };
}

/**
 * What a JSON/CSV tab click should do. While a live audit is shown, the tab only
 * changes once the live audit has been re-fetched in the new format, so the tab,
 * preview and Download button never disagree. If live mode is not usable, the
 * live audit is dropped and the local audit is shown in the new format.
 */
export type AuditTabAction =
  | { kind: "none" }
  | { kind: "local"; format: AuditFormat }
  | { kind: "refetch-live"; format: AuditFormat }
  | { kind: "clear-live"; format: AuditFormat };

export function auditTabAction(input: {
  next: AuditFormat;
  liveAudit: LiveAudit | null;
  auditFormat: AuditFormat;
  liveReady: boolean;
}): AuditTabAction {
  const { next, liveAudit } = input;
  if (liveAudit) {
    if (liveAudit.format === next) return { kind: "none" };
    return input.liveReady ? { kind: "refetch-live", format: next } : { kind: "clear-live", format: next };
  }
  return input.auditFormat === next ? { kind: "none" } : { kind: "local", format: next };
}
