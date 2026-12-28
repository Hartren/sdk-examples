import { useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import ohifConfig from "../../ohif/config/hartren.js?raw";

const MAPPING: ReadonlyArray<[string, string, string]> = [
  ["OHIF measurement events", "ViewerAdapter.subscribeMeasurements", "Measurements drawn in OHIF appear in the Reporting measurements tray."],
  ["OHIF jump to measurement", "ViewerAdapter.focusMeasurement", "Clicking a measurement in Reporting highlights it in the OHIF viewport."],
  ["OHIF side panel", "ReportingPanel layout (collapsed / docked / expanded)", "The Reporting panel lives in the OHIF right panel and follows layout commands."],
  ["FHIRcast study open / close", "Launch context + study context", "Opening a study in the viewer syncs the matching report; no PHI is passed, only study identifiers."],
  ["Assistant dictation", "Assistant panel", "Dictation streams into the report and Generate fills the structured sections."],
];

export function OhifDemo() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ohifConfig);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="demo-page">
      <DemoHeader
        title="OHIF Viewer Integration"
        subtitle="OHIF 3.13 loads the Hartren Reporting and Assistant extensions. The extension implements the same ViewerAdapter contract used by the canvas mini-viewer in the other demos."
      >
        <a className="btn primary" href="https://viewer.hartren.com" target="_blank" rel="noreferrer">
          Open live OHIF viewer ↗
        </a>
        <a className="btn" href="#/inline-react">
          Try the inline viewer demo
        </a>
      </DemoHeader>
      <div className="split">
        <section className="panel">
          <div className="tray-head">
            <span>ohif/config/hartren.js</span>
            <button type="button" className="btn small" onClick={copy} data-testid="copy-config">
              {copied ? "Copied ✓" : "Copy"}
            </button>
          </div>
          <pre className="code" data-testid="ohif-config">
            {ohifConfig}
          </pre>
          <p className="muted small">Never put a tenant PAT in browser configuration; use sign-in or host token handoff.</p>
        </section>
        <section className="panel">
          <h2>How the extension maps to Reporting</h2>
          <table className="mapping">
            <thead>
              <tr>
                <th>OHIF</th>
                <th>Hartren SDK</th>
                <th>What the user sees</th>
              </tr>
            </thead>
            <tbody>
              {MAPPING.map(([a, b, c]) => (
                <tr key={a}>
                  <td>{a}</td>
                  <td>
                    <code>{b}</code>
                  </td>
                  <td>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="alert info">
            The live OHIF viewer requires a sign-in. To see the same measurement → report → highlight loop without signing in,{" "}
            <a href="#/inline-react">launch the inline viewer demo</a>.
          </div>
        </section>
      </div>
    </div>
  );
}
