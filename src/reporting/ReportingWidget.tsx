import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SCANS, SCAN_KINDS, type ScanKind } from "../viewer/scanModel.ts";
import type { CanvasViewerAdapter } from "../viewer/mockViewerAdapter.ts";
import type { ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import {
  MockReportingApi,
  PANEL_LAYOUTS,
  ReportingApiError,
  ReportingPanelController,
  SECTIONS,
  TEMPLATES,
  describeAnnotation,
  type PanelLayout,
  type ReportSections,
  type ReportStatus,
  type SectionId,
  type ReportRecord,
} from "./mockReportingApi.ts";
import { EventLog, liveApiTrace } from "../shared/bus.ts";
import { useApiModeSnapshot } from "../shared/apiMode.tsx";
import { LiveReportingApi, type HttpTraceEntry, type ReportingApiClient } from "./liveReportingApi.ts";
import { liveConfigProblem } from "../config.ts";
import { mergeGenerated, type GeneratedText } from "./hostReport.ts";

export interface SignedReport {
  readonly reportId: string;
  /** The study the report was opened for, which may no longer be the one on screen. */
  readonly scan: ScanKind;
  readonly status: ReportStatus;
  readonly sections: ReportSections;
}

export interface ReportingWidgetProps {
  readonly adapter?: CanvasViewerAdapter | null;
  /** Annotations supplied by a host over postMessage / DOM events (iframe, web component). */
  readonly externalAnnotations?: readonly ViewerMeasurement[];
  readonly scan: ScanKind;
  /** Set when the host has no study open, or one this panel does not know: shown instead of a report. */
  readonly noStudy?: string | null;
  readonly panel?: ReportingPanelController;
  readonly log?: EventLog;
  readonly onSigned?: (report: SignedReport) => void;
  /** A report was created or opened for the current study. */
  readonly onDrafted?: (reportId: string) => void;
  /** The report content or status changed (generate, save draft, prelim). */
  readonly onUpdated?: (reportId: string) => void;
  /** Live mode needs a token (or a working sign-in) before the report can open. */
  readonly onAuthRequired?: () => void;
  /** Opening, generating or saving the report failed. */
  readonly onError?: (error: { code: string; message: string }) => void;
  readonly onHighlight?: (id: string) => void;
  readonly onRemove?: (id: string) => void;
  /** New report: the host should clear its measurements. */
  readonly onClear?: () => void;
  readonly allowTemplateChange?: boolean;
  readonly allowSign?: boolean;
  readonly readOnly?: boolean;
  /** "resume" (default) reopens the study's last report; "new" always starts a fresh report. */
  readonly sessionStartMode?: "resume" | "new";
  /** Hide the "Hartren Reporting" brand in the panel header. */
  readonly hideBrand?: boolean;
  readonly title?: string;
}

const mockApi: ReportingApiClient = new MockReportingApi();

/** One live client per API address and token, so coming back to the same settings finds its reports again. In memory only. */
const liveClients = new Map<string, { readonly api: ReportingApiClient; trace: (t: HttpTraceEntry) => void }>();

function liveClientFor(baseUrl: string, token: string, trace: (t: HttpTraceEntry) => void): ReportingApiClient {
  const key = baseUrl + "\n" + token;
  let entry = liveClients.get(key);
  if (!entry) {
    const created = { api: new LiveReportingApi({ baseUrl, token, onTrace: (t) => created.trace(t) }) as ReportingApiClient, trace };
    entry = created;
    liveClients.set(key, entry);
  }
  entry.trace = trace;
  return entry.api;
}

/** Everything the panel keeps for a report, so opening it again continues where the doctor stopped. */
interface StudyReport extends ReportRecord {
  /** The text the last Generate produced. All other text in the form is the doctor's. */
  readonly generated: GeneratedText;
  readonly dictation: readonly string[];
  /** Dictation that is typed but not added yet. */
  readonly draftLine: string;
  /** The report form in use. It can be another one than the study's own. */
  readonly template: ScanKind;
  /** The text of the last save, or null when nothing was saved yet. */
  readonly saved: ReportSections | null;
  readonly annotations: readonly ViewerMeasurement[];
  /** The report that was open before sessionStartMode "new" started this one. */
  readonly previous?: StudyReport;
}

/** Last report opened per client and study, so sessionStartMode "resume" can reopen it. In memory only. */
const lastReportByStudy = new WeakMap<ReportingApiClient, Map<ScanKind, StudyReport>>();

function rememberReport(api: ReportingApiClient, record: StudyReport) {
  let byStudy = lastReportByStudy.get(api);
  if (!byStudy) {
    byStudy = new Map();
    lastReportByStudy.set(api, byStudy);
  }
  byStudy.set(record.scan, { ...record, sections: { ...record.sections } });
}

/** Store a finished request's result, unless the study has moved on to a newer report. */
function updateRemembered(api: ReportingApiClient, result: ReportRecord, change: (r: StudyReport) => Partial<StudyReport>) {
  const remembered = lastReportByStudy.get(api)?.get(result.scan);
  if (remembered?.reportId === result.reportId) rememberReport(api, { ...remembered, ...change(remembered) });
}

const sameText = (a: ReportSections, b: ReportSections) => SECTIONS.every(({ id }) => a[id] === b[id]);

/** The study's last report, going back past reports that "new" started and nobody used. */
function lastUsedReport(report: StudyReport | undefined): StudyReport | undefined {
  let r = report;
  while (r?.previous) {
    if (r.status !== "Draft" || r.dictation.length > 0 || r.draftLine.trim() || r.template !== r.scan || !sameText(r.sections, TEMPLATES[r.scan].defaults)) break;
    r = r.previous;
  }
  return r;
}

/** The open report, with the client and study it was opened for. */
interface OpenedReport {
  readonly api: ReportingApiClient;
  readonly scan: ScanKind;
  readonly reportId: string;
  readonly previous?: StudyReport;
}

/** Event log used when the host does not pass one (iframe guest, web component). */
const fallbackLog = new EventLog();

function traceToLog(log: EventLog, shared: boolean) {
  return (t: HttpTraceEntry) => {
    const label = t.status === 0 ? "network error" : "HTTP " + t.status;
    if (shared) liveApiTrace.push("api", "LIVE " + t.method + " " + t.path.split("?")[0] + " -> " + label, {
      url: t.url,
      status: t.status,
      ms: t.ms,
      request: t.request,
      response: t.response,
    });
    log.push("api", "LIVE " + t.method + " " + t.path.split("?")[0] + " -> " + label, {
      url: t.url,
      status: t.status,
      ms: t.ms,
      request: t.request,
      response: t.response,
    });
  };
}

export function usePanel(initial: PanelLayout = "docked"): ReportingPanelController {
  const ref = useRef<ReportingPanelController | null>(null);
  if (!ref.current) ref.current = new ReportingPanelController(initial);
  const panel = ref.current;
  useSyncExternalStore(
    (cb) => panel.onLayoutChanged(cb),
    () => panel.layout
  );
  return panel;
}

export function useAdapterVersion(adapter: CanvasViewerAdapter | null | undefined): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!adapter) return;
    return adapter.subscribeDemo(() => setV((n) => n + 1));
  }, [adapter]);
  return v;
}

export function ReportingWidget(props: ReportingWidgetProps) {
  const { adapter } = props;
  const log = props.log ?? fallbackLog;
  const apiMode = useApiModeSnapshot();
  const live = apiMode.mode === "live";
  const liveProblem = live ? liveConfigProblem(apiMode) : null;
  const api = useMemo<ReportingApiClient>(() => {
    if (!live) return mockApi;
    return liveClientFor(apiMode.baseUrl, apiMode.token, traceToLog(log, props.log !== fallbackLog));
    // Another base URL or token uses another live client (its own session and reports).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, apiMode.baseUrl, apiMode.token, log]);
  useAdapterVersion(adapter);
  const ownPanel = usePanel("docked");
  const panel = props.panel ?? ownPanel;
  const layout = useSyncExternalStore(
    (cb) => panel.onLayoutChanged(cb),
    () => panel.layout
  );

  const { scan } = props;
  const [template, setTemplate] = useState<ScanKind>(scan);
  const [opened, setOpened] = useState<OpenedReport | null>(null);
  const reportId = opened?.reportId ?? "";
  const reportIdRef = useRef(reportId);
  reportIdRef.current = reportId;
  const [status, setStatus] = useState<ReportStatus>("Draft");
  const [sections, setSections] = useState<ReportSections>({ ...TEMPLATES[props.scan].defaults });
  const [generated, setGenerated] = useState<GeneratedText>({ ...TEMPLATES[props.scan].defaults });
  const [localAnnotations, setLocalAnnotations] = useState<ViewerMeasurement[]>([]);
  /** Measurements of a reopened report that the viewer no longer has: it forgets them when the study changes. */
  const [carried, setCarried] = useState<readonly ViewerMeasurement[]>([]);
  const [dictation, setDictation] = useState<string[]>([]);
  const [draftLine, setDraftLine] = useState("");
  const [saved, setSaved] = useState<ReportSections | null>(null);
  const [autoAppend, setAutoAppend] = useState(false);
  /** The running request of each report, so one study's request does not hold up another study. */
  const [busyReports, setBusyReports] = useState<Readonly<Record<string, string>>>({});
  const busy = busyReports[reportId] ?? null;
  const [error, setError] = useState<ReportingApiError | null>(null);
  const [notice, setNotice] = useState<{ readonly kind: "ok" | "info"; readonly text: string; readonly aboutSave?: boolean } | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const streamTimer = useRef<number | null>(null);

  const viewerAnnotations: readonly ViewerMeasurement[] = adapter
    ? adapter.listAnnotations()
    : (props.externalAnnotations ?? localAnnotations);
  const inViewer = (a: ViewerMeasurement) => viewerAnnotations.some((v) => v.id === a.id);
  /** All measurements of the report. */
  const annotations = [...carried.filter((a) => !inViewer(a)), ...viewerAnnotations];
  const noStudy = props.noStudy ?? null;
  const allowSign = props.allowSign !== false;
  const readOnly = props.readOnly === true;
  const sessionStartMode = props.sessionStartMode === "new" ? "new" : "resume";
  const sessionStartModeRef = useRef(sessionStartMode);
  sessionStartModeRef.current = sessionStartMode;
  const closed = status === "Signed" || readOnly;
  // Also locked while signing, so the text on screen is always the text that was sent, and until a report is open.
  const unsaved = opened !== null && status !== "Signed" && !sameText(sections, saved ?? TEMPLATES[template].defaults);
  const locked = closed || busy === "sign" || !opened;

  // A viewer that shows a carried measurement again is in charge of it, also when it is deleted there.
  useEffect(() => {
    if (carried.some(inViewer)) setCarried((list) => list.filter((a) => !inViewer(a)));
  });

  // Keep the remembered report current for a later "resume". Always under the client and study it was
  // opened for: `api` and `scan` change before the next report opens.
  useEffect(() => {
    if (!opened) return;
    // When the study changes, the viewer drops its measurements before this report closes. They still belong to it.
    const sameStudy = !noStudy && props.scan === opened.scan && (!adapter || adapter.currentScan === opened.scan);
    const before = lastReportByStudy.get(opened.api)?.get(opened.scan);
    rememberReport(opened.api, {
      reportId: opened.reportId,
      scan: opened.scan,
      previous: opened.previous,
      status,
      sections,
      generated,
      dictation,
      draftLine,
      template,
      saved,
      annotations: sameStudy ? annotations : (before?.annotations ?? []),
      updatedAt: new Date().toISOString(),
    });
  });

  // Switching sessionStartMode reopens the study: "new" starts fresh, "resume" reopens the last report that was used.
  const appliedMode = useRef(sessionStartMode);
  useEffect(() => {
    if (appliedMode.current === sessionStartMode) return;
    appliedMode.current = sessionStartMode;
    void openReport(scan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionStartMode]);

  // Ignore results of an older openReport call that finishes after a newer one started
  // (e.g. the mock report opening just before the host switches the frame to Live mode).
  const openSeq = useRef(0);

  useEffect(() => {
    if (liveProblem) props.onAuthRequired?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveProblem]);

  /** Simulated dictation belongs to the report it was started on. */
  const stopDictation = () => {
    if (streamTimer.current) window.clearInterval(streamTimer.current);
    streamTimer.current = null;
    setStreaming(false);
  };

  const openReport = useCallback(
    async (next: ScanKind, options: { readonly forceNew?: boolean } = {}) => {
      const seq = ++openSeq.current;
      // Close the previous report first, so it never shows under the next study, even if opening fails.
      setOpened(null);
      setStatus("Draft");
      setSections({ ...TEMPLATES[next].defaults });
      setGenerated({ ...TEMPLATES[next].defaults });
      setTemplate(next);
      setSaved(null);
      setDictation([]);
      setDraftLine("");
      setCarried([]);
      stopDictation();
      setError(null);
      setNotice(null);
      if (noStudy) return;
      if (liveProblem) {
        setError(new ReportingApiError(401, liveProblem + " Use Configure in the top bar."));
        return;
      }
      try {
        const last = lastUsedReport(lastReportByStudy.get(api)?.get(next));
        // "New report" always creates a fresh report, even in "resume" mode.
        const remembered = !options.forceNew && sessionStartModeRef.current === "resume" ? last : undefined;
        const r: StudyReport = remembered ?? {
          ...(await api.createReport(next)),
          generated: { ...TEMPLATES[next].defaults },
          dictation: [],
          draftLine: "",
          template: next,
          saved: null,
          annotations: [],
          previous: options.forceNew ? undefined : last,
        };
        if (seq !== openSeq.current) return;
        rememberReport(api, r);
        setOpened({ api, scan: next, reportId: r.reportId, previous: r.previous });
        setStatus(r.status);
        setSections({ ...r.sections });
        setGenerated(r.generated);
        setTemplate(r.template);
        setSaved(r.saved);
        setDictation([...r.dictation]);
        setDraftLine(r.draftLine);
        setCarried(r.annotations);
        if (r.previous && !remembered) {
          setNotice({ kind: "info", text: "New report started. The previous one is kept: choose sessionStartMode \"resume\" to open it again." });
        }
        props.onDrafted?.(r.reportId);
        log.push("reporting", "report.opened", {
          reportId: r.reportId,
          sessionStartMode: sessionStartModeRef.current,
          resumed: remembered !== undefined,
          template: TEMPLATES[r.template].name,
          api: live ? "live " + apiMode.baseUrl : "built-in mock",
        });
      } catch (err) {
        if (seq !== openSeq.current) return;
        if (err instanceof ReportingApiError) {
          setError(err);
          if (err.status === 401) props.onAuthRequired?.();
          props.onError?.({ code: "http_" + err.status, message: err.message });
          log.push("api", "HTTP " + err.status, { detail: err.detail });
        } else {
          const e = new ReportingApiError(500, err instanceof Error ? err.message : String(err));
          setError(e);
          props.onError?.({ code: "http_500", message: e.message });
        }
      }
    },
    [log, api, live, liveProblem, noStudy, apiMode.baseUrl]
  );

  useEffect(() => {
    void openReport(scan);
  }, [scan, openReport]);

  const appendFinding = (a: ViewerMeasurement) => {
    const line = describeAnnotation(a).replace(/^[MF]\d+:\s*/, "");
    const add = (text = "") => (text ? text + "\n" + line : line);
    setSections((s) => ({ ...s, findings: add(s.findings) }));
    // The panel wrote this line, not the doctor, so the next Generate may replace it with its own.
    setGenerated((g) => ({ ...g, findings: add(g.findings) }));
    log.push("reporting", "findings.autoAppend", { text: line });
  };

  // Auto-append without an adapter: a host sends whole lists, so append only what was not there before.
  // Measurements already present when a report opens are not new.
  const seenIds = useRef<Set<string>>(new Set());
  const { externalAnnotations } = props;
  useEffect(() => {
    seenIds.current = new Set(externalAnnotations?.map((a) => a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  useEffect(() => {
    for (const a of externalAnnotations ?? []) {
      if (seenIds.current.has(a.id)) continue;
      seenIds.current.add(a.id);
      if (!adapter && autoAppend && !locked && !carried.some((c) => c.id === a.id)) appendFinding(a);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalAnnotations]);

  // Viewer -> reporting events.
  useEffect(() => {
    if (!adapter) return;
    return adapter.subscribeDemo((e) => {
      if (e.type === "measurementCreated" || e.type === "findingPinned") {
        const a = e.type === "measurementCreated" ? e.measurement : e.finding;
        log.push("viewer", e.type, {
          id: a.id,
          kind: a.kind,
          label: a.label,
          region: a.region,
          slice: a.slice,
          value: a.value,
          unit: a.unit,
        });
        if (autoAppend && !locked) appendFinding(a);
      } else if (e.type === "annotationRemoved") {
        log.push("viewer", "annotationRemoved", { id: e.id });
      } else if (e.type === "highlight" && e.id) {
        setSelected(e.id);
      }
    });
  }, [adapter, log, autoAppend, locked]);

  const changeLayout = (next: PanelLayout) => {
    panel.setLayout(next);
    log.push("reporting", "panel.onLayoutChanged", { layout: next });
  };

  const highlight = (a: ViewerMeasurement) => {
    setSelected(a.id);
    if (adapter) adapter.focusMeasurement(a.id);
    props.onHighlight?.(a.id);
    log.push("reporting", "adapter.focusMeasurement", { measurementId: a.id, slice: a.image.frame });
  };

  const remove = (a: ViewerMeasurement) => {
    if (locked) return;
    setCarried((list) => list.filter((x) => x.id !== a.id));
    if (adapter) adapter.removeAnnotation(a.id);
    else setLocalAnnotations((list) => list.filter((x) => x.id !== a.id));
    props.onRemove?.(a.id);
    log.push("reporting", "measurement.removed", { id: a.id });
  };

  const addDictation = (line: string) => {
    const t = line.trim();
    if (!t || locked) return;
    setDictation((d) => [...d, t]);
    log.push("reporting", "dictation.final", { text: t });
  };

  const simulateDictation = () => {
    if (streaming || locked) return;
    const samples = TEMPLATES[template].dictationSamples;
    setStreaming(true);
    let i = 0;
    log.push("reporting", "dictation.started", { mode: "simulated" });
    streamTimer.current = window.setInterval(() => {
      const line = samples[i];
      i += 1;
      if (line) {
        setDictation((d) => [...d, line]);
        log.push("reporting", "dictation.final", { text: line });
      }
      if (i >= samples.length) {
        stopDictation();
        log.push("reporting", "dictation.stopped", {});
      }
    }, 900);
  };

  useEffect(() => () => {
    if (streamTimer.current) window.clearInterval(streamTimer.current);
  }, []);

  // Nothing is added to a report that is being signed, or can no longer be edited.
  useEffect(() => {
    if (locked && streamTimer.current) stopDictation();
  }, [locked]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusyReports((b) => ({ ...b, [reportId]: name }));
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      const show = reportIdRef.current === reportId;
      if (err instanceof ReportingApiError) {
        if (show) setError(err);
        if (err.status === 401) props.onAuthRequired?.();
        props.onError?.({ code: "http_" + err.status, message: err.message });
        log.push("api", "HTTP " + err.status, { detail: err.detail, missingFields: err.missingFields });
      } else {
        const e = new ReportingApiError(500, err instanceof Error ? err.message : String(err));
        if (show) setError(e);
        props.onError?.({ code: "http_500", message: e.message });
      }
    } finally {
      setBusyReports(({ [reportId]: _done, ...others }) => others);
    }
  };

  /** Store a request's result, and show it unless another report was opened in the meantime. */
  const applyResult = (r: ReportRecord, change: (stored: StudyReport) => Partial<StudyReport>, show: () => void) => {
    updateRemembered(api, r, change);
    if (reportIdRef.current === r.reportId) show();
  };

  const generate = () =>
    run("generate", async () => {
      log.push("api", "POST /StructuredReport/Generate", {
        reportId,
        measurements: annotations.length,
        dictationLines: dictation.length,
      });
      const r = await api.generate(reportId, annotations, dictation, { sections, generated, template });
      const empty = Object.keys(r.values).length === 0;
      // Merge into the form as it is now: the doctor may have typed while Generate was running.
      const merge = (form: ReportSections) => mergeGenerated(form, generated, r.values).form;
      applyResult(
        r,
        (stored) => ({ sections: merge(stored.sections), generated: { ...stored.generated, ...r.values } }),
        () => {
          setSections(merge);
          setGenerated((g) => ({ ...g, ...r.values }));
          setNotice(
            empty
              ? { kind: "info", text: "Generate returned no text for this report, so nothing was changed." }
              : {
                  kind: "ok",
                  text: "Report generated from " + annotations.length + " annotation(s) and " + dictation.length + " dictation line(s). Text you typed is kept.",
                }
          );
        }
      );
      log.push("api", empty ? "200 OK · no report text returned" : "200 OK · report.generated", r.values);
      if (!empty) props.onUpdated?.(reportId);
    });

  const saveDraft = () =>
    run("save", async () => {
      const r = await api.saveDraft(reportId, sections);
      applyResult(r, () => ({ status: r.status, saved: sections }), () => {
        setStatus(r.status);
        setSaved(sections);
        setNotice({ kind: "ok", text: r.status === "Preliminary" ? "Changes saved. The report is still Preliminary." : "Draft saved.", aboutSave: true });
      });
      log.push("api", "200 OK · report.saved", { reportId, status: r.status });
      props.onUpdated?.(reportId);
    });

  const prelim = () =>
    run("prelim", async () => {
      const r = await api.prelim(reportId, sections);
      applyResult(r, () => ({ status: r.status, saved: sections }), () => {
        setStatus(r.status);
        setSaved(sections);
        setNotice({ kind: "ok", text: "Report marked Preliminary.", aboutSave: true });
      });
      log.push("api", "200 OK · report.preliminary", { reportId });
      props.onUpdated?.(reportId);
    });

  const sign = () => {
    if (!allowSign || locked) return;
    run("sign", async () => {
      const r = await api.sign(reportId, sections);
      // Show the text that was signed.
      applyResult(r, () => ({ status: r.status, sections: r.sections }), () => {
        setStatus(r.status);
        setSections({ ...r.sections });
        setNotice({ kind: "ok", text: "Report signed." });
      });
      log.push("api", "200 OK · report.signed", { reportId, status: r.status });
      props.onSigned?.({ reportId, scan: r.scan, status: r.status, sections: r.sections });
    });
  };

  const newReport = () => {
    if (readOnly) return;
    if (adapter) adapter.clearAnnotations();
    else setLocalAnnotations([]);
    props.onClear?.();
    // Creates a fresh report and remembers it as the study's latest, so a later "resume" reopens it.
    void openReport(scan, { forceNew: true });
  };

  const updateSection = (id: SectionId, value: string) => setSections((s) => ({ ...s, [id]: value }));

  /** Changes the report form only. The study, its image, and text that did not come from the old form all stay. */
  const changeTemplate = (next: ScanKind) => {
    const from = TEMPLATES[template].defaults;
    const to = TEMPLATES[next].defaults;
    const swap = <T extends GeneratedText>(text: T): T => {
      const out = { ...text };
      for (const { id } of SECTIONS) if (text[id] === from[id]) out[id] = to[id];
      return out;
    };
    setTemplate(next);
    setSections(swap);
    setGenerated(swap);
    log.push("reporting", "template.changed", { template: TEMPLATES[next].name });
  };

  // A field that was filled after the error is not missing any more.
  const missing = new Set(
    error?.missingFields.filter((title) => {
      const section = SECTIONS.find((s) => s.title === title);
      return !section || !sections[section.id].trim();
    })
  );
  const errorSolved = error !== null && error.missingFields.length > 0 && missing.size === 0;

  if (layout === "collapsed") {
    return (
      <div className="reporting collapsed" data-testid="reporting-widget" data-layout="collapsed">
        <button type="button" className="collapsed-tab" onClick={() => changeLayout("docked")} data-testid="panel-open" title="Open the Reporting panel">
          <span className="collapsed-arrow" aria-hidden="true" />
          <span>Reporting</span>
          {!noStudy && <span className={"badge status-" + status.toLowerCase()}>{status}</span>}
        </button>
      </div>
    );
  }

  if (noStudy) {
    return (
      <div className={"reporting layout-" + layout} data-testid="reporting-widget" data-layout={layout}>
        <header className="reporting-header">
          <div className="reporting-title">{props.hideBrand ? null : <strong>{props.title ?? "Hartren Reporting"}</strong>}</div>
        </header>
        <div className="reporting-body">
          <p className="muted" role="status" data-testid="no-study">
            {noStudy}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={"reporting layout-" + layout} data-testid="reporting-widget" data-layout={layout}>
      <header className="reporting-header">
        <div className="reporting-title">
          {props.hideBrand ? null : <strong>{props.title ?? "Hartren Reporting"}</strong>}
          <span className={"badge status-" + status.toLowerCase()} data-testid="report-status">
            {status}
          </span>
          <span className={"badge api-" + (live ? "live" : "mock")} data-testid="api-badge" title={live ? apiMode.baseUrl : "Built-in mock reporting service"}>
            {live ? "Live API" : "Mock"}
          </span>
        </div>
        <div className="layout-switch" role="group" aria-label="ReportingPanel layout">
          {PANEL_LAYOUTS.map((l) => (
            <button
              key={l}
              type="button"
              className={"seg" + (layout === l ? " active" : "")}
              onClick={() => changeLayout(l)}
              data-testid={"layout-" + l}
            >
              {l[0].toUpperCase() + l.slice(1)}
            </button>
          ))}
          <button type="button" className="seg" onClick={() => panel.toggle()} title="panel.toggle()">
            ⇄
          </button>
        </div>
      </header>

      <div className="reporting-body">
        <div className="row">
          <label className="field inline">
            <span>Template</span>
            <select
              value={template}
              disabled={props.allowTemplateChange === false || locked || busy !== null}
              onChange={(e) => changeTemplate(e.target.value as ScanKind)}
              data-testid="template-picker"
            >
              {SCAN_KINDS.map((k) => (
                <option key={k} value={k}>
                  {TEMPLATES[k].name}
                </option>
              ))}
            </select>
          </label>
          {unsaved && (
            <span className="badge unsaved" data-testid="unsaved" title="The text on screen has changes that are not saved yet.">
              Unsaved changes
            </span>
          )}
          <span className="muted small">{reportId}</span>
        </div>
        {template !== scan && (
          <p className="muted small" data-testid="template-note">
            This template is not the usual one for the open study ({SCANS[scan].title}). Use the viewer to open another study.
          </p>
        )}

        <section className="tray" data-testid="annotation-tray">
          <div className="tray-head">
            <span>Measurements &amp; findings ({annotations.length})</span>
            <label className="toggle small">
              <input type="checkbox" checked={autoAppend} onChange={(e) => setAutoAppend(e.target.checked)} />
              Auto-append to Findings
            </label>
          </div>
          {annotations.length === 0 ? (
            <p className="muted small">Draw a caliper or drop a pin on the viewer to see it here.</p>
          ) : (
            <ul className="tray-list">
              {annotations.map((a) => (
                <li key={a.id} className={(selected === a.id ? "selected " : "") + a.kind}>
                  <button type="button" className="tray-item" onClick={() => highlight(a)} data-testid={"tray-" + a.id}>
                    <span className={"dot " + a.kind} />
                    <span className="tray-text">
                      {describeAnnotation(a)}
                      {!inViewer(a) && <span className="muted"> (from before the study was closed, no longer on the image)</span>}
                    </span>
                  </button>
                  <button type="button" className="icon-btn" onClick={() => remove(a)} disabled={locked} title="Remove" aria-label="Remove">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dictation">
          <div className="tray-head">
            <span>🎙 Assistant dictation</span>
            <button type="button" className="link" onClick={simulateDictation} disabled={streaming || locked}>
              {streaming ? "Dictating…" : "▶ Simulate dictation"}
            </button>
          </div>
          <form
            className="dictate-bar"
            onSubmit={(e) => {
              e.preventDefault();
              addDictation(draftLine);
              setDraftLine("");
            }}
          >
            <input
              value={draftLine}
              onChange={(e) => setDraftLine(e.target.value)}
              placeholder="Type dictation and press Enter"
              disabled={locked}
              data-testid="dictation-input"
            />
            <button type="submit" disabled={locked || !draftLine.trim()}>
              Add
            </button>
          </form>
          <div className="chips wrap">
            {TEMPLATES[template].dictationSamples.map((s) => (
              <button key={s} type="button" className="chip small" onClick={() => addDictation(s)} disabled={locked}>
                + {s.length > 48 ? s.slice(0, 46) + "…" : s}
              </button>
            ))}
          </div>
          {dictation.length > 0 && (
            <ol className="dictation-lines" data-testid="dictation-lines">
              {dictation.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ol>
          )}
        </section>

        <section className="sections">
          {SECTIONS.map((s) => {
            const isMissing = missing.has(s.title);
            return (
              <label key={s.id} className={"field" + (isMissing ? " missing" : "")} data-section={s.id}>
                <span>
                  {s.title}
                  {s.required && <em className="req"> *</em>}
                  {isMissing && <em className="missing-text"> required to sign</em>}
                </span>
                <textarea
                  value={sections[s.id]}
                  rows={s.id === "findings" || s.id === "impression" ? 4 : 2}
                  readOnly={locked}
                  onChange={(e) => updateSection(s.id, e.target.value)}
                  onFocus={() => log.push("reporting", "panel.focusSection", { section: s.id })}
                  data-testid={"section-" + s.id}
                />
              </label>
            );
          })}
        </section>

        {error && !errorSolved && (
          <div className="alert error" role="alert" data-testid="report-error">
            <b>HTTP {error.status}</b> {error.detail}
            {error.missingFields.length > 0 && (
              <span>
                {" "}
                missingFields: <code>{JSON.stringify([...missing])}</code>
              </span>
            )}
          </div>
        )}
        {notice && (!error || errorSolved) && !(notice.aboutSave && unsaved) && (
          <div className={"alert " + notice.kind} role="status" data-testid="report-notice">
            {notice.text}
          </div>
        )}
      </div>

      <footer className="reporting-actions">
        {!closed ? (
          <>
            <button type="button" className="btn primary" onClick={generate} disabled={busy !== null || !reportId} data-testid="btn-generate">
              {busy === "generate" ? "Generating…" : "✨ Generate Report"}
            </button>
            <button type="button" className="btn" onClick={saveDraft} disabled={busy !== null || !reportId} data-testid="btn-save">
              Save Draft
            </button>
            <button type="button" className="btn" onClick={prelim} disabled={busy !== null || !reportId} data-testid="btn-prelim">
              Prelim
            </button>
            <button
              type="button"
              className="btn sign"
              onClick={sign}
              disabled={busy !== null || !reportId || !allowSign}
              title={allowSign ? undefined : "Signing is disabled in this configuration (allowSign: false)."}
              data-testid="btn-sign"
            >
              Sign
            </button>
          </>
        ) : (
          <>
            <span className="locked-note" data-testid="locked-note">
              {status === "Signed" ? "🔒 Signed — report is locked." : "🔒 Read-only — editing is disabled."}
            </span>
            {!readOnly && (
              <button type="button" className="btn" onClick={newReport} data-testid="btn-new">
                New report
              </button>
            )}
          </>
        )}
      </footer>
    </div>
  );
}

export function scanFromStudyUid(uid: string | null | undefined): ScanKind | null {
  if (!uid) return null;
  for (const k of SCAN_KINDS) if (SCANS[k].studyInstanceUid === uid) return k;
  return null;
}

/** The message to show instead of a report for a study the demo cannot open, or null when it can. */
export function noStudyMessage(uid: string | null | undefined): string | null {
  if (scanFromStudyUid(uid)) return null;
  return uid ? "This demo does not know the open study, so there is no report to show." : "No study is open.";
}
