import { useCallback, useEffect, useRef, useState } from "react";
import { CanvasViewer } from "../viewer/CanvasViewer.tsx";
import { CanvasViewerAdapter, studyFor } from "../viewer/mockViewerAdapter.ts";
import { EventLogDrawer, useEventLog } from "../shared/EventLogDrawer.tsx";
import { safeJson } from "../shared/bus.ts";
import { DemoHeader } from "./DemoHeader.tsx";
import { apiModeStore, useApiModeSnapshot } from "../shared/apiMode.tsx";
import { liveSignIn } from "../shared/liveSignInApp.tsx";
import { useSignedReport } from "../shared/useSignedReport.ts";
import type { PanelLayout } from "../reporting/mockReportingApi.ts";
import { envelope, readEnvelope, type ApiConfigPayload, type EmbedEnvelope } from "./embedProtocol.ts";

interface WireEntry {
  readonly id: number;
  readonly dir: "host → frame" | "frame → host";
  readonly env: EmbedEnvelope;
  readonly at: Date;
}

export function IframeDemo() {
  const adapterRef = useRef<CanvasViewerAdapter | null>(null);
  if (!adapterRef.current) adapterRef.current = new CanvasViewerAdapter("chest-ct");
  const adapter = adapterRef.current;
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const log = useEventLog();
  const [wire, setWire] = useState<WireEntry[]>([]);
  const [connected, setConnected] = useState(false);
  const [layout, setLayout] = useState<PanelLayout>("docked");
  const { signedId, onOpened, onSigned } = useSignedReport();
  const seq = useRef(0);
  const connectedRef = useRef(false);

  const record = (dir: WireEntry["dir"], env: EmbedEnvelope) => {
    seq.current += 1;
    const entry = { id: seq.current, dir, env, at: new Date() };
    setWire((w) => [...w.slice(-99), entry]);
  };

  const send = useCallback(
    (env: EmbedEnvelope) => {
      const win = frameRef.current?.contentWindow;
      if (!win) return;
      win.postMessage(env, window.location.origin);
      record("host → frame", env);
      log.push("postMessage", "→ " + env.type, env.payload);
    },
    [log]
  );

  const sendContext = useCallback(() => {
    send(envelope("context.set", { study: studyFor(adapter.currentScan), templateId: adapter.currentScan }));
    send(envelope("measurements.changed", { measurements: adapter.listAnnotations() }));
  }, [adapter, send]);

  // Demo-only: mirror the top-bar API mode into the embedded frame (same origin, in memory only).
  const sendApiConfig = useCallback(() => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    const { mode, baseUrl, token } = apiModeStore.get();
    const payload: ApiConfigPayload = { mode, baseUrl, token };
    win.postMessage(envelope("demo.api.config", payload), window.location.origin);
    // Never log the token itself.
    log.push("postMessage", "→ demo.api.config", { mode, baseUrl, token: token ? "<set>" : "" });
  }, [log]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const env = readEnvelope(event, window.location.origin, "from-frame");
      if (!env) return;
      // Live API trace messages are shown as API entries below, not as wire messages.
      if (env.type !== "demo.api.trace") {
        record("frame → host", env);
        log.push("postMessage", "← " + env.type, env.payload);
      }
      if (env.type === "ready") {
        // The frame is ready (first load or reload): send the API mode, study context and measurements.
        connectedRef.current = true;
        setConnected(true);
        setLayout("docked");
        sendApiConfig();
        sendContext();
      } else if (env.type === "demo.layout.changed") {
        setLayout((env.payload as { layout: PanelLayout }).layout);
      } else if (env.type === "demo.measurement.remove") {
        adapter.removeAnnotation((env.payload as { measurementId: string }).measurementId);
      } else if (env.type === "demo.measurements.clear") {
        adapter.clearAnnotations();
      } else if (env.type === "report.drafted") {
        onOpened((env.payload as { reportId: string }).reportId);
      } else if (env.type === "measurement.focus") {
        adapter.highlight((env.payload as { measurementId: string }).measurementId);
      } else if (env.type === "demo.api.trace") {
        const t = env.payload as { name: string; detail?: unknown };
        log.push("api", t.name, t.detail);
      } else if (env.type === "report.signed") {
        onSigned((env.payload as { reportId: string }).reportId);
      } else if (env.type === "auth.required") {
        log.push("reporting", "auth.required", { hint: "Enter a bearer token in the top-bar Configure dialog." });
        // The embedded frame got a 401: refresh the signed-in session once, or show "Session expired".
        const current = apiModeStore.get().token;
        if (current && liveSignIn.ownsToken(current)) void liveSignIn.noteUnauthorized(current);
      } else if (env.type === "error") {
        const e = env.payload as { code: string; message: string };
        log.push("reporting", "error " + e.code, { message: e.message });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [adapter, log, send, sendApiConfig, sendContext, onOpened, onSigned]);

  useEffect(() => {
    return adapter.subscribeDemo((e) => {
      if (!connectedRef.current) return;
      if (e.type === "studyChanged") {
        sendContext();
      } else if (
        e.type === "measurementCreated" ||
        e.type === "findingPinned" ||
        e.type === "annotationRemoved" ||
        e.type === "annotationsCleared"
      ) {
        send(envelope("measurements.changed", { measurements: adapter.listAnnotations() }));
      }
    });
  }, [adapter, send, sendContext]);

  // Top-bar changes after the frame connected; "ready" sends the current mode before that.
  const apiMode = useApiModeSnapshot();
  useEffect(() => {
    if (connectedRef.current) sendApiConfig();
  }, [apiMode.mode, apiMode.baseUrl, apiMode.token, sendApiConfig]);

  const src = window.location.pathname + window.location.search + "#/embed/reporting";

  return (
    <div className="demo-page">
      <DemoHeader
        title="Iframe Embed + Canvas Viewer"
        subtitle="The host page owns the viewer; Hartren Reporting runs in a real iframe and talks to the host over origin-checked postMessage."
      >
        <nav className="layout-switch" aria-label="Iframe embed examples">
          <a className="seg active" href="#/iframe" aria-current="page" data-testid="tab-single-frame">
            Single frame
          </a>
          <a className="seg" href="#/two-frame" data-testid="tab-two-frame">
            Two frames
          </a>
        </nav>
        <span className={"pill " + (connected ? "ok" : "")} data-testid="iframe-status">
          {connected ? "● Frame connected" : "○ Connecting…"}
        </span>
        {signedId && <span className="pill ok" data-testid="signed-label">Signed {signedId}</span>}
      </DemoHeader>
      <div className={"split layout-" + layout}>
        <CanvasViewer adapter={adapter} />
        <div className="frame-wrap">
          <div className="frame-chrome">
            <span className="muted small">iframe src="{src}"</span>
          </div>
          <iframe ref={frameRef} src={src} title="Hartren Reporting" className="reporting-frame" data-testid="reporting-iframe" />
        </div>
      </div>
      <div className="wire" data-testid="wire-inspector">
        <div className="tray-head">
          <span>postMessage wire inspector ({wire.length})</span>
          <button type="button" className="link" onClick={() => setWire([])}>
            Clear
          </button>
        </div>
        <ol className="wire-list">
          {wire.length === 0 && <li className="muted">Waiting for the frame handshake…</li>}
          {wire.map((w) => (
            <li key={w.id}>
              <time>{w.at.toLocaleTimeString()}</time>
              <span className={"dir " + (w.dir.startsWith("host") ? "out" : "in")}>{w.dir}</span>
              <span className="ev-name">{w.env.type}</span>
              <code>{safeJson(w.env.payload, 300)}</code>
            </li>
          ))}
        </ol>
      </div>
      <EventLogDrawer log={log} />
    </div>
  );
}
