import { useEffect, useMemo, useRef, useState } from "react";
import { CanvasViewer } from "../viewer/CanvasViewer.tsx";
import { CanvasViewerAdapter } from "../viewer/mockViewerAdapter.ts";
import { EventLogDrawer, useEventLog } from "../shared/EventLogDrawer.tsx";
import { DemoHeader } from "./DemoHeader.tsx";
import { HeadlessAssistantHost } from "../../headless-host/src/headlessAssistantWidget.ts";
import { TEMPLATES, describeAnnotation, type ReportSections, type SectionId } from "../reporting/mockReportingApi.ts";
import { deriveImpressionText, generateForHost, mergeGenerated, ownLines, type GeneratedText } from "../reporting/hostReport.ts";
import type { ScanKind } from "../viewer/scanModel.ts";
import { useApiMode } from "../shared/apiMode.tsx";
import { liveConfigProblem } from "../config.ts";
import {
  LiveHartrenClient,
  LiveReportingApi,
  inlineTemplateFor,
  sectionForXpath,
  type HttpTraceEntry,
} from "../reporting/liveReportingApi.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";

type HostStatus = "Draft" | "Preliminary" | "Signed";

/** Everything the host keeps for one study, so a report never mixes with another study's. */
interface HostStudy {
  readonly form: ReportSections;
  readonly generated: GeneratedText;
  readonly status: HostStatus;
  readonly dictation: readonly string[];
  readonly line: string;
  readonly uploads: readonly string[];
  readonly derived: string | null;
  readonly message: { readonly kind: "ok" | "error" | "info"; readonly text: string } | null;
  /** The running Generate or Derive. An answer is used only while its job is still the current one. */
  readonly job: number | null;
}

function newStudy(scan: ScanKind): HostStudy {
  const { defaults } = TEMPLATES[scan];
  return { form: { ...defaults }, generated: { ...defaults }, status: "Draft", dictation: [], line: "", uploads: [], derived: null, message: null, job: null };
}

export function HeadlessDemo() {
  const adapterRef = useRef<CanvasViewerAdapter | null>(null);
  if (!adapterRef.current) adapterRef.current = new CanvasViewerAdapter("chest-xr");
  const adapter = adapterRef.current;
  const assistantRef = useRef<HeadlessAssistantHost | null>(null);
  if (!assistantRef.current) assistantRef.current = new HeadlessAssistantHost();
  const assistant = assistantRef.current;
  const log = useEventLog();
  const api = useApiMode();
  const live = api.mode === "live";
  const [scan, setScan] = useState<ScanKind>(adapter.currentScan);
  const [studies, setStudies] = useState<Record<ScanKind, HostStudy>>(() => ({
    "chest-ct": newStudy("chest-ct"),
    "brain-mri": newStudy("brain-mri"),
    "chest-xr": newStudy("chest-xr"),
  }));
  const { form, generated, status, dictation, line, uploads, derived, message, job } = studies[scan];
  const locked = status === "Signed";
  const busy = job !== null;
  const lastJob = useRef(0);
  const liveReports = useRef(new Map<ScanKind, { api: LiveReportingApi; reportId: string }>());

  const update = (target: ScanKind, change: (s: HostStudy) => Partial<HostStudy>) =>
    setStudies((all) => ({ ...all, [target]: { ...all[target], ...change(all[target]) } }));
  const liveClient = useMemo(() => {
    if (!live) return null;
    const onTrace = (t: HttpTraceEntry) =>
      log.push("api", "LIVE " + t.method + " " + t.path.split("?")[0] + " -> " + (t.status === 0 ? "network error" : "HTTP " + t.status), {
        url: t.url,
        status: t.status,
        ms: t.ms,
        request: t.request,
        response: t.response,
      });
    return new LiveHartrenClient({ baseUrl: api.baseUrl, token: api.token, onTrace });
  }, [live, api.baseUrl, api.token, log]);

  const currentClient = useRef(liveClient);
  currentClient.current = liveClient;

  // New API settings start new reports, and answers to the old settings are ignored.
  useEffect(() => {
    liveReports.current.clear();
    setStudies((all) => {
      const next = { ...all };
      for (const k of Object.keys(all) as ScanKind[]) if (all[k].job !== null) next[k] = { ...all[k], job: null };
      return next;
    });
  }, [liveClient]);

  /** Live mode: open one report per study on the real API, and make its items match the host form. */
  const syncLiveReport = async (): Promise<{ api: LiveReportingApi; reportId: string }> => {
    if (!liveClient) throw new ReportingApiError(400, "Live mode is off.");
    const problem = liveConfigProblem(api);
    if (problem) throw new ReportingApiError(401, problem + " Use Configure in the top bar.");
    let report = liveReports.current.get(scan);
    if (!report) {
      const liveApi = new LiveReportingApi(liveClient);
      report = { api: liveApi, reportId: (await liveApi.createReport(scan)).reportId };
      if (currentClient.current === liveClient) liveReports.current.set(scan, report);
    }
    try {
      await report.api.syncItems(report.reportId, annotations, dictation, { typedFindings: ownLines(form, generated, "findings"), exact: true });
    } catch (err) {
      // The report may still hold a deleted item, so the next try starts a new one.
      if (liveReports.current.get(scan) === report) liveReports.current.delete(scan);
      throw err;
    }
    return report;
  };

  /** Runs a live request for the open study. The answer goes to that study, also when another one is open by then. */
  const runLive = async (name: string, request: () => Promise<(s: HostStudy) => Partial<HostStudy>>) => {
    const target = scan;
    const id = ++lastJob.current;
    const finish = (change: (s: HostStudy) => Partial<HostStudy>) =>
      update(target, (s) => (s.job === id ? { ...change(s), job: null } : {}));
    update(target, () => ({ job: id, message: null }));
    try {
      finish(await request());
    } catch (err) {
      finish(() => ({ message: { kind: "error", text: "Live " + name + " failed. " + describeError(err) } }));
    }
  };

  const describeError = (err: unknown): string =>
    err instanceof ReportingApiError ? "HTTP " + err.status + ": " + err.detail : err instanceof Error ? err.message : String(err);

  const [, force] = useState(0);
  const [assistantOpen, setAssistantOpen] = useState(false);

  useEffect(() => {
    const offA = assistant.subscribe((e) => {
      log.push("reporting", e.type, e.type === "upload:requested" ? { filename: e.filename, bytes: e.bytes } : {});
      setAssistantOpen(assistant.isOpen);
    });
    const offV = adapter.subscribeDemo((e) => {
      force((n) => n + 1);
      if (e.type === "studyChanged") {
        setScan(e.scan);
        // The viewer forgets its measurements on a study change. The report keeps their text, so from
        // here on that text counts as the doctor's, and the next live report starts from it.
        setStudies((all) => ({ ...all, [e.scan]: { ...all[e.scan], generated: {} } }));
        liveReports.current.delete(e.scan);
      }
      if (e.type === "measurementCreated" || e.type === "findingPinned") {
        const a = e.type === "measurementCreated" ? e.measurement : e.finding;
        log.push("viewer", e.type, { id: a.id, label: a.label, region: a.region });
      }
    });
    return () => {
      offA();
      offV();
    };
  }, [adapter, assistant, log]);

  const annotations = adapter.listAnnotations();

  const addLine = (t: string) => {
    if (!t.trim() || locked) return;
    update(scan, (s) => ({ dictation: [...s.dictation, t.trim()], line: "" }));
    log.push("reporting", "dictation.final", { text: t.trim() });
  };

  const inlineGenerate = async () => {
    if (locked || busy) return;
    if (live) {
      await runLive("Generate", async () => {
        const lr = await syncLiveReport();
        log.push("api", "POST /StructuredReport/Generate (inline host template, live)", {
          reportId: lr.reportId,
          measurements: annotations.length,
          dictationLines: dictation.length,
        });
        // Typed findings are sent as report items, the other typed sections in the template.
        const typed: GeneratedText = {};
        for (const id of ["indication", "technique", "impression", "recommendation"] as const) typed[id] = ownLines(form, generated, id).join("\n");
        const results = await lr.api.client.generate(lr.reportId, inlineTemplateFor(scan, typed));
        const next: Partial<Record<SectionId, string>> = {};
        for (const g of results) {
          const id = sectionForXpath(typeof g["xpath"] === "string" ? g["xpath"] : null);
          if (id && typeof g["value"] === "string" && g["value"].trim()) next[id] = g["value"];
        }
        const count = Object.keys(next).length;
        if (count === 0) return () => ({ message: { kind: "info", text: "Live Generate returned no field values for this report." } });
        return (s) => ({
          ...mergeGenerated(s.form, s.generated, next),
          message: { kind: "ok", text: "Live Generate filled the host form (" + count + " field value(s) from " + api.baseUrl + "). Text you typed is kept." },
        });
      });
      return;
    }
    log.push("api", "POST /StructuredReport/Generate (inline host template)", {
      template: "host-owned " + TEMPLATES[scan].name + " form",
      measurements: annotations.length,
      dictationLines: dictation.length,
    });
    update(scan, (s) => ({
      ...mergeGenerated(s.form, s.generated, generateForHost({ scan, form: s.form, generated: s.generated, annotations, dictation: s.dictation })),
      message: {
        kind: "ok",
        text: "Generate filled the host form from dictation + " + annotations.length + " viewer annotation(s). Text you typed is kept.",
      },
    }));
  };

  const deriveImpression = async () => {
    if (locked || busy) return;
    if (live) {
      await runLive("Derive", async () => {
        const lr = await syncLiveReport();
        log.push("api", "POST /StructuredReport/Derive (live)", { reportId: lr.reportId, kind: "impression" });
        const text = (await lr.api.client.derive(lr.reportId, "impression")).itemText.trim();
        if (!text) throw new ReportingApiError(502, "The Hartren API returned no impression text.");
        return () => ({ derived: /^\d+\.\s/.test(text) ? text : "1. " + text });
      });
      return;
    }
    log.push("api", "POST /StructuredReport/Derive", { kind: "impression" });
    update(scan, (s) => ({ derived: deriveImpressionText({ scan, form: s.form, annotations, dictation: s.dictation }), message: null }));
  };

  const uploadPrior = () => {
    assistant.requestPriorUpload("prior-report-synthetic.txt", 2048);
    update(scan, (s) => ({ uploads: [...s.uploads, "prior-report-synthetic.txt (2 KB, synthetic)"] }));
  };

  const setField = (k: SectionId, v: string) =>
    update(scan, (s) => ({ form: { ...s.form, [k]: v }, message: s.message?.kind === "error" ? null : s.message }));

  const sign = () =>
    update(scan, (s) =>
      s.form.impression.trim()
        ? // Ending the job makes sure a late Generate cannot change the signed text.
          { status: "Signed", job: null, message: { kind: "ok", text: "Host signed the report." } }
        : { message: { kind: "error", text: "Host validation: Impression is required before signing." } }
    );

  return (
    <div className="demo-page">
      <DemoHeader
        title="Headless / Custom Host"
        subtitle={
          "The host owns its own report form. Hartren contributes headless Assistant dictation plus inline Generate and Derive, fed by the viewer's measurements." +
          (live ? " Live mode: Generate and Derive call " + api.baseUrl + "." : "")
        }
      />
      <div className="split three">
        <section className="host-form" data-testid="host-form">
          <header className="reporting-header">
            <div className="reporting-title">
              <strong>Host report form ({TEMPLATES[scan].name})</strong>
              <span className={"badge status-" + status.toLowerCase()}>{status}</span>
            </div>
          </header>
          <div className="reporting-body">
            {(["indication", "technique", "findings", "impression", "recommendation"] as const).map((k) => (
              <label key={k} className="field">
                <span>{k[0].toUpperCase() + k.slice(1)}</span>
                <textarea
                  rows={k === "findings" ? 5 : 2}
                  value={form[k]}
                  readOnly={locked}
                  onChange={(e) => setField(k, e.target.value)}
                  data-testid={"host-" + k}
                />
              </label>
            ))}
            {derived && (
              <div className="alert info" data-testid="derived-impression">
                <b>Derived impression (read-only result):</b> {derived}{" "}
                {!locked && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setField("impression", derived);
                      update(scan, () => ({ derived: null }));
                    }}
                  >
                    Insert into form
                  </button>
                )}
              </div>
            )}
            {message && <div className={"alert " + message.kind}>{message.text}</div>}
          </div>
          <footer className="reporting-actions">
            {!locked ? (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    update(scan, () => ({ status: "Preliminary", message: { kind: "ok", text: "Host saved the report as Preliminary." } }))
                  }
                >
                  Prelim
                </button>
                <button
                  type="button"
                  className="btn sign"
                  data-testid="host-sign"
                  onClick={sign}
                >
                  Sign
                </button>
              </>
            ) : (
              <span className="locked-note">🔒 Signed — host form is locked.</span>
            )}
          </footer>
        </section>

        <CanvasViewer adapter={adapter} />

        <aside className={"assistant-bar" + (assistantOpen ? " open" : "")} data-testid="assistant-bar">
          <header className="reporting-header">
            <strong>Hartren Assistant (headless)</strong>
            <button
              type="button"
              className="btn small"
              onClick={() => assistant.toggle()}
              data-testid="assistant-toggle"
            >
              {assistantOpen ? "Close" : "Open"}
            </button>
          </header>
          {assistantOpen ? (
            <div className="reporting-body">
              <form
                className="dictate-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  addLine(line);
                }}
              >
                <input value={line} onChange={(e) => update(scan, () => ({ line: e.target.value }))} placeholder="Dictate…" disabled={locked} />
                <button type="submit" disabled={locked}>
                  Add
                </button>
              </form>
              <div className="chips wrap">
                {TEMPLATES[scan].dictationSamples.map((s) => (
                  <button key={s} type="button" className="chip small" onClick={() => addLine(s)} disabled={locked}>
                    + {s.length > 44 ? s.slice(0, 42) + "…" : s}
                  </button>
                ))}
              </div>
              {dictation.length > 0 && (
                <ol className="dictation-lines">
                  {dictation.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ol>
              )}
              <div className="tray">
                <div className="tray-head">Viewer annotations ({annotations.length})</div>
                <ul className="tray-list">
                  {annotations.map((a) => (
                    <li key={a.id}>
                      <button type="button" className="tray-item" onClick={() => adapter.focusMeasurement(a.id)}>
                        <span className={"dot " + a.kind} />
                        <span className="tray-text">{describeAnnotation(a)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="stack">
                <button type="button" className="btn primary" onClick={inlineGenerate} disabled={locked || busy} data-testid="inline-generate">
                  ✨ Generate (inline template)
                </button>
                <button type="button" className="btn" onClick={deriveImpression} disabled={locked || busy} data-testid="derive-impression">
                  Derive impression
                </button>
                <button type="button" className="btn" onClick={uploadPrior}>
                  📎 Upload prior (host window)
                </button>
                {uploads.map((u, i) => (
                  <span key={i} className="muted small">
                    Uploaded: {u}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <p className="muted pad">Assistant is closed. The host controls open/close and receives assistant:open / assistant:close events.</p>
          )}
        </aside>
      </div>
      <EventLogDrawer log={log} defaultOpen />
    </div>
  );
}
