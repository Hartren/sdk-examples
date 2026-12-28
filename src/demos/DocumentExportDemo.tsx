import { useEffect, useMemo, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { useApiMode } from "../shared/apiMode.tsx";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import { DOCUMENT_ACCEPT } from "../document/documentApi.ts";
import {
  SAMPLE_FINALIZED_REPORTS,
  isSigned,
  reportDetails,
  reportSections,
  signatureLine,
  slugifyFilename,
  statusLabel,
  toFhirDiagnosticReport,
  toPrintableHtml,
  toStructuredJson,
  type ExportReport,
} from "../document/documentModel.ts";
import { DocumentSessionStore } from "../document/documentSession.ts";

/** Outside the component, so the open report is still there after visiting another demo. */
const store = new DocumentSessionStore();

const FORMATS = [
  { id: "json", label: "Structured JSON", mime: "application/json", ext: "json" },
  { id: "fhir", label: "FHIR R4 DiagnosticReport", mime: "application/fhir+json", ext: "fhir.json" },
  { id: "printable", label: "Printable Document", mime: "text/html", ext: "html" },
] as const;
type FormatId = (typeof FORMATS)[number]["id"];

function exportText(report: ExportReport, format: FormatId): string {
  if (format === "printable") return toPrintableHtml(report);
  return JSON.stringify(format === "json" ? toStructuredJson(report) : toFhirDiagnosticReport(report), null, 2);
}

/** Prints only the document, from a hidden frame. */
function printHtml(html: string): void {
  const frame = document.createElement("iframe");
  frame.title = "Printable document";
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = html;
  frame.onload = () => {
    const win = frame.contentWindow!;
    win.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 0));
    win.focus();
    win.print();
  };
  document.body.append(frame);
}

function PrintablePreview({ report }: { report: ExportReport }) {
  return (
    <article className="printable-sheet">
      {!isSigned(report) && <p className="printable-unsigned">{signatureLine(report)}</p>}
      <header className="printable-header">
        <h4>{report.procedureName}</h4>
        <div className="printable-meta">
          {reportDetails(report).map((d) => (
            <span key={d.label}>
              {d.label}: <strong>{d.value}</strong>
            </span>
          ))}
        </div>
      </header>
      {reportSections(report).map((s, i) => (
        <section key={i}>
          <h5>{s.title}</h5>
          <p>{s.text}</p>
        </section>
      ))}
      {report.measurements.length > 0 && (
        <section>
          <h5>Structured Measurements</h5>
          <table className="printable-table">
            <thead>
              <tr>
                <th>Measurement</th>
                <th>Value</th>
                <th>Location</th>
              </tr>
            </thead>
            <tbody>
              {report.measurements.map((m) => (
                <tr key={m.id}>
                  <td>{m.label}</td>
                  <td>{m.value} {m.unit}</td>
                  <td>{m.seriesImage}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <footer className="printable-sig">{signatureLine(report)}</footer>
    </article>
  );
}

export function DocumentExportDemo() {
  const { mode, baseUrl, token } = useApiMode();
  const { report, source, reportId, session, extracted, busy, notice } = useSyncExternalStore(store.subscribe, store.get);
  const [format, setFormat] = useState<FormatId>("fhir");
  const text = useMemo(() => (report ? exportText(report, format) : ""), [report, format]);
  const { label, mime, ext } = FORMATS.find((f) => f.id === format)!;

  useEffect(() => store.connect({ mode, baseUrl, token }), [mode, baseUrl, token]);

  function handleDownload() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([text], { type: mime + ";charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = slugifyFilename([report.reportId, report.accessionNumber, isSigned(report) ? "" : "not-signed"].filter(Boolean).join("-"), ext);
    a.click();
    URL.revokeObjectURL(url);
    store.log.push("dom", "export:download", { format, filename: a.download });
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      store.notify("ok", "Copied " + label + " to the clipboard.");
    } catch {
      store.notify("error", "The browser did not allow copying. Use Download instead.");
    }
  }

  function handlePrint() {
    if (!report) return;
    printHtml(toPrintableHtml(report));
    store.log.push("dom", "export:print", { reportId: report.reportId });
  }

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = FORMATS[(FORMATS.findIndex((f) => f.id === format) + step + FORMATS.length) % FORMATS.length].id;
    setFormat(next);
    e.currentTarget.querySelector<HTMLElement>("#doc-tab-" + next)?.focus();
  }

  return (
    <div className="demo-page">
      <DemoHeader
        title="Document & Export"
        subtitle="Preview and export a structured report as Structured JSON, FHIR R4 DiagnosticReport (with Observation measurements), or a Printable Clinical Document — plus extract text from prior clinical documents."
      >
        {report && (
          <span className={"pill " + (isSigned(report) ? "ok" : "bad")}>
            {[statusLabel(report), report.accessionNumber].filter(Boolean).join(" · ")}
          </span>
        )}
      </DemoHeader>

      <div className="comp-notice" role={notice?.kind === "error" ? "alert" : "status"} data-testid="document-notice">
        {notice && <div className={"alert " + notice.kind}>{notice.text}</div>}
      </div>

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>1. Report Source</h3>
          <div className="comp-form-row">
            <label>
              Sample Report
              <select value={report && source === "sample" ? report.reportId : ""} onChange={(e) => store.chooseSample(e.target.value)}>
                {(!report || source === "live") && (
                  <option value="" disabled>
                    {report ? "Live report " + report.reportId : "Choose a sample report"}
                  </option>
                )}
                {SAMPLE_FINALIZED_REPORTS.map((r) => (
                  <option key={r.reportId} value={r.reportId}>
                    {r.accessionNumber} — {r.procedureName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Report ID (structuredReportId)
              <input value={reportId} onChange={(e) => store.setReportId(e.target.value)} />
            </label>
            {mode === "live" && (
              <label>
                Session ID (session, required for Live fetch)
                <input value={session} placeholder="sess-example-001" onChange={(e) => store.setSession(e.target.value)} />
              </label>
            )}
          </div>
          <div className="comp-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => void store.fetchReport()}>
              Fetch StructuredReport
            </button>
          </div>

          <hr className="comp-sep" />

          <h3>2. Document Text Extraction</h3>
          <p className="muted">
            Extract plain text from prior reports or clinical notes via <code>POST /api/Document/ExtractText</code>.
          </p>
          <div className="comp-actions">
            <button type="button" className="btn primary" disabled={busy} onClick={() => void store.extract()}>
              Extract Sample Prior Report
            </button>
          </div>
          <label className="comp-file-label">
            <span>Upload Document (PDF or HTML)</span>
            <input
              type="file"
              accept={DOCUMENT_ACCEPT}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Cleared, so the same file can be chosen again.
                e.target.value = "";
                if (file) void store.extract(file);
              }}
            />
          </label>
          {extracted && (
            <>
              {extracted.note && <p className="tb-warning">{extracted.note}</p>}
              <pre className="code comp-pre">{extracted.text}</pre>
            </>
          )}
        </section>

        <section className="comp-card">
          <div className="comp-subhead">
            <div className="comp-tabs" role="tablist" aria-label="Export format" onKeyDown={onTabKey}>
              {FORMATS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  id={"doc-tab-" + f.id}
                  aria-selected={format === f.id}
                  aria-controls="doc-panel"
                  tabIndex={format === f.id ? 0 : -1}
                  className={"btn small " + (format === f.id ? "primary" : "")}
                  onClick={() => setFormat(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="comp-actions">
              {format === "printable" && (
                <button type="button" className="btn small" disabled={!report} onClick={handlePrint}>
                  Print
                </button>
              )}
              <button type="button" className="btn small" disabled={!report} onClick={() => void handleCopy()}>
                Copy
              </button>
              <button type="button" className="btn small primary" disabled={!report} onClick={handleDownload}>
                Download
              </button>
            </div>
          </div>

          {report && (
            <p className="muted small">
              Open report: <strong>{report.reportId}</strong> · {report.patientName || "patient not provided"}
            </p>
          )}
          <div role="tabpanel" id="doc-panel" aria-labelledby={"doc-tab-" + format} tabIndex={0}>
            {!report ? (
              <p className="muted">No report is open. Fetch a report or choose a sample report.</p>
            ) : format === "printable" ? (
              <PrintablePreview report={report} />
            ) : (
              <pre className="code comp-pre-tall">{text}</pre>
            )}
          </div>
        </section>
      </div>

      <EventLogDrawer log={store.log} />
    </div>
  );
}
