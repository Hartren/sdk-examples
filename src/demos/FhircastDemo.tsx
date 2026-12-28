import { useEffect, useMemo, useRef, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { useApiMode } from "../shared/apiMode.tsx";
import { liveConfigProblem } from "../config.ts";
import { EventLog } from "../shared/bus.ts";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import {
  SAMPLE_STUDIES,
  applyFhircastEvent,
  buildFhircastEnvelope,
  createInitialFhircastState,
  createInitialSmartContext,
  endSubscription,
  isForOtherStudy,
  type FhircastEnvelope,
  type FhircastEventName,
  type SmartLaunchContext,
} from "../fhircast/fhircastModel.ts";
import { LiveFhircastApi, MockFhircastApi, type FhircastHub } from "../fhircast/fhircastApi.ts";

const NOT_PROVIDED = "Not provided";

interface ConnectionForm {
  readonly hubId: string;
  readonly hubUrl: string;
  readonly topic: string;
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
}

function isWebUrl(value: string): boolean {
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Why the page cannot subscribe with these values, or null when it can. Live mode may leave them all empty. */
function connectionProblem(form: ConnectionForm, mode: "mock" | "live"): string | null {
  const hubUrl = form.hubUrl.trim();
  const topic = form.topic.trim();
  if (mode === "mock" && !form.hubId.trim()) return "Enter a Hub ID.";
  if (mode === "mock" && !topic) return "Enter a Topic.";
  if (mode === "live" && !hubUrl !== !topic) return "Enter both Hub URL and Topic from your SMART launch, or leave both empty.";
  if ((mode === "mock" || hubUrl) && !isWebUrl(hubUrl)) return "Enter a valid Hub URL that starts with https:// or http://.";
  return null;
}

const expiryOf = (expiresIn: number | null) => (expiresIn === null ? null : Date.now() + expiresIn * 1000);

/** Mock mode starts with sample values. Live mode starts empty, so made-up values are never sent to the real API. */
const FORM_DEFAULTS: Record<"mock" | "live", ConnectionForm> = {
  mock: {
    hubId: "hub-pacs-demo",
    hubUrl: "https://fhircast.example.org/hub",
    topic: "topic-workstation-01",
    code: "demo-auth-code",
    codeVerifier: "demo-pkce-verifier",
    redirectUri: "https://reporting.example.org/smart/callback",
  },
  live: { hubId: "", hubUrl: "", topic: "", code: "", codeVerifier: "", redirectUri: "" },
};

/** The API does not return the patient or study of a launch, so Live mode does not show sample ones. */
function initialSmartContext(mode: "mock" | "live"): SmartLaunchContext {
  const sample = createInitialSmartContext(SAMPLE_STUDIES[0]);
  return mode === "mock" ? sample : { ...sample, iss: "", launch: "", scope: "", patientId: "", studyUid: "" };
}

export function FhircastDemo() {
  const api = useApiMode();
  const log = useMemo(() => new EventLog(), []);
  const [state, setState] = useState(createInitialFhircastState);
  const [selectedStudyIdx, setSelectedStudyIdx] = useState(0);
  // Notes are kept per study, so one patient's text is never sent for another.
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const [selectedEvent, setSelectedEvent] = useState<FhircastEnvelope | null>(null);
  const [smart, setSmart] = useState(() => initialSmartContext(api.mode));
  const [form, setForm] = useState(() => FORM_DEFAULTS[api.mode]);
  const [canDrive, setCanDrive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);

  const study = SAMPLE_STUDIES[selectedStudyIdx] ?? SAMPLE_STUDIES[0];
  const updateNote = notes[study.studyUid] ?? study.sampleNote;
  const problem = api.mode === "live" ? liveConfigProblem(api) : null;

  const client = useMemo(() => {
    if (api.mode === "live" && !problem) {
      return new LiveFhircastApi({
        baseUrl: api.baseUrl,
        token: api.token,
        onTrace: (t) => log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
      });
    }
    return new MockFhircastApi();
  }, [api.mode, api.baseUrl, api.token, problem, log]);

  // A subscription and SMART session belong to the API they were made with. Drop them when the mode, address or token changes.
  const [session, setSession] = useState({ client, mode: api.mode });
  if (client !== session.client) {
    setSession({ client, mode: api.mode });
    const hadSession = state.subscribed || state.events.length > 0 || smart.launchId !== null;
    const before = FORM_DEFAULTS[session.mode];
    const after = FORM_DEFAULTS[api.mode];
    const keepTyped = (key: keyof ConnectionForm) => (form[key] === before[key] ? after[key] : form[key]);
    setForm({
      hubId: keepTyped("hubId"),
      // After a launch, the hub URL and topic belong to the old API.
      hubUrl: smart.launchId ? after.hubUrl : keepTyped("hubUrl"),
      topic: smart.launchId ? after.topic : keepTyped("topic"),
      code: keepTyped("code"),
      codeVerifier: keepTyped("codeVerifier"),
      redirectUri: keepTyped("redirectUri"),
    });
    setState(createInitialFhircastState());
    setSmart(initialSmartContext(api.mode));
    setCanDrive(true);
    setSelectedEvent(null);
    setNotice(
      hadSession
        ? { kind: "info", text: "The API settings changed, so the subscription and SMART session were cleared. Subscribe again to continue." }
        : null
    );
  }
  // Lets a slow answer notice that the API settings have changed since it was asked.
  const currentClient = useRef(client);
  currentClient.current = client;
  const isStale = () => currentClient.current !== client;

  const editForm = (patch: Partial<ConnectionForm>) => setForm((prev) => ({ ...prev, ...patch }));

  /** Picks one of the tenant's hubs, or explains why none can be used. */
  function chooseHub(hubs: readonly FhircastHub[]): string {
    const typed = form.hubId.trim();
    if (hubs.length === 0) throw new Error("Your tenant has no FHIRcast hub set up.");
    if (typed && hubs.some((h) => h.id === typed)) return typed;
    if (!typed && hubs.length === 1) return hubs[0].id;
    const available = "Available hubs: " + hubs.map((h) => h.id).join(", ") + ".";
    throw new Error((typed ? 'Your tenant has no hub "' + typed + '".' : "Enter the Hub ID to use.") + " " + available);
  }

  // Shows the SMART session as expired when its time is over.
  const smartActive = smart.status === "redeemed" || smart.status === "refreshed";
  useEffect(() => {
    if (!smartActive || smart.expiresAt === null) return;
    // setTimeout cannot wait longer than about 24 days.
    const wait = Math.min(Math.max(smart.expiresAt - Date.now(), 0), 2 ** 31 - 1);
    const timer = setTimeout(() => setSmart((s) => ({ ...s, status: "expired" })), wait);
    return () => clearTimeout(timer);
  }, [smartActive, smart.expiresAt]);

  async function toggleSubscription() {
    if (state.subscribed) {
      setState(endSubscription);
      setSelectedEvent(null);
      setCanDrive(true);
      log.push("reporting", "fhircast:unsubscribe", { topic: state.topic });
      setNotice({ kind: "info", text: "Unsubscribed from hub topic " + state.topic + "." });
      return;
    }
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    const formProblem = connectionProblem(form, api.mode);
    if (formProblem) {
      setNotice({ kind: "error", text: formProblem });
      return;
    }
    setBusy(true);
    try {
      const settings = await client.getSettings();
      if (isStale()) return;
      if (!settings.enabled) throw new Error("FHIRcast is turned off for your tenant.");
      const launch = { launchHubUrl: form.hubUrl.trim(), launchTopic: form.topic.trim() };
      const res = await client.createSession(
        api.mode === "mock"
          ? { hubId: form.hubId.trim(), ...launch }
          : launch.launchHubUrl && launch.launchTopic
            ? launch
            : { hubId: chooseHub(settings.hubs) }
      );
      if (isStale()) return;
      setCanDrive(settings.driver);
      setState((s) => ({ ...s, subscribed: true, hubId: res.hubId, hubUrl: res.hubUrl, topic: res.topic }));
      log.push("api", "fhircast:subscribed", { mode: res.mode, topic: res.topic });
      setNotice({ kind: "ok", text: "Subscribed to " + res.topic + " (" + res.mode + " hub)." });
    } catch (e) {
      if (isStale()) return;
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function fireEvent(eventName: FhircastEventName) {
    if (!state.subscribed) {
      setNotice({ kind: "info", text: "Subscribe to a FHIRcast hub topic first." });
      return;
    }
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    if (eventName === "DiagnosticReport-update" && !updateNote.trim()) {
      setNotice({ kind: "error", text: "Write a note before sending the update." });
      return;
    }
    setBusy(true);
    try {
      const envelope = buildFhircastEnvelope({
        topic: state.topic,
        event: eventName,
        study,
        updateNote,
        contextVersionId: state.contextVersionId,
      });
      const res = await client.driveEvent({
        hubId: state.hubId,
        topic: state.topic,
        event: eventName,
        context: envelope.event.context,
        versionId: envelope.event["context.versionId"],
      });
      if (isStale()) return;
      setState((prev) => applyFhircastEvent(prev, envelope, study, res.contextVersionId));
      setSelectedEvent(envelope);
      log.push("viewer", eventName, { accession: study.accessionNumber });
      const published = "Published " + eventName + " on " + state.topic;
      setNotice(
        isForOtherStudy(state, eventName, study)
          ? { kind: "info", text: published + " for " + study.accessionNumber + ". The open study (" + state.activeStudy?.accessionNumber + ") did not change." }
          : { kind: "ok", text: published + "." }
      );
    } catch (e) {
      if (isStale()) return;
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function handleSmart(action: "redeem" | "refresh" | "end") {
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    if (action === "redeem" && !(form.code.trim() && form.codeVerifier.trim() && form.redirectUri.trim())) {
      setNotice({ kind: "error", text: "Enter the authorization code, code verifier and redirect URI from your SMART launch." });
      return;
    }
    setBusy(true);
    try {
      if (action === "redeem") {
        const res = await client.redeemSmartToken({
          hubId: form.hubId.trim(),
          code: form.code.trim(),
          codeVerifier: form.codeVerifier.trim(),
          redirectUri: form.redirectUri.trim(),
        });
        if (isStale()) return;
        setSmart((s) => ({ ...s, launchId: res.launchId, status: "redeemed", expiresAt: expiryOf(res.expiresIn), scope: res.scope ?? s.scope }));
        const { hubUrl, topic } = res;
        if (hubUrl && topic) editForm({ hubUrl, topic });
        // A launch code works only once.
        if (res.mode === "live") editForm({ code: "", codeVerifier: "" });
        log.push("api", "smart:token-redeemed", { launchId: res.launchId, mode: res.mode });
        setNotice({
          kind: "ok",
          text:
            "SMART launch token redeemed (" + res.launchId + ")." +
            (hubUrl && topic
              ? (state.subscribed ? " Unsubscribe, then subscribe again" : " Subscribe") + " to use the launch topic " + topic + "."
              : ""),
        });
      } else if (action === "refresh" && smart.launchId) {
        const res = await client.refreshSmartToken(smart.launchId);
        if (isStale()) return;
        setSmart((s) => ({ ...s, launchId: res.launchId, status: "refreshed", expiresAt: expiryOf(res.expiresIn) }));
        log.push("api", "smart:token-refreshed", { launchId: res.launchId });
        setNotice({ kind: "ok", text: "SMART session refreshed" + (res.expiresIn === null ? "." : " for " + res.expiresIn + " seconds.") });
      } else if (action === "end" && smart.launchId) {
        await client.endSmartSession(smart.launchId);
        if (isStale()) return;
        setSmart((s) => ({ ...s, status: "ended", expiresAt: null }));
        log.push("api", "smart:session-ended", { launchId: smart.launchId });
        setNotice({ kind: "info", text: "SMART session ended." });
      }
    } catch (e) {
      if (isStale()) return;
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  const selectedOpen = state.activeStudy?.studyUid === study.studyUid;
  const reportReady = selectedOpen && state.reportOpen;
  const reportHint = reportReady ? undefined : selectedOpen ? "Open the report first." : "Open this study first.";
  const displayedEnvelope = selectedEvent ?? state.events[0] ?? null;

  return (
    <div className="demo-page">
      <DemoHeader
        title="FHIRcast & SMART-on-FHIR"
        subtitle="Subscribe to a FHIRcast hub topic, synchronize ImagingStudy and DiagnosticReport context between a PACS viewer and Hartren Reporting, and inspect SMART launch handoff."
      >
        <span className={"pill " + (state.subscribed ? "ok" : "")}>
          {state.subscribed ? "Subscribed · " + state.eventCount + (state.eventCount === 1 ? " event" : " events") : "Disconnected"}
        </span>
      </DemoHeader>

      <div className="alert info">
        This page sends events and then updates its own viewer and report. It does not receive events from other apps: Hartren delivers those
        over the WebSocket <code>/ws/fhircast</code>, which this demo does not open.
        {api.mode === "live" &&
          " The hub sends the report version the same way, so updates are sent without it, and a hub that checks versions can refuse them."}
        {api.mode === "mock" && " In mock mode the hub, viewer and hospital system are simulated, and nothing leaves your browser."}
      </div>
      {notice && <div className={"alert " + notice.kind}>{notice.text}</div>}

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>1. Hub Subscription & Event Controls</h3>
          <div className="comp-form-row">
            <label>
              Hub ID
              <input
                value={state.subscribed ? state.hubId : form.hubId}
                disabled={state.subscribed}
                onChange={(e) => editForm({ hubId: e.target.value })}
              />
            </label>
            <label>
              Topic
              <input
                value={state.subscribed ? state.topic : form.topic}
                disabled={state.subscribed}
                onChange={(e) => editForm({ topic: e.target.value })}
              />
            </label>
          </div>
          <label className="comp-field">
            Hub URL
            <input
              value={state.subscribed ? state.hubUrl : form.hubUrl}
              disabled={state.subscribed}
              onChange={(e) => editForm({ hubUrl: e.target.value })}
            />
          </label>
          {api.mode === "live" && !state.subscribed && (
            <p className="muted">
              Leave Hub ID empty if your tenant has one hub. Enter Hub URL and Topic only when they come from a SMART launch.
            </p>
          )}
          <div className="comp-actions">
            <button className={"btn " + (state.subscribed ? "" : "primary")} disabled={busy} onClick={toggleSubscription}>
              {state.subscribed ? "Unsubscribe" : "Subscribe to Hub Topic"}
            </button>
          </div>

          <hr className="comp-sep" />

          <label className="comp-field">
            Study to Drive
            <select
              value={selectedStudyIdx}
              onChange={(e) => setSelectedStudyIdx(Number(e.target.value))}
            >
              {SAMPLE_STUDIES.map((s, idx) => (
                <option key={s.studyUid} value={idx}>
                  {s.accessionNumber} — {s.description} ({s.patientName})
                </option>
              ))}
            </select>
          </label>
          <label className="comp-field">
            DiagnosticReport-update Note
            <input value={updateNote} onChange={(e) => setNotes((prev) => ({ ...prev, [study.studyUid]: e.target.value }))} />
          </label>
          <div className="comp-actions">
            <button className="btn primary" disabled={busy || !state.subscribed || !canDrive} onClick={() => fireEvent("ImagingStudy-open")}>
              ImagingStudy-open
            </button>
            <button
              className="btn"
              disabled={busy || !state.activeStudy}
              title={state.activeStudy ? undefined : "Open a study first."}
              onClick={() => fireEvent("ImagingStudy-close")}
            >
              ImagingStudy-close
            </button>
          </div>
          <div className="comp-actions">
            <button
              className="btn primary"
              disabled={busy || !selectedOpen || state.reportOpen}
              title={selectedOpen ? undefined : "Open this study first."}
              onClick={() => fireEvent("DiagnosticReport-open")}
            >
              DiagnosticReport-open
            </button>
            <button className="btn" disabled={busy || !reportReady} title={reportHint} onClick={() => fireEvent("DiagnosticReport-update")}>
              DiagnosticReport-update
            </button>
            <button className="btn" disabled={busy || !reportReady} title={reportHint} onClick={() => fireEvent("DiagnosticReport-close")}>
              DiagnosticReport-close
            </button>
          </div>
          {state.subscribed && !canDrive && (
            <div className="alert info">Hartren may not send events to this hub. Ask your tenant admin to turn on the driver role.</div>
          )}
        </section>

        <section className="comp-card">
          <h3>2. SMART-on-FHIR Launch Context</h3>
          <dl className="comp-kv">
            <dt>iss</dt>
            <dd><code>{smart.iss || NOT_PROVIDED}</code></dd>
            <dt>launch</dt>
            <dd><code>{smart.launch || NOT_PROVIDED}</code></dd>
            <dt>scope</dt>
            <dd><code>{smart.scope || NOT_PROVIDED}</code></dd>
            <dt>Launch patient / study</dt>
            <dd><code>{smart.patientId || NOT_PROVIDED}</code>{smart.studyUid && <> · <code>{smart.studyUid}</code></>}</dd>
            <dt>Session</dt>
            <dd>
              <span className={"pill " + (smartActive ? "ok" : "")}>
                {smart.status}{smart.launchId ? " · " + smart.launchId : ""}
                {smartActive && smart.expiresAt !== null ? " · until " + new Date(smart.expiresAt).toLocaleTimeString() : ""}
              </span>
            </dd>
          </dl>
          <div className="comp-form-row">
            <label>
              Authorization code
              <input value={form.code} autoComplete="off" onChange={(e) => editForm({ code: e.target.value })} />
            </label>
            <label>
              Code verifier
              <input value={form.codeVerifier} autoComplete="off" onChange={(e) => editForm({ codeVerifier: e.target.value })} />
            </label>
          </div>
          <label className="comp-field">
            Redirect URI
            <input value={form.redirectUri} onChange={(e) => editForm({ redirectUri: e.target.value })} />
          </label>
          <div className="comp-actions">
            <button className="btn primary" disabled={busy} onClick={() => handleSmart("redeem")}>
              Redeem Launch Code
            </button>
            <button className="btn" disabled={busy || !smart.launchId || smart.status === "ended"} onClick={() => handleSmart("refresh")}>
              Refresh Token
            </button>
            <button className="btn" disabled={busy || !smart.launchId || smart.status === "ended"} onClick={() => handleSmart("end")}>
              End Session
            </button>
          </div>
        </section>
      </div>

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>3. Synchronized PACS Viewer & Reporting State</h3>
          <div className="comp-sync-split">
            <div className="comp-subpanel">
              <div className="comp-subhead">
                <strong>PACS / Viewer</strong>
                <span className={"pill " + (state.activeStudy ? "ok" : "")}>
                  {state.activeStudy ? "Study Open" : "Idle"}
                </span>
              </div>
              {state.activeStudy ? (
                <div className="comp-meta-list">
                  <div><strong>{state.activeStudy.description}</strong></div>
                  <div className="muted">Accession: {state.activeStudy.accessionNumber} · Modality: {state.activeStudy.modality}</div>
                  <div className="muted">Patient: {state.activeStudy.patientName}</div>
                  <div className="muted">UID: <code>{state.activeStudy.studyUid}</code></div>
                </div>
              ) : (
                <p className="muted">No active study. Subscribe and fire <code>ImagingStudy-open</code>.</p>
              )}
            </div>

            <div className="comp-subpanel">
              <div className="comp-subhead">
                <strong>Hartren Reporting</strong>
                <span className={"pill " + (state.reportStatus === "open" || state.reportStatus === "updated" ? "ok" : "")}>
                  {state.reportStatus}
                </span>
              </div>
              {state.reportFindings.length > 0 ? (
                <ul className="comp-list">
                  {state.reportFindings.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Waiting for study context synchronization.</p>
              )}
            </div>
          </div>
        </section>

        <section className="comp-card">
          <h3>4. FHIRcast Event Stream & Payload</h3>
          {state.events.length > 0 ? (
            <>
              <div className="comp-event-chips">
                {state.events.map((ev, i) => (
                  <button
                    key={ev.id}
                    className={"btn small " + (displayedEnvelope?.id === ev.id ? "primary" : "")}
                    onClick={() => setSelectedEvent(ev)}
                  >
                    {ev.event["hub.event"]} #{state.eventCount - i}
                  </button>
                ))}
              </div>
              <pre className="code comp-pre">{JSON.stringify(displayedEnvelope, null, 2)}</pre>
            </>
          ) : (
            <p className="muted">No FHIRcast events published yet.</p>
          )}
        </section>
      </div>

      <EventLogDrawer log={log} />
    </div>
  );
}
