import { useEffect, useMemo, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { useApiMode } from "../shared/apiMode.tsx";
import { liveConfigProblem } from "../config.ts";
import { EventLog } from "../shared/bus.ts";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import {
  SAMPLE_REPORTS,
  activeLinks,
  measurementLabel,
  measurementOf,
  type ExportMetadata,
  type SampleReport,
  type SrTreeNode,
} from "../dicomSr/dicomSrModel.ts";
import { LiveDicomSrApi, MockDicomSrApi, downloadBlob, type DicomSrExportResult, type StowRsResult } from "../dicomSr/dicomSrApi.ts";
import { parseDicomBuffer } from "../dicomSr/dicomSrParser.ts";

function SrTree({ node }: { node: SrTreeNode }) {
  return (
    <li className="sr-tree-node">
      <span className="sr-tree-label">{node.label}</span>
      {node.kind && <span className="sr-tree-kind">{node.kind}</span>}
      {node.value !== undefined && <span className="sr-tree-value">{node.value}</span>}
      {node.children && node.children.length > 0 && (
        <ul className="sr-tree">
          {node.children.map((c, i) => (
            <SrTree key={i} node={c} />
          ))}
        </ul>
      )}
    </li>
  );
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : Array.isArray(v) ? v.join("\\") : "");

export function DicomSrExportDemo() {
  const api = useApiMode();
  const log = useMemo(() => new EventLog(), []);
  const [reportId, setReportId] = useState(SAMPLE_REPORTS[0].reportId);
  const [liveReportId, setLiveReportId] = useState(SAMPLE_REPORTS[0].reportId);
  const [session, setSession] = useState("");
  const [includeLinks, setIncludeLinks] = useState(true);
  const [includeNarrative, setIncludeNarrative] = useState(true);
  const [stowEnabled, setStowEnabled] = useState(false);
  const [stowUrl, setStowUrl] = useState("https://pacs.example.org/dicom-web");
  const [stowAuth, setStowAuth] = useState("");
  const [metadata, setMetadata] = useState<ExportMetadata>({});
  const [result, setResult] = useState<DicomSrExportResult | null>(null);
  const [header, setHeader] = useState<Record<string, string> | null>(null);
  const [stowResult, setStowResult] = useState<StowRsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);

  const problem = api.mode === "live" ? liveConfigProblem(api) : null;
  const base: SampleReport = SAMPLE_REPORTS.find((r) => r.reportId === reportId) ?? SAMPLE_REPORTS[0];

  // Built-in mock report, with optional content switched off to show what the SR carries.
  const report: SampleReport = useMemo(() => {
    let items = base.items;
    if (!includeLinks) items = items.map((i) => (i.links ? { ...i, links: [] } : i));
    if (!includeNarrative) items = items.filter((i) => i.itemType !== "Impression" && i.itemType !== "Recommendation");
    return { ...base, reportId: api.mode === "live" ? liveReportId : base.reportId, items, letterText: includeNarrative ? base.letterText : "" };
  }, [base, includeLinks, includeNarrative, api.mode, liveReportId]);

  const client = useMemo(() => {
    if (api.mode === "live" && !problem) {
      return new LiveDicomSrApi({
        baseUrl: api.baseUrl,
        token: api.token,
        onTrace: (t) => log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
      });
    }
    return new MockDicomSrApi();
  }, [api.mode, api.baseUrl, api.token, problem, log]);

  const links = activeLinks(report.items, report.signed);
  const measurements = report.items.filter((i) => i.itemType === "Measurement");

  async function readHeader(blob: Blob) {
    try {
      const ds = parseDicomBuffer(await blob.arrayBuffer());
      const keys = ["SOPClassUID", "SOPInstanceUID", "Modality", "SeriesDescription", "StudyInstanceUID", "SeriesInstanceUID", "AccessionNumber", "Manufacturer", "TransferSyntaxUID"];
      const out: Record<string, string> = {};
      for (const k of keys) if (ds[k] !== undefined) out[k] = str(ds[k]);
      const tpl = ds["ContentTemplateSequence"];
      if (Array.isArray(tpl) && tpl[0] && typeof tpl[0] === "object") out["TemplateIdentifier"] = "TID " + str((tpl[0] as Record<string, unknown>)["TemplateIdentifier"]);
      setHeader(out);
    } catch {
      setHeader(null);
    }
  }

  async function handleExport(download: boolean) {
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    setBusy(true);
    setStowResult(null);
    try {
      const meta = Object.values(metadata).some((v) => v?.trim()) ? metadata : undefined;
      const res = await client.exportDicomSr(report, session, meta);
      setResult(res);
      await readHeader(res.blob);
      log.push("api", "dicom-sr:export", { mode: res.mode, fileName: res.fileName, bytes: res.blob.size });
      if (download) downloadBlob(res.blob, res.fileName);
      setNotice({ kind: "ok", text: (download ? "Downloaded " : "Built ") + res.fileName + " (" + res.blob.size + " bytes, " + res.mode + ")." });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function handleStow() {
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    setBusy(true);
    try {
      const res = await client.stowDicomSr(report, session, { stowRsUrl: stowUrl, authorizationHeader: stowAuth });
      setStowResult(res);
      log.push("api", "dicom-sr:stow-rs", { mode: res.mode, stored: res.stored, statusCode: res.statusCode });
      setNotice({ kind: res.stored ? "ok" : "error", text: res.stored ? "STOW-RS stored the SR (HTTP " + res.statusCode + ", " + res.mode + ")." : "STOW-RS did not store the SR: " + (res.error ?? "HTTP " + res.statusCode) });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  // Keep the preview current when options change (mock only; live preview needs a request).
  useEffect(() => {
    if (api.mode === "mock") void handleExport(false);
    else {
      setResult(null);
      setHeader(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, api.mode, client]);

  const setMeta = (k: keyof ExportMetadata) => (e: { target: { value: string } }) => setMetadata((m) => ({ ...m, [k]: e.target.value }));

  const requestPreview =
    "POST /api/StructuredReport/DicomSr?session=<session>\nContent-Type: application/json\nAccept: application/dicom\n\n" +
    JSON.stringify({ structuredReportId: report.reportId }, null, 2);

  return (
    <div className="demo-page">
      <DemoHeader
        title="DICOM SR Export (TID 1500)"
        subtitle="Export a report as a DICOM Comprehensive 3D SR (TID 1500 Measurement Report) .dcm file with measurements, image references, finding-measurement links and report text, or store it to a DICOMweb archive with STOW-RS."
      >
        <span className={"pill " + (base.signed ? "ok" : "")}>{base.signed ? "SIGNED" : "DRAFT"} · {base.accessionNumber}</span>
      </DemoHeader>

      {notice && <div className={"alert " + notice.kind}>{notice.text}</div>}

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>1. Report and export options</h3>
          <div className="comp-form-row">
            <label>
              Sample report
              <select value={reportId} onChange={(e) => setReportId(e.target.value)} data-testid="sr-report-select">
                {SAMPLE_REPORTS.map((r) => (
                  <option key={r.reportId} value={r.reportId}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            {api.mode === "live" && (
              <label>
                Report ID (structuredReportId)
                <input value={liveReportId} onChange={(e) => setLiveReportId(e.target.value)} />
              </label>
            )}
            {api.mode === "live" && (
              <label>
                Session ID (session)
                <input value={session} placeholder="sess-example-001" onChange={(e) => setSession(e.target.value)} />
              </label>
            )}
          </div>

          {api.mode === "mock" && (
            <div className="comp-actions">
              <label className="sr-check">
                <input type="checkbox" checked={includeLinks} onChange={(e) => setIncludeLinks(e.target.checked)} /> Include finding-measurement links
              </label>
              <label className="sr-check">
                <input type="checkbox" checked={includeNarrative} onChange={(e) => setIncludeNarrative(e.target.checked)} /> Include report text
              </label>
            </div>
          )}

          <h4 className="sr-h4">Report Data</h4>
          <ul className="comp-list" data-testid="sr-report-data">
            {measurements.map((m) => {
              const p = measurementOf(m);
              const linked = links.filter((l) => l.link.measurementItemId === m.itemID);
              return (
                <li key={m.itemID}>
                  <strong>{p.trackingId ?? ""}</strong> {measurementLabel(p)}
                  {p.frame ? <span className="muted small"> · image {p.frame}</span> : null}
                  {linked.map((l) => (
                    <div key={l.link.linkId} className="sr-link small">
                      🔗 {l.link.state}: “{l.finding.itemText}”
                    </div>
                  ))}
                </li>
              );
            })}
            {report.items
              .filter((i) => i.itemType === "Finding" && !(i.links ?? []).some((l) => links.some((a) => a.link.linkId === l.linkId)))
              .map((f) => (
                <li key={f.itemID} className="muted">
                  Finding (no link): {f.itemText}
                </li>
              ))}
          </ul>

          <hr className="comp-sep" />
          <details>
            <summary className="small">Optional study metadata (metadata)</summary>
            <p className="muted small">Sent only when the report has no stored study header. Values are used as provided and never invented.</p>
            <div className="comp-form-row">
              <label>Study Instance UID<input value={metadata.studyInstanceUid ?? ""} onChange={setMeta("studyInstanceUid")} placeholder="2.25.…" /></label>
              <label>Accession number<input value={metadata.accessionNumber ?? ""} onChange={setMeta("accessionNumber")} /></label>
              <label>Study description<input value={metadata.studyDescription ?? ""} onChange={setMeta("studyDescription")} /></label>
              <label>Frame of Reference UID<input value={metadata.frameOfReferenceUid ?? ""} onChange={setMeta("frameOfReferenceUid")} /></label>
            </div>
          </details>

          <div className="comp-actions">
            <button className="btn primary" disabled={busy} onClick={() => handleExport(true)} data-testid="sr-download">
              Download DICOM SR (.dcm)
            </button>
            <button className="btn" disabled={busy} onClick={() => handleExport(false)}>
              Refresh preview
            </button>
          </div>
          <pre className="code small sr-request">{requestPreview}</pre>

          <hr className="comp-sep" />
          <h3>2. STOW-RS write-back (optional)</h3>
          <label className="sr-check">
            <input type="checkbox" checked={stowEnabled} onChange={(e) => setStowEnabled(e.target.checked)} data-testid="sr-stow-toggle" /> Store the SR to a DICOMweb archive
          </label>
          {stowEnabled && (
            <>
              <div className="comp-form-row">
                <label>
                  STOW-RS URL (stowRsUrl)
                  <input value={stowUrl} onChange={(e) => setStowUrl(e.target.value)} />
                </label>
                <label>
                  Archive Authorization header (optional, kept in memory)
                  <input type="password" value={stowAuth} onChange={(e) => setStowAuth(e.target.value)} autoComplete="off" />
                </label>
              </div>
              <p className="muted small">
                <code>POST /api/StructuredReport/DicomSr/StowRs</code> builds the same SR and stores it to the archive. Write-back errors are returned in the
                response and never change the report status. {api.mode === "mock" ? "The built-in mock simulates a successful store and sends nothing." : ""}
              </p>
              <div className="comp-actions">
                <button className="btn" disabled={busy} onClick={handleStow} data-testid="sr-stow">
                  Store via STOW-RS
                </button>
              </div>
              {stowResult && (
                <pre className="code comp-pre" data-testid="sr-stow-result">{JSON.stringify(stowResult, null, 2)}</pre>
              )}
            </>
          )}
        </section>

        <section className="comp-card">
          <h3>3. SR preview</h3>
          {result ? (
            <>
              <dl className="comp-kv" data-testid="sr-result-meta">
                <dt>File</dt>
                <dd>{result.fileName} ({result.blob.size} bytes)</dd>
                <dt>SOP Instance UID</dt>
                <dd className="sr-mono">{result.sopInstanceUid || "—"}</dd>
                <dt>Series Instance UID</dt>
                <dd className="sr-mono">{result.seriesInstanceUid || "—"}</dd>
                <dt>Sandbox</dt>
                <dd>{result.sandbox ? "yes" : "no"}</dd>
                {result.linkCount !== undefined && (
                  <>
                    <dt>Linked findings</dt>
                    <dd>{result.linkCount} of {result.measurementCount} measurements</dd>
                  </>
                )}
              </dl>
              {header && (
                <>
                  <h4 className="sr-h4">Header read back from the .dcm bytes</h4>
                  <dl className="comp-kv" data-testid="sr-header">
                    {Object.entries(header).map(([k, v]) => (
                      <div key={k} className="sr-kv-row">
                        <dt>{k}</dt>
                        <dd className="sr-mono">{v || "—"}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
              {result.tree ? (
                <>
                  <h4 className="sr-h4">Content tree</h4>
                  <ul className="sr-tree sr-tree-root" data-testid="sr-tree">
                    <SrTree node={result.tree} />
                  </ul>
                </>
              ) : (
                <p className="muted small">The live API returns the binary SR. Download it and open it in a DICOM SR viewer to inspect the content tree.</p>
              )}
              <div className="comp-actions">
                <button className="btn small" onClick={() => downloadBlob(result.blob, result.fileName)}>Download this file</button>
              </div>
            </>
          ) : (
            <p className="muted">{api.mode === "live" ? "Click Download DICOM SR to request the file from your Hartren API." : "Preparing preview…"}</p>
          )}
        </section>
      </div>

      <EventLogDrawer log={log} />
    </div>
  );
}
