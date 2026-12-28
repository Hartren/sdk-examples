/**
 * Guest side of the iframe demo: the Reporting widget running inside the iframe.
 * Route: #/embed/reporting
 *
 * Speaks the @hartren/reporting embed envelope v1:
 *   frame -> host: ready { version: 1 }, report.drafted, report.updated, report.signed,
 *                  auth.required, measurement.focus, error
 *   host -> frame: context.set, measurements.changed
 * plus the demo-only demo.* messages (see embedProtocol.ts).
 */
import { useEffect, useRef, useState } from "react";
import { ReportingWidget } from "../reporting/ReportingWidget.tsx";
import { ReportingPanelController } from "../reporting/mockReportingApi.ts";
import type { ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import { studyFor } from "../viewer/mockViewerAdapter.ts";
import type { ScanKind } from "../viewer/scanModel.ts";
import { EventLog } from "../shared/bus.ts";
import {
  EMBED_VERSION,
  envelope,
  measurementsFrom,
  readEnvelope,
  type ApiConfigPayload,
  type ContextPayload,
  type MeasurementsPayload,
} from "./embedProtocol.ts";
import { apiModeStore } from "../shared/apiMode.tsx";
import { noStudyMessage, scanFromStudyUid } from "../reporting/ReportingWidget.tsx";
import { liveApiTrace, mirrorLog } from "../shared/bus.ts";

export function EmbedReporting() {
  const [scan, setScan] = useState<ScanKind>("chest-ct");
  const [noStudy, setNoStudy] = useState<string | null>(null);
  const studyUidRef = useRef<string | undefined>(undefined);
  const [annotations, setAnnotations] = useState<ViewerMeasurement[]>([]);
  const [connected, setConnected] = useState(false);
  const logRef = useRef(new EventLog());
  const [panel] = useState(() => new ReportingPanelController());

  const post = (msg: unknown) => {
    if (window.parent === window) return;
    window.parent.postMessage(msg, window.location.origin);
  };

  useEffect(() => {
    document.body.classList.add("embed-body");
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const env = readEnvelope(event, window.location.origin, "from-host");
      if (!env) return;
      // Never log the token itself (demo.api.config carries the bearer token).
      let logged: unknown = env.payload;
      if (env.type === "demo.api.config") {
        const p = (env.payload ?? {}) as Partial<ApiConfigPayload>;
        logged = { ...p, token: p.token ? "<set>" : "" };
      }
      logRef.current.push("postMessage", "← " + env.type, logged);
      if (env.type === "demo.api.config") {
        apiModeStore.apply(env.payload as ApiConfigPayload);
      } else if (env.type === "context.set") {
        // The host answers ready with context.set; from then on the frame is connected.
        setConnected(true);
        const p = env.payload as ContextPayload;
        const uid = p.study?.studyInstanceUid;
        const next = scanFromStudyUid(uid);
        if (next) setScan(next);
        setNoStudy(noStudyMessage(uid));
        // The host sends the new study's measurements next; never show the previous study's.
        if (uid !== studyUidRef.current) setAnnotations([]);
        studyUidRef.current = uid;
      } else if (env.type === "measurements.changed") {
        setAnnotations(measurementsFrom((env.payload as MeasurementsPayload).measurements));
      }
    };
    // Live API trace: the widget inside this frame publishes calls to the shared trace log;
    // forward them to the host page so its event log shows the live requests.
    const offTrace = mirrorLog(liveApiTrace, {
      push: (_source, name, detail) => post(envelope("demo.api.trace", { name, detail })),
    });
    window.addEventListener("message", onMessage);
    // The frame announces itself with ready; the host answers with context.set + measurements.changed.
    post(envelope("ready", { version: EMBED_VERSION }));
    return () => {
      window.removeEventListener("message", onMessage);
      offTrace();
      document.body.classList.remove("embed-body");
    };
  }, []);

  useEffect(() => panel.onLayoutChanged((layout) => post(envelope("demo.layout.changed", { layout }))), [panel]);

  return (
    <div className="embed-root" data-testid="embed-reporting">
      <div className={"embed-status " + (connected ? "ok" : "")}>
        {connected ? "● Connected to host" : "○ Waiting for host context…"}
      </div>
      <ReportingWidget
        scan={scan}
        noStudy={noStudy}
        externalAnnotations={annotations}
        panel={panel}
        allowTemplateChange={false}
        log={logRef.current}
        onDrafted={(reportId) => post(envelope("report.drafted", { reportId }))}
        onUpdated={(reportId) => post(envelope("report.updated", { reportId }))}
        onAuthRequired={() => post(envelope("auth.required", {}))}
        onError={(e) => post(envelope("error", e))}
        onHighlight={(id) => post(envelope("measurement.focus", { measurementId: id }))}
        onRemove={(id) => {
          setAnnotations((list) => list.filter((a) => a.id !== id));
          post(envelope("demo.measurement.remove", { measurementId: id }));
        }}
        onClear={() => {
          setAnnotations([]);
          post(envelope("demo.measurements.clear", {}));
        }}
        onSigned={(report) => {
          // The signed report's own study, not the one on screen: the host may have switched while signing.
          const { studyInstanceUid } = studyFor(report.scan);
          post(envelope("report.signed", { reportId: report.reportId, studyInstanceUid }));
        }}
      />
    </div>
  );
}
