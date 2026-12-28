import { useEffect, useRef, useState } from "react";
import { CanvasViewer } from "../viewer/CanvasViewer.tsx";
import { CanvasViewerAdapter } from "../viewer/mockViewerAdapter.ts";
import { ReportingWidget, usePanel } from "../reporting/ReportingWidget.tsx";
import { EventLogDrawer, useEventLog } from "../shared/EventLogDrawer.tsx";
import { DemoHeader } from "./DemoHeader.tsx";

export function InlineReactDemo() {
  const adapterRef = useRef<CanvasViewerAdapter | null>(null);
  if (!adapterRef.current) adapterRef.current = new CanvasViewerAdapter("chest-ct");
  const adapter = adapterRef.current;
  const panel = usePanel("docked");
  const log = useEventLog();
  const [scan, setScan] = useState(adapter.currentScan);
  const [sessionStartMode, setSessionStartMode] = useState<"resume" | "new">("resume");
  const [allowSign, setAllowSign] = useState(true);
  const [readOnly, setReadOnly] = useState(false);
  const [hideBrand, setHideBrand] = useState(false);
  const [showConfig, setShowConfig] = useState(false);

  useEffect(() => {
    log.push("host", "adapter.mounted", { adapter: adapter.id, study: adapter.currentScan });
    return adapter.subscribeDemo((e) => {
      if (e.type === "studyChanged") {
        setScan(e.scan);
        log.push("viewer", "studyChanged", { scan: e.scan });
      }
      if (e.type === "highlight") log.push("viewer", "highlight", { id: e.id });
    });
  }, [adapter, log]);

  const layout = panel.layout;
  const configSnippet = JSON.stringify(
    {
      baseUrl: "https://api.hartren.com/api",
      sessionStartMode,
      allowSign,
      readOnly,
      hideBrand,
    },
    null,
    2
  );

  return (
    <div className="demo-page">
      <DemoHeader
        title="Inline React + Canvas Viewer"
        subtitle="The Reporting panel is mounted directly in a React host, side by side with the viewer adapter."
      />
      <div className="config-bar" role="group" aria-label="Panel options">
        <strong>Panel options</strong>
        <label className="config-select">
          <span>sessionStartMode</span>
          <select value={sessionStartMode} onChange={(e) => setSessionStartMode(e.target.value as "resume" | "new")}>
            <option value="resume">resume</option>
            <option value="new">new</option>
          </select>
        </label>
        <label className="config-check">
          <input type="checkbox" checked={allowSign} onChange={(e) => setAllowSign(e.target.checked)} />
          allowSign
        </label>
        <label className="config-check">
          <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
          readOnly
        </label>
        <label className="config-check">
          <input type="checkbox" checked={hideBrand} onChange={(e) => setHideBrand(e.target.checked)} />
          hideBrand
        </label>
        <button type="button" className="btn small" aria-expanded={showConfig} onClick={() => setShowConfig((v) => !v)}>
          {showConfig ? "Hide appConfig" : "Show appConfig"}
        </button>
        {showConfig && <pre className="code">{configSnippet}</pre>}
      </div>
      <div className={"split layout-" + layout}>
        <CanvasViewer adapter={adapter} />
        <ReportingWidget
          adapter={adapter}
          scan={scan}
          panel={panel}
          log={log}
          allowSign={allowSign}
          readOnly={readOnly}
          sessionStartMode={sessionStartMode}
          hideBrand={hideBrand}
        />
      </div>
      <EventLogDrawer log={log} defaultOpen />
    </div>
  );
}
