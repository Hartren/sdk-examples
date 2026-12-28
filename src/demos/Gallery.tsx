import { useApiMode } from "../shared/apiMode.tsx";

const DEMOS = [
  {
    route: "#/inline-react",
    icon: "🩻",
    title: "Inline React + Canvas Viewer",
    text: "Side-by-side canvas viewer and Reporting panel. Draw a caliper, drop pins, generate, prelim, and sign.",
    tags: ["React", "ViewerAdapter", "ReportingPanel"],
  },
  {
    route: "#/iframe",
    icon: "🖼️",
    title: "Iframe Embed + Canvas Viewer",
    text: "Reporting runs in a real iframe and syncs with the host viewer over origin-checked postMessage, with a wire inspector.",
    tags: ["iframe", "postMessage", "LaunchChannel"],
  },
  {
    route: "#/two-frame",
    icon: "🪟",
    title: "Two-Frame Embed (floating Assistant)",
    text: "Reporting and Assistant in separate iframes, joined by TwoFrameHostRelay and TwoFrameClient, with a floating Assistant you can drag over the viewer.",
    tags: ["iframe", "MessageChannel", "TwoFrameHostRelay"],
  },
  {
    route: "#/web-component",
    icon: "🧩",
    title: "Web Component <hartren-reporting>",
    text: "Plain HTML/JS host using a custom element driven by attributes and CustomEvents.",
    tags: ["Custom Elements", "no framework"],
  },
  {
    route: "#/headless",
    icon: "🧠",
    title: "Headless / Custom Host",
    text: "A host-owned report form using headless Assistant dictation plus inline Generate and Derive.",
    tags: ["headless", "inline template", "Derive"],
  },
  {
    route: "#/server-derive",
    icon: "⚙️",
    title: "Server-Only Derive",
    text: "Pick a case or paste dictation, derive an impression, recommendation, or friendly summary, and inspect every HTTP call.",
    tags: ["backend", "Derive"],
  },
  {
    route: "#/ohif",
    icon: "🔬",
    title: "OHIF Viewer Integration",
    text: "OHIF configuration, how the extension maps to ReportingPanel and FHIRcast, and a link to the live OHIF viewer.",
    tags: ["OHIF", "FHIRcast"],
  },
  {
    route: "#/template-builder",
    icon: "📝",
    title: "Template Builder & Authoring",
    text: "Author structured report templates: sections, fields, defaults, and required-to-sign rules, with a live report preview and JSON export.",
    tags: ["Template authoring", "Required to sign", "JSON"],
  },
  {
    route: "#/fhircast",
    icon: "🔄",
    title: "FHIRcast & SMART-on-FHIR",
    text: "Subscribe to a FHIRcast hub topic, fire ImagingStudy-open / close and DiagnosticReport-update events, and inspect SMART launch handoff.",
    tags: ["FHIRcast", "SMART-on-FHIR", "Context sync"],
  },
  {
    route: "#/hl7-orders",
    icon: "🏥",
    title: "HL7 v2 & Orders Loop",
    text: "Parse an inbound ORM^O01 order into worklist context, sign a radiology report, emit an outbound ORU^R01, and inspect RIS ACK/NACK responses.",
    tags: ["HL7 v2", "ORM^O01", "ORU^R01"],
  },
  {
    route: "#/assistant",
    icon: "🎙️",
    title: "Assistant & Audio Transcription",
    text: "Stream voice dictation chunks, transcribe audio files, ask Assistant with typed commands and clinical questions, and insert findings into a report.",
    tags: ["Assistant", "Transcription", "Clinical Q&A"],
  },
  {
    route: "#/document-export",
    icon: "📄",
    title: "Document & Export",
    text: "Switch a finalized structured report between Structured JSON, FHIR R4 DiagnosticReport, and a Printable Clinical Document, plus extract text from prior documents.",
    tags: ["FHIR R4", "DiagnosticReport", "Export"],
  },
  {
    route: "#/dicom-sr-export",
    icon: "💾",
    title: "DICOM SR Export (TID 1500)",
    text: "Export a report as a TID 1500 DICOM SR .dcm file with measurements, finding-measurement links and report text, preview the SR content tree, and try STOW-RS write-back settings.",
    tags: ["DICOM SR", "TID 1500", "STOW-RS"],
  },
  {
    route: "#/dicom-sr-import",
    icon: "📥",
    title: "DICOM SR Import (TID 1500 & TID 2000)",
    text: "Upload a .dcm Structured Report or load a synthetic sample, review and accept imported measurements into Report Data, and send TID 2000 Basic Text SR text to Prior reports.",
    tags: ["DICOM SR", "TID 1500", "TID 2000"],
  },
  {
    route: "#/dicom-sr-finding-links",
    icon: "🔗",
    title: "Finding-Measurement Links",
    text: "See measurements stay linked to report findings through draft generation and DICOM SR export, and confirm, reject, or edit links.",
    tags: ["Finding links", "Generate", "DICOM SR"],
  },
  {
    route: "#/external-image-ai",
    icon: "🧪",
    title: "External Image-AI",
    text: "Load synthetic external image-AI candidates from DICOM SR TID 1500 or External AI JSON, compare them with the prior study, accept, edit, or reject each one before Generate, and export the reviewer audit as JSON or CSV.",
    tags: ["External AI", "DICOM SR", "Prior comparison", "Review audit"],
  },
];

export function Gallery() {
  const api = useApiMode();
  return (
    <div className="gallery">
      <section className="hero">
        <p className="eyebrow">Hartren SDK</p>
        <h1>Reporting and Assistant demos</h1>
        <p className="lead">
          Every demo runs in your browser. Draw a measurement on the synthetic scan and watch the reporting widget pick it up,
          then generate, prelim, and sign the report. You can also author your own report templates in the Template
          Builder. All images and identifiers are synthetic — no PHI.
        </p>
        <p className="muted small">
          Mode: <b>{api.mode === "mock" ? "Built-in mock (no login needed)" : "Live Hartren API"}</b> · Hartren is HIPAA compliant.
        </p>
      </section>
      <section className="cards" data-testid="demo-cards">
        {DEMOS.map((d) => (
          <a key={d.route} className="card" href={d.route} data-testid={"card-" + d.route.slice(2)}>
            <div className="card-icon">{d.icon}</div>
            <h2>{d.title}</h2>
            <p>{d.text}</p>
            <div className="chips wrap">
              {d.tags.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
            <span className="launch">Launch Demo →</span>
          </a>
        ))}
      </section>
    </div>
  );
}
