import { useEffect, useRef, useState } from "react";
import { CanvasViewer } from "../viewer/CanvasViewer.tsx";
import { CanvasViewerAdapter, studyFor } from "../viewer/mockViewerAdapter.ts";
import { EventLogDrawer, useEventLog } from "../shared/EventLogDrawer.tsx";
import { liveApiTrace, mirrorLog } from "../shared/bus.ts";
import { useSignedReport } from "../shared/useSignedReport.ts";
import { DemoHeader } from "./DemoHeader.tsx";
import { registerHartrenReporting, type HartrenReportingElement } from "../webcomponent/hartrenReportingElement.tsx";
import { PANEL_LAYOUTS, type PanelLayout } from "../reporting/mockReportingApi.ts";

registerHartrenReporting();

interface DomLog {
  id: number;
  text: string;
}

const HOST_MARKUP = [
  '<hartren-reporting study-uid="2.25.10000000000000000000000000000011" layout="docked"></hartren-reporting>',
  '',
  '<script type="module">',
  '  const el = document.querySelector("hartren-reporting");',
  '  // viewer -> element',
  '  el.dispatchEvent(new CustomEvent("hartren:measurement", { detail: { annotations } }));',
  '  // element -> host',
  '  el.addEventListener("hartren:highlight-item", (e) => viewer.focusMeasurement(e.detail.id));',
  '  el.addEventListener("hartren:report-signed", (e) => console.log("signed", e.detail.reportId));',
  '</' + 'script>',
].join("\n");

export function WebComponentDemo() {
  const adapterRef = useRef<CanvasViewerAdapter | null>(null);
  if (!adapterRef.current) adapterRef.current = new CanvasViewerAdapter("brain-mri");
  const adapter = adapterRef.current;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const elRef = useRef<HartrenReportingElement | null>(null);
  const log = useEventLog();
  useEffect(() => mirrorLog(liveApiTrace, log), [log]);
  const [domLog, setDomLog] = useState<DomLog[]>([]);
  const [layout, setLayout] = useState<PanelLayout>("docked");
  const { signedId, onOpened, onSigned: markSigned } = useSignedReport();
  const seq = useRef(0);

  const note = (text: string) => {
    seq.current += 1;
    const id = seq.current;
    setDomLog((l) => [...l.slice(-49), { id, text }]);
  };

  // Create the custom element imperatively, as a plain HTML/JS host would.
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    const el = document.createElement("hartren-reporting");
    el.setAttribute("study-uid", studyFor(adapter.currentScan).studyInstanceUid);
    el.setAttribute("layout", "docked");
    container.appendChild(el);
    elRef.current = el;

    const onHighlight = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail.id;
      note("hartren:highlight-item " + JSON.stringify({ id }));
      log.push("dom", "hartren:highlight-item", { id });
      adapter.highlight(id);
    };
    const onRemove = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail.id;
      note("hartren:remove-item " + JSON.stringify({ id }));
      adapter.removeAnnotation(id);
    };
    const onClear = () => {
      note("hartren:clear-items {}");
      adapter.clearAnnotations();
    };
    const onDrafted = (e: Event) => {
      const { reportId } = (e as CustomEvent<{ reportId: string }>).detail;
      note("hartren:report-drafted " + JSON.stringify({ reportId }));
      onOpened(reportId);
    };
    const onSigned = (e: Event) => {
      const detail = (e as CustomEvent<{ reportId: string; status: string }>).detail;
      note("hartren:report-signed " + JSON.stringify({ reportId: detail.reportId, status: detail.status }));
      log.push("dom", "hartren:report-signed", detail);
      markSigned(detail.reportId);
    };
    const onLayout = (e: Event) => {
      const detail = (e as CustomEvent<{ layout: PanelLayout }>).detail;
      note("hartren:layout-changed " + JSON.stringify(detail));
      setLayout(detail.layout);
    };
    el.addEventListener("hartren:highlight-item", onHighlight);
    el.addEventListener("hartren:remove-item", onRemove);
    el.addEventListener("hartren:clear-items", onClear);
    el.addEventListener("hartren:report-drafted", onDrafted);
    el.addEventListener("hartren:report-signed", onSigned);
    el.addEventListener("hartren:layout-changed", onLayout);

    const pushAll = () => {
      const annotations = adapter.listAnnotations();
      el.dispatchEvent(new CustomEvent("hartren:measurement", { detail: { annotations } }));
      note("host -> hartren:measurement " + JSON.stringify({ count: annotations.length }));
    };
    const off = adapter.subscribeDemo((e) => {
      if (e.type === "studyChanged") {
        el.setAttribute("study-uid", studyFor(e.scan).studyInstanceUid);
        note('setAttribute("study-uid", "' + studyFor(e.scan).studyInstanceUid + '")');
        pushAll();
      } else if (e.type !== "highlight" && e.type !== "sliceChanged") {
        pushAll();
      }
    });
    pushAll();

    return () => {
      off();
      el.remove();
      elRef.current = null;
    };
  }, [adapter, log, onOpened, markSigned]);

  const setElLayout = (l: PanelLayout) => {
    elRef.current?.setAttribute("layout", l);
    note('setAttribute("layout", "' + l + '")');
    setLayout(l);
  };

  return (
    <div className="demo-page">
      <DemoHeader
        title="Web Component <hartren-reporting>"
        subtitle="A plain HTML/JS style host mounts the custom element beside the viewer. Input goes in through attributes and CustomEvents; output comes back as CustomEvents."
      >
        <div className="layout-switch">
          {PANEL_LAYOUTS.map((l) => (
            <button key={l} type="button" className={"seg" + (layout === l ? " active" : "")} onClick={() => setElLayout(l)}>
              layout="{l}"
            </button>
          ))}
        </div>
        {signedId && <span className="pill ok" data-testid="signed-label">Signed {signedId}</span>}
      </DemoHeader>
      <div className={"split layout-" + layout}>
        <CanvasViewer adapter={adapter} />
        <div className="wc-host" ref={hostRef} data-testid="wc-host" />
      </div>
      <div className="wire">
        <div className="tray-head">
          <span>DOM attribute &amp; CustomEvent inspector</span>
        </div>
        <ol className="wire-list">
          {domLog.map((d) => (
            <li key={d.id}>
              <code>{d.text}</code>
            </li>
          ))}
        </ol>
      </div>
      <details className="code-block">
        <summary>Host markup</summary>
        <pre>{HOST_MARKUP}</pre>
      </details>
      <EventLogDrawer log={log} />
    </div>
  );
}
