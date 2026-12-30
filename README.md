# Hartren SDK Examples

The Hartren SDK lets engineering teams embed AI-assisted radiology **Reporting** (structured findings, impressions and recommendations, dictation, and the Draft → Preliminary → Signed report lifecycle) and **Assistant** (voice or text dictation and measurement capture) into any DICOM viewer, web app, or backend. It is not tied to one UI framework: you can mount it as a React component, an iframe, a web component, a headless API behind your own UI, or call it from your server. Teams can also author their own structured report templates. This repository contains interactive, browser-based demos of each of those integration patterns, so you can see what the SDK does before writing any code.

Hartren is **HIPAA compliant**. Every image and identifier in these demos is synthetic (no PHI).

> **About the widget in these demos:** the interactive Reporting widget you see here is a simplified stand-in written for this repository, so the demos run in the browser with a built-in mock and no install. It follows the same API routes and embed envelope as the real SDK, but it is not the SDK itself. For production integrations, use the Hartren SDK packages: [`@hartren/reporting-ui`](https://www.npmjs.com/package/@hartren/reporting-ui) (the React Reporting panel and Template Builder), [`@hartren/reporting`](https://www.npmjs.com/package/@hartren/reporting) (API client, viewer adapter contract, embed envelope), [`@hartren/auth`](https://www.npmjs.com/package/@hartren/auth) (sign-in and frame token handoff), and [`@hartren/assistant-js`](https://www.npmjs.com/package/@hartren/assistant-js) (Assistant dictation). See [docs.hartren.com](https://docs.hartren.com) for install and setup.

![Inline React demo: a chest CT viewer with a caliper measurement next to the Hartren Reporting panel, with the measurement in the findings tray and a generated, preliminary report](docs/screenshots/02-inline-viewer.png)

*Inline React demo: a caliper drawn on the synthetic chest CT (M1, 20.2 mm) and a pinned finding (F1) appear in the Reporting tray, Assistant dictation is added, and Generate fills Findings, Impression and Recommendation. The report is marked Preliminary.*

## Try the demos live

Every demo is hosted at **[https://examples.hartren.com](https://examples.hartren.com)** and runs in your browser with the built-in mock, so you need no install, login, or API key. Each demo has a deep link, and adding `&embed=1` opens it without the top bar (the layout used when the demo is embedded in a docs page).

| Demo | Live demo | Embed URL |
| --- | --- | --- |
| Gallery (all demos) | [https://examples.hartren.com](https://examples.hartren.com) | [https://examples.hartren.com/?embed=1](https://examples.hartren.com/?embed=1) |
| Inline React | [https://examples.hartren.com/?example=inline-react](https://examples.hartren.com/?example=inline-react) | [https://examples.hartren.com/?example=inline-react&embed=1](https://examples.hartren.com/?example=inline-react&embed=1) |
| Iframe embed | [https://examples.hartren.com/?example=iframe](https://examples.hartren.com/?example=iframe) | [https://examples.hartren.com/?example=iframe&embed=1](https://examples.hartren.com/?example=iframe&embed=1) |
| Two-frame embed | [https://examples.hartren.com/?example=two-frame](https://examples.hartren.com/?example=two-frame) | [https://examples.hartren.com/?example=two-frame&embed=1](https://examples.hartren.com/?example=two-frame&embed=1) |
| Web Component | [https://examples.hartren.com/?example=web-component](https://examples.hartren.com/?example=web-component) | [https://examples.hartren.com/?example=web-component&embed=1](https://examples.hartren.com/?example=web-component&embed=1) |
| Headless host | [https://examples.hartren.com/?example=headless](https://examples.hartren.com/?example=headless) | [https://examples.hartren.com/?example=headless&embed=1](https://examples.hartren.com/?example=headless&embed=1) |
| Server-only Derive (browser demo) | [https://examples.hartren.com/?example=server-derive](https://examples.hartren.com/?example=server-derive) | [https://examples.hartren.com/?example=server-derive&embed=1](https://examples.hartren.com/?example=server-derive&embed=1) |
| OHIF Viewer integration | [https://examples.hartren.com/?example=ohif](https://examples.hartren.com/?example=ohif) | [https://examples.hartren.com/?example=ohif&embed=1](https://examples.hartren.com/?example=ohif&embed=1) |
| Template Builder & Authoring | [https://examples.hartren.com/?example=template-builder](https://examples.hartren.com/?example=template-builder) | [https://examples.hartren.com/?example=template-builder&embed=1](https://examples.hartren.com/?example=template-builder&embed=1) |
| FHIRcast & SMART-on-FHIR | [https://examples.hartren.com/?example=fhircast](https://examples.hartren.com/?example=fhircast) | [https://examples.hartren.com/?example=fhircast&embed=1](https://examples.hartren.com/?example=fhircast&embed=1) |
| HL7 v2 & Orders Loop | [https://examples.hartren.com/?example=hl7-orders](https://examples.hartren.com/?example=hl7-orders) | [https://examples.hartren.com/?example=hl7-orders&embed=1](https://examples.hartren.com/?example=hl7-orders&embed=1) |
| Assistant & Audio Transcription | [https://examples.hartren.com/?example=assistant](https://examples.hartren.com/?example=assistant) | [https://examples.hartren.com/?example=assistant&embed=1](https://examples.hartren.com/?example=assistant&embed=1) |
| Document & Export | [https://examples.hartren.com/?example=document-export](https://examples.hartren.com/?example=document-export) | [https://examples.hartren.com/?example=document-export&embed=1](https://examples.hartren.com/?example=document-export&embed=1) |
| DICOM SR Export (TID 1500) | [https://examples.hartren.com/?example=dicom-sr-export](https://examples.hartren.com/?example=dicom-sr-export) | [https://examples.hartren.com/?example=dicom-sr-export&embed=1](https://examples.hartren.com/?example=dicom-sr-export&embed=1) |
| DICOM SR Import (TID 1500 & TID 2000) | [https://examples.hartren.com/?example=dicom-sr-import](https://examples.hartren.com/?example=dicom-sr-import) | [https://examples.hartren.com/?example=dicom-sr-import&embed=1](https://examples.hartren.com/?example=dicom-sr-import&embed=1) |
| Finding-Measurement Links | [https://examples.hartren.com/?example=dicom-sr-finding-links](https://examples.hartren.com/?example=dicom-sr-finding-links) | [https://examples.hartren.com/?example=dicom-sr-finding-links&embed=1](https://examples.hartren.com/?example=dicom-sr-finding-links&embed=1) |
| External Image-AI | [https://examples.hartren.com/?example=external-image-ai](https://examples.hartren.com/?example=external-image-ai) | [https://examples.hartren.com/?example=external-image-ai&embed=1](https://examples.hartren.com/?example=external-image-ai&embed=1) |

The older hash routes (for example `#/fhircast`) still work locally and on the hosted site.

## Theming and custom branding

[theming-branding/index.html](./theming-branding/index.html) is a standalone page that loads the real reporting element from the published package and switches theme dark or light, theme-tokens through the element property, brand-logo with brand-name, a slotted brand child, and hide-brand. It needs a package version that includes theming and branding. Point base-url at your API. If the reports list appears, choose New report to open a report, where the brand block is shown.

Serve the folder and open the page, for example:

```bash
npx serve theming-branding
```

## The big picture

![Diagram: your viewer or web app connects to the Hartren SDK (Reporting UI, iframe embed, web component, headless, server API), which talks to the Hartren API for Reporting and Assistant](docs/screenshots/00-architecture.png)

Your viewer tells Hartren about the study and the measurements the radiologist draws. Hartren Reporting and Assistant turn measurements and dictation into a structured report, and send highlight requests back so clicking a measurement in the report jumps to it on the image.

The demo gallery in this repo:

![Demo gallery with fifteen cards covering Reporting embeds, Server-only Derive, OHIF, Template Builder, FHIRcast & SMART-on-FHIR, HL7 v2 & Orders, Assistant & Audio Transcription, Document & Export, and DICOM SR export, import and finding links](docs/screenshots/01-gallery.png)

## Documentation component map

Every component in `docs.hartren.com` maps 1-to-1 to a runnable demo in this repository:

| Docs component / API group | Interactive demo | Route |
| --- | --- | --- |
| Reporting Widget & Embed (`StructuredReport`, `Embed`) | Inline React, Iframe, Two-frame embed, Web Component, Headless | `#/inline-react`, `#/iframe`, `#/two-frame`, `#/web-component`, `#/headless` |
| Viewer Adapter & Launch Context | Canvas mini-viewer & OHIF Viewer integration | `#/inline-react`, `#/ohif` |
| Auth & Session Tokens (`Token`, `SessionToken`, `OAuth`, `Jwks`) | Server-Only Derive & Live Hartren API mode | `#/server-derive` |
| Templates & Commands (`StructuredReportTemplate`, `TemplateCommand`, `TemplateDefaults`) | Template Builder & Authoring | `#/template-builder` |
| FHIRcast & SMART-on-FHIR (`Fhircast`, `FhircastSmart`) | FHIRcast & SMART-on-FHIR | `#/fhircast` |
| HL7 v2 & Orders (`Orders`) | HL7 v2 & Orders Loop | `#/hl7-orders` |
| Assistant & Audio Transcription (`Assistant`, `AudioTranscription`) | Assistant & Audio Transcription | `#/assistant` |
| Document & Export (`Document`, `StructuredReport`) | Document & Export | `#/document-export` |
| DICOM SR (`StructuredReport/DicomSr`, browser SR parser) | DICOM SR Export, DICOM SR Import, Finding-Measurement Links | `#/dicom-sr-export`, `#/dicom-sr-import`, `#/dicom-sr-finding-links` |
| External image-AI intake | External Image-AI | `#/external-image-ai` |

## Interactive demos

### 1. Inline React

![Inline React demo with the report signed and locked](docs/screenshots/03-inline-signed.png)

The Reporting widget is mounted directly in your React app, side by side with your viewer. Draw a caliper or drop a pin on the CT and it appears in the live measurements and findings tray; Generate fills the structured sections from the measurements and dictation, then Prelim and Sign move the report to Preliminary and Signed (a signed report is locked).

```tsx
import { ReportCreator, ReportingPanel } from "@hartren/reporting-ui";
import "@hartren/reporting-ui/style.css";

const panel = new ReportingPanel({ initialLayout: "docked" });
const report = new ReportCreator();
report.init({ appConfig: { baseUrl, allowSign: true, sessionStartMode: "resume" }, assistantAgent, getAccessToken, panel });

// Render beside your viewer; measurements flow in through your ViewerAdapter
<aside>{layout !== "collapsed" && <report.UI height="100%" />}</aside>
```

See [`inline-react/`](./inline-react) and [try the Inline React demo live](https://examples.hartren.com/?example=inline-react).

### 2. Iframe embed (`postMessage`)

![Iframe demo: the host viewer on the left, Hartren Reporting inside an iframe on the right, and the postMessage wire inspector below showing the handshake and measurement messages](docs/screenshots/04-iframe.png)

Hartren Reporting runs inside an `<iframe>` owned by your page, which suits non-React or legacy web viewers. The host and the frame talk over an origin-checked `postMessage` handshake; the wire inspector at the bottom shows each message, using the `@hartren/reporting` embed envelope v1 (`source: "hartren-reporting"`, `version: 1`). The frame announces itself with `ready`, the host answers with `context.set` and `measurements.changed`, and the frame reports back with `report.drafted`, `report.updated`, `report.signed`, `auth.required`, `measurement.focus`, and `error`.

```html
<iframe id="reporting" src="https://reporting.example.hartren.com/embed/reporting" allow="microphone"></iframe>
<script>
  const frame = document.getElementById("reporting");
  const frameOrigin = "https://reporting.example.hartren.com";
  window.addEventListener("message", (event) => {
    if (event.origin !== frameOrigin || event.source !== frame.contentWindow) return;
    const msg = event.data;
    if (!msg || msg.source !== "hartren-reporting" || msg.version !== 1) return;
    if (msg.type === "ready") {
      // Send the study once the frame is ready
      frame.contentWindow.postMessage(
        { source: "hartren-reporting", version: 1, type: "context.set", payload: { study } },
        frameOrigin
      );
    } else if (msg.type === "report.signed") {
      console.log("signed", msg.payload.reportId);
    }
  });
</script>
```

`allow="microphone"` lets the frame use the microphone for dictation. If your site sends a `Permissions-Policy` header, it must allow the microphone for the frame's origin too.

The frame also needs a user token. The host page passes it with `@hartren/auth`: see [Sign the frame in](./iframe/README.md#sign-the-frame-in).

See [`iframe/`](./iframe) and [try the Iframe demo live](https://examples.hartren.com/?example=iframe).

#### Two-frame embed (floating Assistant)

To let the Assistant float and drag outside the Reporting iframe, mount `surface=reporting` and `surface=assistant` in separate iframes. The host page connects them with `TwoFrameHostRelay`, and each frame joins with `TwoFrameClient`, both from `@hartren/reporting-ui`. The relay checks the origin and the source window of every message, brokers a direct `MessageChannel` between the frames (falling back to relaying through the host), and `createDragShield` keeps the iframes from swallowing pointer moves while the Assistant is dragged. Both frames receive the same short-lived user token from the host, which accepts token requests only from windows that pass `relay.isAllowedSource`.

Each surface is isolated in its own document, and the floating Assistant is not clipped by the Reporting iframe. The example lets you drag the Assistant over the viewer, call Reporting tools from the Assistant, close, reopen, and reload either frame, and switch between the direct channel and the host relay.

See [`two-frame/`](./two-frame) and [try the Two-frame demo live](https://examples.hartren.com/?example=two-frame).

### 3. Web Component (`<hartren-reporting>`)

![Web Component demo: a brain MRI with a caliper next to the <hartren-reporting> custom element showing a generated report, with the DOM attribute and CustomEvent inspector below](docs/screenshots/05-web-component.png)

One HTML custom element renders Hartren Reporting, so it works in Angular, Vue, Svelte, or plain HTML. There are two versions in this repository, and they use the same tag name:

- **[`web-component/hartren-reporting-element.js`](./web-component/hartren-reporting-element.js)** is the file to start from in your own page. It wraps the Reporting iframe: set `src` to the frame address, send the study with `setStudy()`, and listen for the frame's messages as DOM events named `hartren:` plus the message type, such as `hartren:ready` and `hartren:report.signed`. It does not send measurements or sign the frame in.
- **The hosted demo** uses its own element, written for this repository. It draws the stand-in widget in a shadow DOM and takes measurements as `CustomEvent`s, so its attributes and event names are different.

```html
<hartren-reporting
  id="reporting"
  src="https://reporting.example.hartren.com/embed/reporting"
  style="display: block; height: 100vh"
></hartren-reporting>
<script type="module">
  import "./hartren-reporting-element.js";
  const el = document.getElementById("reporting");
  // Send the study once the frame is ready
  el.addEventListener("hartren:ready", () => el.setStudy({ studyInstanceUid: "2.25.1000...", modality: "CT" }));
  el.addEventListener("hartren:report.signed", (e) => console.log("signed", e.detail.reportId));
</script>
```

See [`web-component/`](./web-component) and [try the Web Component demo live](https://examples.hartren.com/?example=web-component).

### 4. Headless host

![Headless demo: the host's own chest X-ray report form on the left, the viewer in the middle, and the headless Hartren Assistant panel on the right](docs/screenshots/06-headless.png)

If you already have your own report editor, keep it and call Hartren Assistant and Reporting behind the scenes. In this demo the host owns the report form; the headless Assistant collects dictation and viewer measurements, and inline Generate and Derive fill the host's own fields.

Each study keeps its own report. Generate only adds to the form: text the doctor typed is kept, and a signed report never changes. In Live mode, a late answer goes to the study it was asked for, and a deleted measurement is also removed from the report on the server. Signing happens only in the host form and is not sent to Hartren.

See [`headless-host/`](./headless-host) and [try the Headless demo live](https://examples.hartren.com/?example=headless).

### 5. Server-only Derive

![Server-only Derive demo: dictation and measurements on the left, and on the right the derived Impression with the HTTP request and response trace](docs/screenshots/07-server-derive.png)

Your backend (Node, Python, .NET, or anything that can make HTTP calls) sends dictation and measurements to Hartren and gets back a structured Impression, Recommendation, or patient-friendly summary. The call is read-only; your server decides whether to record the derived item on the report. The demo lists every HTTP request and response.

See [`server-only-derive/`](./server-only-derive) and [try the Server-only Derive demo live](https://examples.hartren.com/?example=server-derive).

### 6. OHIF Viewer integration

![OHIF integration demo: the OHIF 3.13 configuration enabling Hartren, and a table mapping OHIF events to Hartren SDK calls](docs/screenshots/08-ohif.png)

Hartren plugs into OHIF v3 through the Hartren OHIF extensions, which implement the same `ViewerAdapter` contract as the mini-viewer in the other demos. Measurements drawn in OHIF appear in the Reporting tray, and clicking a measurement in the report highlights it in the OHIF viewport. Try the live OHIF viewer at [https://viewer.hartren.com](https://viewer.hartren.com).

```js
window.config = {
  extensions: [],
  modes: [],
  hartren: { apiUrl: "https://api.example.hartren.com/api" },
  // ...your DICOMweb data source
};
```

See [`ohif/`](./ohif) and [try the OHIF demo live](https://examples.hartren.com/?example=ohif).

### 7. Template Builder & Authoring

![Template Builder demo: the Chest CT Lung Nodule template open in the template editor on the left, with metadata, sections and fields, and the Live Report Preview on the right showing the Impression field flagged as required to sign after Validate for Sign](docs/screenshots/09-template-builder.png)

The Template Builder lets you author structured report templates: start from Chest CT, Brain MRI, Chest X-Ray, or a blank template, then edit the metadata and add, reorder, or remove sections and fields (single line text, multiline text, dropdown, number, checkbox), with default text, placeholders, and a **Required to Sign** switch. The **Live Report Preview** renders the template as a reporting form right away, and **Validate for Sign** shows the HTTP 409 `missingFields` response a report gets when a required field is still empty, so the full flow is visible: author the template, read and dictate, then sign.

```tsx
import { useState } from "react";
import { starterTemplate, validateForSign, defaultPreviewValues } from "./template/templateModel";

// Start from a starter template, edit it in the builder, and preview it as a report form
const [template, setTemplate] = useState(starterTemplate("chest-ct"));

// Check the required-to-sign rules before a report based on this template is signed
const check = validateForSign(template, defaultPreviewValues(template));
// check.status === 409 -> check.missingFields === ["Impression"]

// Save: built-in mock by default, or PUT /api/StructuredReportTemplate/{templateId} in Live mode
```

**Save Template** stores the template in an in-memory list in Built-in Mock mode, or sends it to your Hartren API in Live Hartren API mode. Saved templates can be opened again from that list until the page is reloaded, and the page asks before unsaved changes or another saved template would be replaced. The **Template JSON** tab shows the structured model and the stored template HTML, with **Copy** and **Download** buttons.

[Try the Template Builder demo live](https://examples.hartren.com/?example=template-builder).

### 8. FHIRcast & SMART-on-FHIR

![FHIRcast & SMART-on-FHIR demo: a note that the page only sends events, hub topic subscription and event controls, SMART launch details with a redeemed session, synchronized PACS viewer and Reporting state, and raw FHIRcast JSON event stream](docs/screenshots/10-fhircast.png)

See how an image viewer and Hartren Reporting stay on the same study through a FHIRcast hub, and how a SMART-on-FHIR launch hands over to Hartren. In mock mode, the hub, viewer and hospital system are simulated.

1. **Subscribe:** join a hub topic. In Live mode, the demo first reads your tenant's hubs from `GET /api/Fhircast/Settings`, then calls `POST /api/Fhircast/Session`.
2. **Send events:** open a study with `ImagingStudy-open` and its report with `DiagnosticReport-open`. Then send notes with `DiagnosticReport-update`, and close both (`POST /api/Fhircast/Drive`). Box 4 shows each JSON message.
3. **SMART launch:** redeem a launch code, then refresh or end the session (`/api/Fhircast/Smart/Token`, `/Refresh`, `/End`). In Live mode, enter the authorization code, code verifier and redirect URI from your own launch.

Messages follow the [FHIRcast STU3](https://github.com/HL7/fhircast-docs) format: an update names the open report and carries the change in an `updates` transaction Bundle. The simulated hub accepts an update only with the current report version, which it changes after every update.

The demo only sends events. It does not receive events from other apps, which Hartren delivers over the WebSocket `/ws/fhircast`. The hub's report version arrives there too, so in Live mode updates are sent without a version, and a hub that checks versions can refuse them. For production, use the FHIRcast client in [`@hartren/reporting`](https://www.npmjs.com/package/@hartren/reporting), which keeps track of the version.

[Try the FHIRcast & SMART-on-FHIR demo live](https://examples.hartren.com/?example=fhircast).

### 9. HL7 v2 & Orders Loop

![HL7 v2 & Orders Loop demo with a signed chest CT report: a note that the RIS is simulated, the inbound ORM^O01 order and its matched order, the parsed worklist context, the report fields, and the outbound ORU^R01 result with the MSA|AA reply](docs/screenshots/11-hl7-orders.png)

Walk through the hospital integration loop: a RIS sends an order, the radiologist signs the report, and the result goes back to the RIS. The RIS on this page is simulated, so no HL7 message leaves your browser, even in Live mode.

1. **Order:** pick a sample HL7 v2 `ORM^O01` order, or edit or paste your own, and check the parsed patient and study details.
2. **Match:** **Query & Match Orders API** looks up the order by accession number. In Live mode it calls `POST /api/orders/query` and `POST /api/orders/match`.
3. **Sign:** signing needs an `ORM^O01` order with a patient ID and accession number, plus Findings and Impression. Report text is kept per patient and study, so a new order never shows another patient's report.
4. **Result and reply:** signing creates the final `ORU^R01` with one `OBX` segment per report section. Then simulate the RIS reply: accepted (`MSA|AA`) or error (`MSA|AE`).

The parser and message builders are in `src/hl7/hl7Model.ts`. Before you reuse them with a real RIS, check its interface specification. The signer in OBR-32 is sent as `Vance^Samira^MD`, which may not be the format your RIS expects, and the `OBX` section codes (such as `FIND` and `IMP`) are placeholders, not real LOINC codes.

[Try the HL7 v2 & Orders demo live](https://examples.hartren.com/?example=hl7-orders).

### 10. Assistant & Audio Transcription

![Assistant & Audio Transcription demo: streaming radiology dictation chunks, Assistant side panel with sample commands and clinical Q&A, and live report draft with one-click finding insertion](docs/screenshots/12-assistant.png)

Stream synthetic radiology voice dictation chunks (or upload an audio file to `POST /api/speech/filetranscription`), type commands or clinical questions (`POST /api/Assistant`), and insert structured findings, impressions, and follow-up recommendations into the live report draft. Drafts assist; a clinician reviews and signs.

The built-in Mock answers only the four sample requests, and only from the lines that were dictated. In Live mode, the Assistant can ask the page to run report functions. This demo does not run them, and says so in the chat.

[Try the Assistant demo live](https://examples.hartren.com/?example=assistant).

### 11. Document & Export

![Document & Export demo: finalized report source, Document Text Extraction panel, and export switcher showing Structured JSON, FHIR R4 DiagnosticReport, and Printable Clinical Document preview](docs/screenshots/13-document-export.png)

Inspect a structured report as **Structured JSON**, **FHIR R4 `DiagnosticReport`** (with contained `Observation` resources for each measurement), or a **Printable Clinical Document**, with copy, download and print. A report that is not signed is clearly marked as not signed in every format. The FHIR file has the whole report as attached text, because `DiagnosticReport` has no fields for the indication, technique and recommendation.

Document text extraction (`POST /api/Document/ExtractText`) reads prior reports and clinical notes from PDF or HTML files. The built-in Mock does not read files and always shows the text of a sample report.

[Try the Document & Export demo live](https://examples.hartren.com/?example=document-export).

### 12. DICOM SR Export (TID 1500)

Exports a report as a DICOM Comprehensive 3D SR (TID 1500 Measurement Report) `.dcm` file. Pick a synthetic sample report, optionally turn finding-measurement links or report text off, and the SR preview updates: the file header is read back from the `.dcm` bytes and the content tree shows observation context, the Image Library, each Measurement Group (tracking identifier, tracking UID, linked finding, numeric value, coordinates and image reference) and Qualitative Evaluations with the findings, impression, recommendation and report text. **Download DICOM SR (.dcm)** saves the file. The built-in mock writes the same layout as the API: the UIDs it generates use the registered Hartren OID root (`1.3.6.1.4.1.68283.1.1` Implementation Class UID, `1.3.6.1.4.1.68283.1.2` Device Observer UID, `1.3.6.1.4.1.68283.1.3.N` SOP Instance and Series Instance UIDs, `1.3.6.1.4.1.68283.1.4.N` Tracking UIDs), free-text findings are written as Comment (121106, DCM), and a signed report is `COMPLETE` / `UNVERIFIED`. Each measurement has one inference source. Geometry is stored as explicit typed data: `srGeometry` with kind `image` holds 2D image-pixel points `[column, row]` on the referenced image, kind `patient` holds 3D points `[x, y, z]` in a Frame of Reference, and kind `reference` has no shape; `coordinates` holds legacy 3D patient-space tool handles. A measurement that lies on one image is written as a 2D SCOORD with SELECTED FROM that image, otherwise a measurement with 3D coordinates and a known Frame of Reference UID is written as SCOORD3D (with the referenced image beside it in the Measurement Group as Source of Measurement, CONTAINS), otherwise the image reference is written. The sample RUL nodule carries 2D pixel coordinates on its CT image. The optional STOW-RS panel stores the SR to a DICOMweb archive.

```http
POST /api/StructuredReport/DicomSr?session=<session>
Content-Type: application/json
Accept: application/dicom

{ "structuredReportId": "rep-example-001" }
```

The response is the binary SR. Its headers carry `X-Hartren-DicomSr-SopInstanceUid`, `X-Hartren-DicomSr-SeriesInstanceUid` and `X-Hartren-Sandbox`. An optional `metadata` object (`studyInstanceUid`, `accessionNumber`, `studyDescription`, `frameOfReferenceUid`, ...) can supply study fields the report does not store. STOW-RS write-back uses `POST /api/StructuredReport/DicomSr/StowRs?session=<session>` with `{ "structuredReportId", "stowRsUrl", "authorizationHeader"? }` and returns `{ stored, statusCode, sopInstanceUid, seriesInstanceUid, sandbox, error }`. In Live Hartren API mode, enter the session and report id; the built-in mock writes the same SR layout in the browser and simulates STOW-RS without sending anything.

[Try the DICOM SR Export demo live](https://examples.hartren.com/?example=dicom-sr-export).

### 13. DICOM SR Import (TID 1500 & TID 2000)

Drop or choose a `.dcm` Structured Report, or load one of the bundled synthetic samples. The file is parsed in the browser and never uploaded.

- **TID 1500 Measurement Report:** measurements and findings are listed as unverified candidates marked "From DICOM SR". The parser reads finding text written as Finding (121071, DCM) and, in Hartren exports, finding text written as Comment (121106, DCM), recognized by the current or earlier Hartren Device Observer UID. Accept a candidate to add it to Report Data (accepting sets its source to `User`), edit a finding, or ignore it. Importing the same file again does not duplicate items that are already in Report Data. If a file has a new value for a measurement that is already there, the item shows the old value and a **Replace** button.
- **TID 2000 Basic Text SR:** the report text is added to **Prior reports** as a `PriorReport` item with source `DicomSr`. A TID 1500 SR can also be added as a prior.
- **Patient and study check:** the page shows the patient from the file. A file for another patient is refused until you choose **Start new report**. If the patient is unclear, or the file is from another study, the page asks before it continues.

Samples (synthetic, no PHI): [`public/samples/tid1500-measurement-report.dcm`](./public/samples/tid1500-measurement-report.dcm) and [`public/samples/tid2000-basic-text-sr-prior.dcm`](./public/samples/tid2000-basic-text-sr-prior.dcm). Files over 10 MB, incomplete or damaged files, non-DICOM files, non-SR DICOM files and unsupported templates are rejected with a clear message.

[Try the DICOM SR Import demo live](https://examples.hartren.com/?example=dicom-sr-import).

### 14. Finding-Measurement Links

Shows how a measurement linked to a report finding stays linked. In Report Data, confirm, reject, or restore each link (`linked`, `suggested`, `rejected`). **Generate draft** writes the active links into the draft as highlighted sentences; edit a highlighted sentence so its size no longer matches the measurement and the link is flagged as a mismatch instead of being dropped. The impression can be edited too. If the sizes contradict each other, **Export DICOM SR** lists the problems and asks before it continues. The report text in the file is built from the draft you see. The export writes each linked finding into its measurement's Measurement Group, and the demo reads the exported `.dcm` back to show the measurements. On a signed report only confirmed `linked` links are exported.

[Try the Finding-Measurement Links demo live](https://examples.hartren.com/?example=dicom-sr-finding-links).

### 15. External Image-AI

Shows how results from an external image-AI pipeline (segmentation or detection) reach Reporting, and how a reviewer stays in control of them.

> **Research demonstration. Not for diagnosis or clinical use.**

- **Intake:** load the synthetic two-timepoint samples as External AI JSON (`POST /api/external-ai/candidates`) or as DICOM SR TID 1500 files, or upload your own. Every candidate arrives as **pending**, labelled with its model name and version (from the JSON `provenance`, or from the SR Algorithm Identification).
- **Prior comparison:** lesions are matched across timepoints only by their tracking identifier. The tracked lesion L1 shows long axis 7.62 mm → 12.08 mm (+58.6%) and SUVmax 3.2 → 5.6. The new follow-up lesion has no prior counterpart and is labelled "No prior match, confirm".
- **Reviewer actions:** **Accept**, **Edit**, or **Reject** each candidate, or **Restore** it to pending. **Generate** writes findings only from accepted and edited candidates; pending and rejected candidates stay out.
- **Reviewer audit export:** every decision is recorded with the reviewer, time, model provenance, and before/after state, and can be previewed and downloaded as JSON or CSV (`GET /api/StructuredReport/{reportId}/review-audit?format=json|csv`). CSV cells that could start a spreadsheet formula are neutralized.

In the built-in mock, intake and the audit trail run in the browser. In Live Hartren API mode, intake calls `POST /api/external-ai/candidates` with the top-bar bearer token, and **Fetch live review audit** reads a report's audit trail.

A vendor backend pushes candidates from the command line with a key scoped to `external-ai:ingest`:

```bash
npm run example:external-ai    # built-in mock
```

To push to your Hartren API, set `HARTREN_API_URL` and `HARTREN_INGEST_TOKEN` (never commit the token):

```bash
HARTREN_API_URL=https://api.example.hartren.com/api HARTREN_INGEST_TOKEN=<your-ingest-key> \
  node --experimental-strip-types external-image-ai/src/push-candidates.ts
```

See [`external-image-ai/README.md`](./external-image-ai/README.md). Samples (synthetic, no PHI) are in [`external-image-ai/samples/`](./external-image-ai/samples) and [`public/samples/`](./public/samples).

## Run the interactive demos locally (2 commands)

You need Node.js 22.6 or later.

```bash
npm install && npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`). By default every demo uses the **built-in mock** reporting service: no login, tokens, or API keys needed.

### Optional: use the real Hartren API (Live mode)

Every demo (Inline React, Iframe, Web Component, Headless, Server-Only Derive, Template Builder, FHIRcast & SMART, HL7 & Orders, Assistant, and Document & Export) can send its requests to a real Hartren API with your own bearer token. Mock stays the default.

There are three ways to give Live mode an access token:

1. **Sign in with Hartren (recommended on the hosted demos):** click **Live Hartren API**, then **Configure**, and click **Sign in with Hartren**. Choosing **Live Hartren API** with no token opens **Configure** for you. A popup opens the Hartren sign-in page; sign in, pick a tenant, and allow this site. The access token is filled in and applied right away, so every demo uses it. The panel then shows **Signed in as …** with **Sign out**. The token field stays masked; **Copy token** copies it for CLI or `curl` use. The token is refreshed automatically before it expires. If the session can no longer be refreshed, the token is cleared and the top bar shows **Session expired — sign in again.** Sign-in uses the API base URL in the panel (default `https://api.hartren.com`). The access token and its refresh token are kept in memory only, so reloading the page ends the sign-in.
2. **Paste a bearer token:** in **Configure**, enter the API base URL (default `https://api.hartren.com`) and a bearer token, then click **Apply**. Nothing is sent while you type. The token is kept in memory only and is never written to browser storage. Use this for a token from your own tenant setup.
3. **Config file (local dev):** copy `.env.example` to `.env.local` and set the defaults the app starts with:

```bash
# .env.local
VITE_HARTREN_MODE=live                 # mock (default) or live
VITE_HARTREN_API_URL=https://api.hartren.com
VITE_HARTREN_API_TOKEN=                # optional bearer token
```

Click **Built-in Mock** to switch back from Live mode.

`VITE_HARTREN_API_TOKEN` is only read by local dev (`npm run dev`). Production builds (`npm run build`) intentionally strip it from `dist/`, so on a hosted build sign in or enter the token in the top-bar **Configure** panel instead. Vite inlines every `VITE_*` variable that the code reads into the browser bundle, so never put a secret in one that you plan to deploy.

A token from **Sign in with Hartren** can be used for Reporting and Assistant endpoints. Endpoints outside those, such as the HL7 orders API, can answer `403`; paste a token that has that access instead.

In Live mode the Reporting widget shows a **Live API** badge, and the event log records each request to the Hartren API with its HTTP status and response (`POST /api/StructuredReport`, `/StructuredReport/StructuredReportItem`, `/StructuredReport/Generate`, `/StructuredReport/Derive`, `/StructuredReport/SaveDraft`, `/StructuredReport/Prelim`, `/StructuredReport/Sign`, and `PUT /api/StructuredReportTemplate/{templateId}` from the Template Builder). Errors such as a rejected token (401) or a missing required field (409) appear in the widget. The page you open must be an allowed origin for your Hartren tenant, otherwise the browser blocks the request. Because anything in a browser bundle is visible to its users, only use a short-lived user token for browser demos; keep long-lived server tokens on your backend (see `server-only-derive/`).

### What you can try in the demos

- **Canvas mini-viewer:** synthetic Chest CT, Brain MRI, and Chest X-Ray; slice scrubber, window/level sliders, **Caliper**, **Pin**, and one-click **Measure lesion**.
- **Reporting widget:** template picker, Draft → Preliminary → Signed status, live measurements and pins tray, Assistant dictation, structured sections, and Generate / Save Draft / Prelim / Sign.
- **Live Event Log:** the SDK events and API calls behind each action.

## Build for static hosting

```bash
npm run build
```

This writes a static site to `dist/`. The build uses relative asset paths and hash routing (`#/inline-react`, `#/iframe`, `#/template-builder`, ...), so it works from a domain root or any subpath on any static host. Check it locally with `npm run preview`.

## What's in this repo

```text
src/                      Interactive browser demos (Vite + React)
  demos/                  One page per integration pattern and the Template Builder, plus the gallery
  template/               Template authoring model, JSON/HTML serialization, mock and live template save
  fhircast/               FHIRcast hub event model, SMART launch context, mock and live clients
  hl7/                    HL7 v2 ORM^O01 parser, ORU^R01 generator, ACK/NACK inspector, Orders API client
  assistant/              Dictation stream, Assistant turn engine, mock and live Assistant/Speech clients
  document/               Structured JSON, FHIR R4 DiagnosticReport, printable HTML exporter, Document API client
  externalAi/             External image-AI candidate model, prior comparison, review gate, audit export, intake client
  viewer/                 Canvas mini-viewer and mock ViewerAdapter
  reporting/              Reporting widget and built-in mock reporting service
  webcomponent/           <hartren-reporting> custom element (shadow DOM)
docs/screenshots/         Screenshots and diagram used in this README
inline-react/             React host controller for ReportCreator and ReportingPanel
iframe/                   Token exchange and handoff, embed envelope v1 postMessage, frame-ancestors CSP
two-frame/                Two-frame embed: Reporting and floating Assistant iframes joined by TwoFrameHostRelay
web-component/            Zero-build <hartren-reporting> page for plain HTML
theming-branding/         Zero-build <hartren-reporting> page: theme, theme-tokens, and custom branding
headless-host/            Host-owned template sent inline on Generate, headless Assistant controller
server-only-derive/       Node 22.6+ script calling POST /StructuredReport/Derive
external-image-ai/        Node 22.6+ script pushing external image-AI candidates to POST /api/external-ai/candidates
ohif/                     OHIF 3.13 configuration enabling Hartren Reporting and Assistant
viewer-adapter-mock/      Reference ViewerAdapter implementation
public/samples/           Synthetic DICOM SR samples (TID 1500 and TID 2000) for the import demo
src/dicomSr/              DICOM SR writer, Report Data model and browser SR parser
test/                     Tests for the demos and reference code
```

```bash
npm run typecheck
npm test
npm run example:derive
npm run example:inline-generate
npm run example:iframe
```

These commands use mock data. To run the Derive script against your Hartren API, copy `.env.example` to `.env`, set the variables, and load the file with `--env-file`:

```bash
node --env-file=.env --experimental-strip-types server-only-derive/src/derive.ts
```
