import { useEffect, useMemo, useRef, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { useApiMode } from "../shared/apiMode.tsx";
import { liveConfigProblem } from "../config.ts";
import { EventLog } from "../shared/bus.ts";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import { parseDicomSrBuffer } from "../dicomSr/dicomSrParser.ts";
import { readSrAlgorithm } from "../externalAi/srAlgorithm.ts";
import { LiveExternalAiIntake, MockExternalAiIntake, type ExternalAiIntakeClient } from "../externalAi/externalAiApi.ts";
import {
  RESEARCH_DISCLAIMER,
  auditToCsv,
  auditToJson,
  candidateFindingText,
  candidateText,
  candidatesFromDicomSr,
  compareWithPrior,
  describeComparison,
  flowsIntoGenerate,
  generateFindings,
  parseExternalAiJson,
  type ExternalAiCandidate,
  type GeneratedDraft,
  type ReviewAction,
  type ReviewState,
  type ReviewerAuditEntry,
  type Timepoint,
} from "../externalAi/externalAiModel.ts";
import { auditTabAction, selectAuditExport, type AuditFormat, type LiveAudit } from "../externalAi/auditExport.ts";

const REVIEWER = "demo-reviewer";
const REPORT_ID = "report-synthetic-external-ai-1";

const JSON_SAMPLES: Record<Timepoint, string> = {
  prior: "candidates-prior.json",
  current: "candidates-current.json",
};
const SR_SAMPLES: Record<Timepoint, string> = {
  prior: "external-ai-tid1500-prior.dcm",
  current: "external-ai-tid1500-current.dcm",
};

function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime + ";charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function statePill(state: ReviewState): string {
  return state === "accepted" || state === "edited" ? "pill ok" : state === "rejected" ? "pill bad" : "pill";
}

export function ExternalImageAiDemo() {
  const api = useApiMode();
  const log = useMemo(() => new EventLog(), []);
  const mock = useMemo(() => new MockExternalAiIntake(), []);
  const jsonInput = useRef<HTMLInputElement | null>(null);
  const srInput = useRef<HTMLInputElement | null>(null);

  const [prior, setPrior] = useState<ExternalAiCandidate[]>([]);
  const [current, setCurrent] = useState<ExternalAiCandidate[]>([]);
  const [audit, setAudit] = useState<ReviewerAuditEntry[]>([]);
  const [draft, setDraft] = useState<GeneratedDraft | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [auditFormat, setAuditFormat] = useState<AuditFormat>("json");
  const [liveAudit, setLiveAudit] = useState<LiveAudit | null>(null);
  const [reportIdInput, setReportIdInput] = useState(REPORT_ID);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const auditSeq = useRef(0);
  // Bumped whenever a live audit request starts or the live audit is discarded,
  // so a late response can never restore a stale live audit.
  const liveAuditSeq = useRef(0);

  const problem = api.mode === "live" ? liveConfigProblem(api) : null;
  const client: ExternalAiIntakeClient = useMemo(() => {
    if (api.mode === "live" && !problem) {
      return new LiveExternalAiIntake({
        baseUrl: api.baseUrl,
        token: api.token,
        onTrace: (t) => log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
      });
    }
    return mock;
  }, [api.mode, api.baseUrl, api.token, problem, log, mock]);

  const rows = useMemo(() => compareWithPrior(current, prior), [current, prior]);

  function place(timepoint: Timepoint, candidates: ExternalAiCandidate[]) {
    const pending = candidates.map((c) => ({ ...c, reviewState: "pending" as const, editedText: undefined }));
    if (timepoint === "prior") setPrior(pending);
    else {
      setCurrent(pending);
      setAudit([]);
      setDraft(null);
      liveAuditSeq.current += 1;
      setLiveAudit(null);
    }
  }

  async function intakeJson(timepoint: Timepoint, text: string, label: string) {
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    setBusy(true);
    try {
      const payload = JSON.parse(text) as unknown;
      const batch = parseExternalAiJson(payload);
      const result = await client.submit(payload);
      const tp = batch.timepoint ?? timepoint;
      place(tp, result.candidates.length ? result.candidates : batch.candidates);
      log.push("api", "external-ai:intake", { format: "json", file: label, timepoint: tp, candidates: batch.candidates.length, mode: result.mode, deduplicated: result.deduplicated });
      setNotice({
        kind: "ok",
        text: "Loaded " + batch.candidates.length + " " + tp + " candidate" + (batch.candidates.length === 1 ? "" : "s") + " from " + label + " (" + result.mode + "). Every candidate is pending review.",
      });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function intakeSr(timepoint: Timepoint, bytes: ArrayBuffer, label: string) {
    setBusy(true);
    try {
      const parsed = parseDicomSrBuffer(bytes);
      if (parsed.template !== "TID1500") throw new Error(label + " is not a TID 1500 Measurement Report.");
      const algorithm = readSrAlgorithm(bytes);
      const candidates = candidatesFromDicomSr({
        studyInstanceUid: parsed.studyInstanceUid ?? "",
        timepoint,
        measurements: parsed.measurements,
        algorithm,
      });
      if (!candidates.length) throw new Error(label + " has no tracked measurements.");
      place(timepoint, candidates);
      log.push("reporting", "external-ai:intake", { format: "dicom-sr", file: label, timepoint, candidates: candidates.length, model: algorithm.name, version: algorithm.version });
      setNotice({
        kind: "ok",
        text: "Loaded " + candidates.length + " " + timepoint + " candidate" + (candidates.length === 1 ? "" : "s") + " from DICOM SR " + label + ". Every candidate is pending review.",
      });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function loadSample(kind: "json" | "sr", timepoint: Timepoint) {
    const file = kind === "json" ? JSON_SAMPLES[timepoint] : SR_SAMPLES[timepoint];
    try {
      const res = await fetch("./samples/" + file);
      if (!res.ok) throw new Error("HTTP " + res.status);
      if (kind === "json") await intakeJson(timepoint, await res.text(), file);
      else await intakeSr(timepoint, await res.arrayBuffer(), file);
    } catch (e) {
      setNotice({ kind: "error", text: "Could not load the bundled sample " + file + ". " + (e instanceof Error ? e.message : "") });
    }
  }

  async function loadBoth() {
    await loadSample("json", "prior");
    await loadSample("json", "current");
  }

  function record(c: ExternalAiCandidate, action: ReviewAction, after: ReviewState, afterText: string) {
    auditSeq.current += 1;
    const row = rows.find((r) => r.current.candidateId === c.candidateId);
    const entry: ReviewerAuditEntry = {
      auditId: "audit-" + auditSeq.current,
      reportId: REPORT_ID,
      candidateId: c.candidateId,
      itemId: "item-" + c.candidateId,
      action,
      reviewedBy: REVIEWER,
      reviewedAt: new Date().toISOString(),
      provenanceSnapshot: c.provenance,
      beforeSnapshot: { itemType: "Finding", itemText: candidateText(c, row), reviewState: c.reviewState },
      afterSnapshot: { itemType: "Finding", itemText: afterText, reviewState: after },
    };
    setAudit((prev) => [...prev, entry]);
    setDraft(null);
    log.push("reporting", "candidate-review:" + action, { candidateId: c.candidateId, before: c.reviewState, after });
  }

  function decide(id: string, next: "accepted" | "rejected" | "pending") {
    const c = current.find((x) => x.candidateId === id);
    if (!c) return;
    const row = rows.find((r) => r.current.candidateId === id);
    const action: ReviewAction = next === "accepted" ? "accepted" : next === "rejected" ? "rejected" : "restored";
    record(c, action, next, candidateFindingText(c, row));
    setCurrent((prev) => prev.map((x) => (x.candidateId === id ? { ...x, reviewState: next, editedText: undefined } : x)));
  }

  function saveEdit() {
    if (!editing) return;
    const c = current.find((x) => x.candidateId === editing.id);
    const text = editing.text.trim();
    if (!c || !text) return;
    record(c, "edited", "edited", text);
    setCurrent((prev) => prev.map((x) => (x.candidateId === editing.id ? { ...x, reviewState: "edited", editedText: text } : x)));
    setEditing(null);
  }

  function generate() {
    const d = generateFindings(current, rows);
    setDraft(d);
    log.push("reporting", "generate", { included: d.included, excluded: d.excluded });
  }

  const auditJson = useMemo(() => auditToJson(audit), [audit]);
  const auditCsv = useMemo(() => auditToCsv(audit), [audit]);
  const auditExport = selectAuditExport({ liveAudit, auditFormat, localJson: auditJson, localCsv: auditCsv, localReportId: REPORT_ID });

  function clearLiveAudit() {
    liveAuditSeq.current += 1;
    setLiveAudit(null);
  }

  // Leaving Live mode or changing the report ID discards a fetched live audit,
  // so the preview and Download return to the in-browser audit.
  useEffect(() => {
    liveAuditSeq.current += 1;
    setLiveAudit(null);
  }, [api.mode, reportIdInput]);

  async function fetchLiveAudit(format: AuditFormat = auditFormat) {
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    const reportId = reportIdInput.trim();
    if (!reportId) {
      setNotice({ kind: "error", text: "Enter a report ID to fetch the live review audit." });
      return;
    }
    const seq = ++liveAuditSeq.current;
    setBusy(true);
    try {
      const live = new LiveExternalAiIntake({
        baseUrl: api.baseUrl,
        token: api.token,
        onTrace: (t) => log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
      });
      const content = await live.reviewAudit(reportId, format);
      if (seq !== liveAuditSeq.current) return;
      setLiveAudit({ content, format, reportId });
      setAuditFormat(format);
      setNotice({ kind: "ok", text: "Loaded the " + format.toUpperCase() + " review audit for " + reportId + " from the Live Hartren API." });
    } catch (e) {
      if (seq !== liveAuditSeq.current) return;
      // Keep whatever audit is currently shown; its format stays consistent.
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  function selectAuditTab(next: AuditFormat) {
    const action = auditTabAction({
      next,
      liveAudit,
      auditFormat,
      liveReady: api.mode === "live" && !problem && reportIdInput.trim() !== "",
    });
    if (action.kind === "none") return;
    if (action.kind === "refetch-live") {
      void fetchLiveAudit(action.format);
      return;
    }
    if (action.kind === "clear-live") clearLiveAudit();
    setAuditFormat(action.format);
  }

  const counts = {
    pending: current.filter((c) => c.reviewState === "pending").length,
    accepted: current.filter((c) => flowsIntoGenerate(c.reviewState)).length,
    rejected: current.filter((c) => c.reviewState === "rejected").length,
  };

  return (
    <div className="demo-page">
      <DemoHeader
        title="External Image-AI"
        subtitle="Bring results from an external image-AI pipeline into Reporting as DICOM SR TID 1500 or External AI JSON candidates, compare them with the prior study, and accept, edit, or reject each one before Generate."
      >
        <span className="pill">{counts.pending} pending · {counts.accepted} in Generate · {counts.rejected} rejected</span>
      </DemoHeader>

      <div className="alert info" data-testid="external-ai-disclaimer"><b>{RESEARCH_DISCLAIMER}</b> All images and identifiers are synthetic.</div>
      {notice && <div className={"alert " + notice.kind} role="status" data-testid="external-ai-notice">{notice.text}</div>}

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>1. Intake</h3>
          <p className="muted">
            Load the synthetic two-timepoint samples as External AI JSON (<code>POST /api/external-ai/candidates</code>) or as
            DICOM SR TID 1500 files. Intake always stores every candidate as <b>pending</b>, with the model name and version.
          </p>
          <div className="comp-actions">
            <button className="btn primary" disabled={busy} onClick={loadBoth} data-testid="external-ai-load-both">Load prior + current (JSON)</button>
            <button className="btn" disabled={busy} onClick={() => loadSample("json", "prior")} data-testid="external-ai-json-prior">Prior JSON</button>
            <button className="btn" disabled={busy} onClick={() => loadSample("json", "current")} data-testid="external-ai-json-current">Current JSON</button>
          </div>
          <div className="comp-actions">
            <button className="btn" disabled={busy} onClick={() => loadSample("sr", "prior")} data-testid="external-ai-sr-prior">Prior DICOM SR</button>
            <button className="btn" disabled={busy} onClick={() => loadSample("sr", "current")} data-testid="external-ai-sr-current">Current DICOM SR</button>
          </div>
          <div className="comp-actions">
            <label className="btn small">
              Upload JSON
              <input
                ref={jsonInput}
                type="file"
                accept=".json,application/json"
                hidden
                data-testid="external-ai-json-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void f.text().then((t) => intakeJson("current", t, f.name));
                }}
              />
            </label>
            <label className="btn small">
              Upload DICOM SR (.dcm)
              <input
                ref={srInput}
                type="file"
                accept=".dcm,application/dicom"
                hidden
                data-testid="external-ai-sr-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void f.arrayBuffer().then((b) => intakeSr("current", b, f.name));
                }}
              />
            </label>
          </div>
          <p className="muted small">
            Samples:{" "}
            <a href="./samples/candidates-prior.json" download>candidates-prior.json</a>,{" "}
            <a href="./samples/candidates-current.json" download>candidates-current.json</a>,{" "}
            <a href="./samples/external-ai-tid1500-prior.dcm" download>external-ai-tid1500-prior.dcm</a>,{" "}
            <a href="./samples/external-ai-tid1500-current.dcm" download>external-ai-tid1500-current.dcm</a>.
          </p>

          <hr className="comp-sep" />

          <h3>2. Prior comparison</h3>
          {rows.length === 0 && <p className="muted">Load the current candidates to compare them with the prior study.</p>}
          {prior.length === 0 && rows.length > 0 && <p className="muted small">No prior candidates loaded, so every current lesion is shown as unmatched.</p>}
          <ul className="sr-candidates" data-testid="external-ai-comparison">
            {rows.map((r) => (
              <li key={r.current.candidateId} className="sr-candidate">
                <div className="sr-candidate-main">
                  <b>{r.current.trackingId || r.current.candidateId}</b>
                  <span>{describeComparison(r)}</span>
                </div>
                <span className={r.matchStatus === "matched" ? "pill ok" : "pill"}>{r.matchStatus}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="comp-card">
          <h3>3. Reviewer actions</h3>
          <p className="muted">Only accepted and edited candidates flow into Generate. Pending and rejected candidates stay out.</p>
          {current.length === 0 && <p className="muted">No current candidates loaded.</p>}
          <ul className="sr-candidates" data-testid="external-ai-candidates">
            {current.map((c) => {
              const row = rows.find((r) => r.current.candidateId === c.candidateId);
              return (
                <li key={c.candidateId} className={"sr-candidate" + (c.reviewState === "rejected" ? " ignored" : "")} data-testid={"external-ai-candidate-" + c.candidateId}>
                  <div className="sr-candidate-main">
                    <b>{candidateText(c, row)}</b>
                    <span className="muted small">
                      {c.candidateId} · {c.provenance.modelName} {c.provenance.modelVersion} · source {c.provenance.source} ·{" "}
                      {c.intakeFormat === "dicom-sr" ? "DICOM SR TID 1500" : "External AI JSON"}
                    </span>
                    {editing?.id === c.candidateId && (
                      <div className="comp-actions">
                        <input
                          aria-label={"Edit " + c.candidateId}
                          style={{ flex: 1, minWidth: 200 }}
                          value={editing.text}
                          onChange={(e) => setEditing({ id: c.candidateId, text: e.target.value })}
                        />
                        <button className="btn small primary" onClick={saveEdit}>Save edit</button>
                        <button className="btn small" onClick={() => setEditing(null)}>Cancel</button>
                      </div>
                    )}
                  </div>
                  <span className={statePill(c.reviewState)}>{c.reviewState}</span>
                  <div className="comp-actions">
                    <button className="btn small" disabled={c.reviewState === "accepted"} onClick={() => decide(c.candidateId, "accepted")} data-testid={"external-ai-accept-" + c.candidateId}>Accept</button>
                    <button className="btn small" onClick={() => setEditing({ id: c.candidateId, text: candidateText(c, row) })} data-testid={"external-ai-edit-" + c.candidateId}>Edit</button>
                    <button className="btn small" disabled={c.reviewState === "rejected"} onClick={() => decide(c.candidateId, "rejected")} data-testid={"external-ai-reject-" + c.candidateId}>Reject</button>
                    {c.reviewState !== "pending" && (
                      <button className="btn small" onClick={() => decide(c.candidateId, "pending")}>Restore</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="comp-actions">
            <button className="btn primary" disabled={current.length === 0} onClick={generate} data-testid="external-ai-generate">Generate</button>
          </div>
          {draft && (
            <div data-testid="external-ai-draft">
              <h3>Findings</h3>
              <pre className="code comp-pre">{draft.findings}</pre>
              <p className="muted small">
                Included: {draft.included.join(", ") || "none"} · Left out: {draft.excluded.join(", ") || "none"}
              </p>
              <p className="muted small">{draft.disclaimer}</p>
            </div>
          )}

          <hr className="comp-sep" />

          <div className="comp-subhead">
            <h3>4. Reviewer audit export</h3>
            <div className="comp-tabs" role="tablist">
              <button role="tab" aria-selected={auditExport.format === "json"} className={"btn small " + (auditExport.format === "json" ? "primary" : "")} disabled={busy} onClick={() => selectAuditTab("json")}>JSON</button>
              <button role="tab" aria-selected={auditExport.format === "csv"} className={"btn small " + (auditExport.format === "csv" ? "primary" : "")} disabled={busy} onClick={() => selectAuditTab("csv")}>CSV</button>
            </div>
          </div>
          <p className="muted small">
            Each accept, edit, reject, or restore is recorded with the reviewer, time, model provenance, and before/after state.
            The same trail is available from <code>GET /api/StructuredReport/{"{reportId}"}/review-audit?format=json|csv</code>.
          </p>
          {auditExport.source === "live" && (
            <p className="muted small" data-testid="external-ai-audit-source">
              Showing the live review audit for <code>{auditExport.reportId}</code> ({auditExport.format.toUpperCase()}).
            </p>
          )}
          <pre className="code comp-pre" data-testid="external-ai-audit">{auditExport.content}</pre>
          <div className="comp-actions">
            <button
              className="btn small"
              onClick={() => download(auditExport.filename, auditExport.content, auditExport.mime)}
              data-testid="external-ai-audit-download"
            >
              Download {auditExport.format.toUpperCase()}
            </button>
            {liveAudit && (
              <button className="btn small" onClick={clearLiveAudit} data-testid="external-ai-audit-show-local">Show local audit</button>
            )}
            {api.mode === "live" && (
              <>
                <input aria-label="Report ID" value={reportIdInput} onChange={(e) => setReportIdInput(e.target.value)} />
                <button className="btn small" disabled={busy} onClick={() => fetchLiveAudit()}>Fetch live review audit</button>
              </>
            )}
          </div>
        </section>
      </div>

      <EventLogDrawer log={log} />
    </div>
  );
}
