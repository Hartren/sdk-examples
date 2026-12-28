import { useMemo, useRef, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { EventLog } from "../shared/bus.ts";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import {
  DICOM_SR_ACCEPT,
  DICOM_SR_BADGE_LABEL,
  DicomSrError,
  buildDicomSrReportItems,
  matchDicomSrItems,
  parseDicomSrBuffer,
  type DicomSrCandidateItem,
  type ParsedDicomSr,
} from "../dicomSr/dicomSrParser.ts";
import { checkImport, patientLabel, type SrOrigin } from "../dicomSr/importCheck.ts";

interface Candidate extends DicomSrCandidateItem {
  id: string;
  state: "pending" | "accepted" | "ignored";
  origin: SrOrigin;
  /** Set when this item changes the value of a measurement that is already in Report Data. */
  replaces?: { id: string; quantity: string };
}

interface PriorEntry {
  id: string;
  fileName: string;
  template: string;
  text: string;
  origin: SrOrigin;
}

/** A readable file that waits for a decision because it may not belong to this report. */
interface HeldFile {
  name: string;
  parsed: ParsedDicomSr;
  asPrior: boolean;
  reason: string;
}

const SAMPLES = [
  { file: "tid1500-measurement-report.dcm", label: "TID 1500 Measurement Report (synthetic chest CT)" },
  { file: "tid2000-basic-text-sr-prior.dcm", label: "TID 2000 Basic Text SR (synthetic prior report)" },
] as const;

let seq = 0;
const nextId = () => "sr-" + ++seq;

const originOf = (p: ParsedDicomSr): SrOrigin => ({ patientId: p.patientId, patientName: p.patientName, studyUid: p.studyInstanceUid });
const isTextReport = (p: ParsedDicomSr) => p.template === "TID2000" && p.measurements.length === 0 && p.findings.length === 0;

function quantityOf(itemText: string): string {
  const p = JSON.parse(itemText) as Record<string, unknown>;
  return [p.value, p.unit].filter(Boolean).join(" ");
}

function describeCandidate(c: DicomSrCandidateItem): { title: string; detail: string } {
  if (c.itemType === "Finding") return { title: c.itemText, detail: "Finding" };
  try {
    const p = JSON.parse(c.itemText) as Record<string, unknown>;
    const qty = [p.value, p.unit].filter(Boolean).join(" ");
    const extra = [p.location, p.trackingId ? "ID " + p.trackingId : "", p.frame ? "image " + p.frame : ""].filter(Boolean).join(" · ");
    return { title: String(p.name ?? "Measurement") + (qty ? ": " + qty : ""), detail: extra || "Measurement" };
  } catch {
    return { title: c.itemText, detail: "Measurement" };
  }
}

export function DicomSrImportDemo() {
  const log = useMemo(() => new EventLog(), []);
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedDicomSr | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [reportData, setReportData] = useState<Candidate[]>([]);
  const [priors, setPriors] = useState<PriorEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [held, setHeld] = useState<HeldFile | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // A file can finish loading after items were accepted, so checks read the current lists.
  const reportRef = useRef(reportData);
  reportRef.current = reportData;
  const priorsRef = useRef(priors);
  priorsRef.current = priors;

  function resetMessages() {
    setError(null);
    setNotice(null);
    setHeld(null);
  }

  function startNewReport() {
    resetMessages();
    setParsed(null);
    setFileName(null);
    setCandidates([]);
    setReportData([]);
    setPriors([]);
    log.push("reporting", "report:new", {});
  }

  /** False when the file belongs to another patient, or needs a decision first. */
  function belongsToReport(name: string, p: ParsedDicomSr, asPrior: boolean): boolean {
    const origin = originOf(p);
    const reportOrigins = reportRef.current.map((c) => c.origin);
    const priorOrigins = priorsRef.current.map((x) => x.origin);
    const check = checkImport(origin, reportOrigins, priorOrigins, asPrior);
    if (check === "ok") return true;
    log.push("dom", "dicom-sr:held", { file: name, reason: check });
    const current = [...reportOrigins, ...priorOrigins].find((o) => o.patientId) ?? [...reportOrigins, ...priorOrigins][0];
    const patients = "The file is for " + patientLabel(origin) + ". This report is for " + patientLabel(current) + ".";
    if (check === "other-patient") {
      setError("Different patient: nothing was imported. " + patients + " To work on the other patient, choose Start new report and load the file again.");
    } else {
      setHeld({
        name,
        parsed: p,
        asPrior,
        reason:
          check === "unsure-patient"
            ? "Check the patient first: the names and IDs do not show that this is the same patient. " + patients
            : "Different study: this file is from another study of the same patient than the items in Report Data. An older study usually belongs in Prior reports.",
      });
    }
    return false;
  }

  async function loadBytes(name: string, bytes: ArrayBuffer) {
    resetMessages();
    try {
      const p = parseDicomSrBuffer(bytes);
      setParsed(p);
      setFileName(name);
      log.push("dom", "dicom-sr:parsed", { file: name, template: p.template, measurements: p.measurements.length, findings: p.findings.length });

      setCandidates([]);
      // TID 2000 Basic Text SR (no measurements) is routed to Prior reports.
      if (isTextReport(p)) addPrior(name, p);
      else if (belongsToReport(name, p, false)) offerCandidates(p);
    } catch (e) {
      setParsed(null);
      setCandidates([]);
      setFileName(name);
      const msg = e instanceof DicomSrError ? e.message : "The DICOM SR file could not be read.";
      setError(msg);
      log.push("dom", "dicom-sr:error", { file: name, message: msg });
    }
  }

  function offerCandidates(p: ParsedDicomSr) {
    const existing = reportRef.current;
    const matches = matchDicomSrItems(buildDicomSrReportItems(p), existing);
    setCandidates(
      matches.map(({ candidate, replacesIndex }) => {
        const old = replacesIndex === undefined ? undefined : existing[replacesIndex];
        return { ...candidate, id: nextId(), state: "pending", origin: originOf(p), ...(old ? { replaces: { id: old.id, quantity: quantityOf(old.itemText) } } : {}) };
      }),
    );
    const changed = matches.filter((m) => m.replacesIndex !== undefined).length;
    if (matches.length === 0) setNotice("All items from that DICOM SR are already in Report Data.");
    else
      setNotice(
        "Imported " + matches.length + " candidate " + (matches.length === 1 ? "item" : "items") + " from DICOM SR. Review and accept, edit, or ignore before Generate." +
          (changed > 0 ? " " + changed + (changed === 1 ? " changes a value" : " change values") + " already in Report Data: check each one and choose Replace." : ""),
      );
  }

  function continueHeld() {
    if (!held) return;
    const { name, parsed: p, asPrior } = held;
    resetMessages();
    log.push("dom", "dicom-sr:confirmed", { file: name });
    if (asPrior) savePrior(name, p);
    else offerCandidates(p);
  }

  function addPrior(name: string, p: ParsedDicomSr) {
    resetMessages();
    if (belongsToReport(name, p, true)) savePrior(name, p);
  }

  function savePrior(name: string, p: ParsedDicomSr) {
    const text = p.priorText.trim();
    if (!text) {
      setError("The file has no text.");
      return;
    }
    setPriors((prev) => (prev.some((x) => x.text === text) ? prev : [...prev, { id: nextId(), fileName: name, template: p.template === "TID1500" ? "TID 1500" : "TID 2000", text, origin: originOf(p) }]));
    setNotice("Added " + name + " to Prior reports as text (" + (p.template === "TID1500" ? "TID 1500" : "TID 2000") + " SR). The draft reads it; the report never shows it.");
    log.push("reporting", "prior:added", { file: name, itemType: "PriorReport", source: "DicomSr" });
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    await loadBytes(file.name, await file.arrayBuffer());
  }

  async function loadSample(file: string) {
    try {
      const res = await fetch("./samples/" + file);
      if (!res.ok) throw new Error("HTTP " + res.status);
      await loadBytes(file, await res.arrayBuffer());
    } catch {
      setError("Could not load the bundled sample " + file + ".");
    }
  }

  function accept(id: string) {
    const c = candidates.find((x) => x.id === id);
    if (!c) return;
    // Accepting a DICOM SR candidate sends source "User" (PATCH StructuredReportItem).
    const accepted: Candidate = { ...c, state: "accepted" };
    setCandidates((prev) => prev.map((x) => (x.id === id ? { ...x, state: "accepted" } : x)));
    const replacedId = c.replaces?.id;
    setReportData((prev) => (replacedId && prev.some((x) => x.id === replacedId) ? prev.map((x) => (x.id === replacedId ? accepted : x)) : [...prev, accepted]));
    log.push("reporting", replacedId ? "item:replaced" : "item:accepted", { id, itemType: c.itemType, source: "User" });
  }

  function ignore(id: string) {
    setCandidates((prev) => prev.map((x) => (x.id === id ? { ...x, state: "ignored" } : x)));
    log.push("reporting", "item:ignored", { id });
  }

  function acceptAll() {
    for (const c of pendingNew) accept(c.id);
  }

  function editCandidate(id: string, text: string) {
    setCandidates((prev) => prev.map((x) => (x.id === id ? { ...x, itemText: text } : x)));
  }

  // Replacing a value is always a separate decision, so "Accept all" leaves those items.
  const pendingNew = candidates.filter((c) => c.state === "pending" && !c.replaces);

  return (
    <div className="demo-page">
      <DemoHeader
        title="DICOM SR Import (TID 1500 & TID 2000)"
        subtitle="Read a DICOM Structured Report in the browser: TID 1500 measurements and findings become unverified Report Data candidates to review and accept, and TID 2000 Basic Text SR text goes to Prior reports. The file never leaves the browser."
      >
        {(reportData.length > 0 || priors.length > 0) && (
          <button className="btn small" onClick={startNewReport} data-testid="sr-new-report">Start new report</button>
        )}
        <span className="pill">{reportData.length} in Report Data · {priors.length} prior{priors.length === 1 ? "" : "s"}</span>
      </DemoHeader>

      {error && <div className="alert error" role="alert" data-testid="sr-import-error">{error}</div>}
      {held && (
        <div className="alert error" role="alert" data-testid="sr-import-held">
          <p className="sr-held-text">{held.reason}</p>
          <button className="btn small" onClick={continueHeld} data-testid="sr-held-continue">{held.asPrior ? "Add as prior anyway" : "Review the items anyway"}</button>
        </div>
      )}
      {notice && <div className="alert info" role="status" data-testid="sr-import-notice">{notice}</div>}

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>1. Choose a DICOM SR</h3>
          <div
            className={"sr-drop" + (dragOver ? " over" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void handleFile(e.dataTransfer.files?.[0]);
            }}
            data-testid="sr-drop"
          >
            <p>Drop a DICOM SR (.dcm), or choose a file</p>
            <button className="btn" onClick={() => fileInput.current?.click()}>Choose .dcm file</button>
            <input
              ref={fileInput}
              type="file"
              accept={DICOM_SR_ACCEPT}
              hidden
              data-testid="sr-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                void handleFile(f);
              }}
            />
          </div>
          <div className="comp-actions">
            {SAMPLES.map((s) => (
              <button key={s.file} className="btn small" onClick={() => loadSample(s.file)} data-testid={"sr-sample-" + s.file}>
                Load {s.label}
              </button>
            ))}
          </div>
          <p className="muted small">
            Bundled samples are synthetic and contain no patient data:{" "}
            {SAMPLES.map((s, i) => (
              <span key={s.file}>
                {i > 0 && " · "}
                <a href={"./samples/" + s.file} download>{s.file}</a>
              </span>
            ))}
            . Limit 10 MB.
          </p>

          {parsed && (
            <>
              <hr className="comp-sep" />
              <h4 className="sr-h4">Parsed {fileName}</h4>
              <dl className="comp-kv" data-testid="sr-parsed">
                <dt>Template</dt>
                <dd>{parsed.template === "TID1500" ? "TID 1500 Measurement Report" : "TID 2000 Basic Text SR"}</dd>
                <dt>Title</dt>
                <dd>{parsed.documentTitle ?? "—"}</dd>
                <dt>Patient</dt>
                <dd>{originOf(parsed).patientId || originOf(parsed).patientName ? patientLabel(originOf(parsed)) : "Not in the file"}</dd>
                <dt>Study date</dt>
                <dd>{parsed.studyDate ?? "—"}</dd>
                <dt>Study</dt>
                <dd>{parsed.studyDescription ?? "—"}</dd>
                <dt>SOP Instance UID</dt>
                <dd className="sr-mono">{parsed.sopInstanceUid ?? "—"}</dd>
                <dt>Measurements</dt>
                <dd>{parsed.measurements.length}</dd>
                <dt>Findings</dt>
                <dd>{parsed.findings.length}</dd>
              </dl>
              {parsed.measurements.length > 0 && (
                <ul className="comp-list">
                  {parsed.measurements.map((m, i) => (
                    <li key={i}>
                      {m.trackingId ? <strong>{m.trackingId} </strong> : null}
                      {m.name}: {m.value} {m.unit}
                      {m.sopUid ? <span className="muted small"> · image {m.frame ?? ""}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
              <details>
                <summary className="small">Prior text (priorText)</summary>
                <pre className="code comp-pre">{parsed.priorText}</pre>
              </details>
              {parsed.template === "TID1500" && (
                <div className="comp-actions">
                  <button className="btn small" onClick={() => fileName && addPrior(fileName, parsed)}>Also add as prior report</button>
                </div>
              )}
            </>
          )}
        </section>

        <section className="comp-card">
          <div className="comp-subhead">
            <h3>2. Review candidates (Report Data)</h3>
            {pendingNew.length > 0 && (
              <button className="btn small primary" onClick={acceptAll} data-testid="sr-accept-all">Accept all ({pendingNew.length})</button>
            )}
          </div>
          {candidates.length === 0 && <p className="muted small">Load a TID 1500 SR to see its measurements and findings as candidates.</p>}
          <ul className="sr-candidates" data-testid="sr-candidates">
            {candidates.map((c) => {
              const d = describeCandidate(c);
              return (
                <li key={c.id} className={"sr-candidate " + c.state}>
                  <div className="sr-candidate-main">
                    {c.itemType === "Finding" && c.state === "pending" ? (
                      <input className="sr-edit" value={c.itemText} onChange={(e) => editCandidate(c.id, e.target.value)} aria-label="Edit candidate finding" />
                    ) : (
                      <strong>{d.title}</strong>
                    )}
                    <span className="muted small">{d.detail}</span>
                    {c.replaces && c.state === "pending" && (
                      <span className="small sr-changed" data-testid="sr-changed">Value changed: Report Data has {c.replaces.quantity}</span>
                    )}
                  </div>
                  {c.state === "pending" ? (
                    <>
                      <span className="tag sr-badge">{DICOM_SR_BADGE_LABEL}</span>
                      <button className="btn small primary" onClick={() => accept(c.id)} data-testid="accept-dicom-sr">{c.replaces ? "Replace" : "Accept"}</button>
                      <button className="btn small" onClick={() => ignore(c.id)} aria-label="Ignore candidate item">Ignore</button>
                    </>
                  ) : (
                    <span className={"pill " + (c.state === "accepted" ? "ok" : "")}>{c.state}</span>
                  )}
                </li>
              );
            })}
          </ul>

          <hr className="comp-sep" />
          <h3>3. Report Data</h3>
          {reportData.length === 0 ? (
            <p className="muted small">Accepted candidates appear here with source “User”.</p>
          ) : (
            <ul className="comp-list" data-testid="sr-report-data">
              {reportData.map((c) => {
                const d = describeCandidate(c);
                return (
                  <li key={c.id}>
                    <span className="tag">{c.itemType}</span> {d.title} <span className="muted small">{c.itemType === "Measurement" ? "· " + d.detail + " " : ""}· source User</span>
                  </li>
                );
              })}
            </ul>
          )}
          {reportData.length > 0 && (
            <pre className="code comp-pre">{JSON.stringify(reportData.map((c) => ({ itemType: c.itemType, itemText: c.itemText, source: "User" })), null, 2)}</pre>
          )}

          <hr className="comp-sep" />
          <h3>4. Prior reports</h3>
          {priors.length === 0 ? (
            <p className="muted small">TID 2000 Basic Text SR files (and any SR you add as a prior) are stored as PriorReport items with source “DicomSr”.</p>
          ) : (
            priors.map((p, i) => (
              <div key={p.id} className="comp-subpanel" data-testid="sr-prior">
                <div className="comp-subhead">
                  <strong>Prior {i + 1} · {p.template} · {p.fileName}</strong>
                  <button className="btn small" onClick={() => setPriors((prev) => prev.filter((x) => x.id !== p.id))} aria-label="Remove prior">Remove</button>
                </div>
                <pre className="code comp-pre">{p.text}</pre>
              </div>
            ))
          )}
        </section>
      </div>

      <EventLogDrawer log={log} />
    </div>
  );
}
