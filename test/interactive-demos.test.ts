import test from "node:test";
import assert from "node:assert/strict";
import { CanvasViewerAdapter } from "../src/viewer/mockViewerAdapter.ts";
import { LESIONS, SCANS, distanceMm, regionFor } from "../src/viewer/scanModel.ts";
import { renderSlice, IMAGE_SIZE } from "../src/viewer/scanRenderer.ts";
import {
  MockReportingApi,
  ReportingApiError,
  ReportingPanelController,
  describeAnnotation,
  generateReport,
  splitDictation,
  TEMPLATES,
} from "../src/reporting/mockReportingApi.ts";
import { envelope, readEnvelope } from "../src/demos/embedProtocol.ts";
import { DERIVE_CASES, runDeriveInBrowser, synthesizeDerived } from "../src/demos/serverDerive.ts";

test("canvas viewer adapter: caliper emits measurementCreated with mm length and region", async () => {
  const adapter = new CanvasViewerAdapter("chest-ct");
  const events: string[] = [];
  adapter.subscribeDemo((e) => events.push(e.type));
  const lists: number[] = [];
  adapter.subscribeMeasurements((m) => lists.push(m.length));

  const l = LESIONS["chest-ct"];
  const m = adapter.addCaliper({ x: l.x - l.r, y: l.y }, { x: l.x + l.r, y: l.y });
  assert.ok(m);
  assert.equal(m.kind, "caliper");
  assert.equal(m.unit, "mm");
  const expected = Math.round(distanceMm("chest-ct", { x: l.x - l.r, y: l.y }, { x: l.x + l.r, y: l.y }) * 10) / 10;
  assert.equal(m.value, expected);
  assert.equal(m.region, "right upper lobe");
  assert.equal(m.slice, 12);
  assert.deepEqual(events, ["measurementCreated"]);
  assert.deepEqual(lists, [1]);
  assert.equal((await adapter.listMeasurements()).length, 1);

  // Tiny accidental drags are ignored.
  assert.equal(adapter.addCaliper({ x: 0.5, y: 0.5 }, { x: 0.501, y: 0.5 }), null);
});

test("canvas viewer adapter: pins, highlight jumps to slice, removal", () => {
  const adapter = new CanvasViewerAdapter("brain-mri");
  adapter.setSlice(15);
  const pin = adapter.addPin({ x: 0.63, y: 0.3 });
  assert.equal(pin.kind, "pin");
  assert.equal(pin.region, "left frontal lobe");
  assert.equal(pin.index, 1);

  adapter.setSlice(3);
  let highlighted: string | null | undefined;
  adapter.subscribeDemo((e) => {
    if (e.type === "highlight") highlighted = e.id;
  });
  adapter.focusMeasurement(pin.id);
  assert.equal(adapter.currentSlice, 15);
  assert.equal(adapter.highlightedId, pin.id);
  assert.equal(highlighted, pin.id);
  assert.deepEqual(adapter.focusedIds, [pin.id]);

  adapter.removeAnnotation(pin.id);
  assert.equal(adapter.listAnnotations().length, 0);
  assert.equal(adapter.highlightedId, null);
});

test("scan model: regions use radiology orientation and studies switch cleanly", () => {
  assert.equal(regionFor("chest-ct", { x: 0.3, y: 0.75 }), "right lower lobe");
  assert.equal(regionFor("chest-ct", { x: 0.7, y: 0.3 }), "left upper lobe");
  assert.equal(regionFor("brain-mri", { x: 0.35, y: 0.3 }), "right frontal lobe");
  const adapter = new CanvasViewerAdapter("chest-ct");
  adapter.measureLesion();
  adapter.setScan("chest-xr");
  assert.equal(adapter.listAnnotations().length, 0);
  assert.equal(adapter.currentSlice, 1);
  assert.equal(SCANS["chest-xr"].slices, 1);
});

test("renderer: produces a full RGBA slice with contrast between lung and soft tissue", () => {
  const px = renderSlice("chest-ct", 12, { window: 1100, level: -500 });
  assert.equal(px.length, IMAGE_SIZE * IMAGE_SIZE * 4);
  const at = (x: number, y: number) => px[(Math.floor(y * IMAGE_SIZE) * IMAGE_SIZE + Math.floor(x * IMAGE_SIZE)) * 4];
  assert.ok(at(0.33, 0.55) < 80, "lung should be dark");
  assert.ok(at(0.5, 0.55) > 180, "mediastinum should be bright on lung window");
  const mri = renderSlice("brain-mri", 13, { window: 900, level: 450 });
  assert.ok(mri.some((v, i) => i % 4 === 0 && v > 200));
});

test("measurement -> report sync: generate writes calipers and pins into Findings and Impression", () => {
  const adapter = new CanvasViewerAdapter("chest-ct");
  const m = adapter.measureLesion();
  assert.ok(m);
  adapter.setSlice(12);
  const pin = adapter.addPin({ x: 0.67, y: 0.55 });
  const sections = generateReport({
    scan: "chest-ct",
    sections: { ...TEMPLATES["chest-ct"].defaults },
    annotations: adapter.listAnnotations(),
    dictation: ["Impression: solid pulmonary nodule, recommend follow-up CT in 6 months."],
  });
  assert.match(sections.findings, /right upper lobe pulmonary nodule on slice 12/);
  assert.match(sections.findings, new RegExp(String(m.value).replace(".", "\\.")));
  assert.ok(sections.findings.includes(describeAnnotation(pin)));
  assert.match(sections.impression, /^1\. Solid pulmonary nodule/);
  assert.match(sections.recommendation, /follow-up/i);
});

test("splitDictation: findings, Impression, and Recommend lines land in their own buckets", () => {
  assert.deepEqual(
    splitDictation([
      "Mild bibasilar atelectasis.",
      "Impression: no acute abnormality.",
      "Recommend clinical correlation.",
    ]),
    {
      body: ["Mild bibasilar atelectasis."],
      impression: ["No acute abnormality."],
      recommendation: ["Recommend clinical correlation."],
    }
  );

  // The chest X-ray sample phrase carries its recommendation on the Impression line.
  assert.deepEqual(splitDictation(TEMPLATES["chest-xr"].dictationSamples), {
    body: [
      "Heart size is normal. No pleural effusion or pneumothorax.",
      "Rounded opacity in the right upper lung as marked.",
    ],
    impression: ["Right upper lung opacity."],
    recommendation: ["CT chest recommended for further evaluation."],
  });

  assert.deepEqual(splitDictation(["Impression: solid pulmonary nodule, recommend follow-up CT in 6 months."]), {
    body: [],
    impression: ["Solid pulmonary nodule."],
    recommendation: ["Recommend follow-up CT in 6 months."],
  });
});

test("generate: Recommend lines go to Recommendation, never Findings or Impression", () => {
  const sections = generateReport({
    scan: "chest-xr",
    sections: { ...TEMPLATES["chest-xr"].defaults },
    annotations: [],
    dictation: [
      "Mild bibasilar atelectasis.",
      "Impression: no acute abnormality.",
      "Recommend clinical correlation.",
    ],
  });
  assert.equal(sections.findings, "Mild bibasilar atelectasis.");
  assert.equal(sections.impression, "1. No acute abnormality.");
  assert.equal(sections.recommendation, "Recommend clinical correlation.");

  const sample = generateReport({
    scan: "chest-xr",
    sections: { ...TEMPLATES["chest-xr"].defaults },
    annotations: [],
    dictation: TEMPLATES["chest-xr"].dictationSamples,
  });
  assert.equal(
    sample.findings,
    "Heart size is normal. No pleural effusion or pneumothorax.\nRounded opacity in the right upper lung as marked."
  );
  assert.equal(sample.impression, "1. Right upper lung opacity.");
  assert.equal(sample.recommendation, "CT chest recommended for further evaluation.");
  assert.doesNotMatch(sample.findings, /recommend/i);
  assert.doesNotMatch(sample.impression, /recommend/i);
});

test("mock reporting api: 409 + missingFields when signing with blank Impression, locks after sign", async () => {
  const api = new MockReportingApi();
  const r = await api.createReport("chest-ct");
  await assert.rejects(
    api.sign(r.reportId, r.sections),
    (err: unknown) =>
      err instanceof ReportingApiError && err.status === 409 && err.missingFields.includes("Impression")
  );
  const filled = { ...r.sections, impression: "1. No acute abnormality." };
  const prelim = await api.prelim(r.reportId, filled);
  assert.equal(prelim.status, "Preliminary");
  const signed = await api.sign(r.reportId, filled);
  assert.equal(signed.status, "Signed");
  await assert.rejects(api.saveDraft(r.reportId, filled), (err: unknown) => err instanceof ReportingApiError && err.status === 409);
});

test("ReportingPanel controller: layout, toggle, syncLayout, onLayoutChanged", () => {
  const panel = new ReportingPanelController("docked");
  const seen: string[] = [];
  panel.onLayoutChanged((l) => seen.push(l));
  panel.setLayout("expanded");
  assert.equal(panel.toggle(), "collapsed");
  assert.equal(panel.toggle(), "expanded");
  panel.syncLayout("docked");
  panel.setLayout("docked");
  assert.deepEqual(seen, ["expanded", "collapsed", "expanded", "docked"]);
});

test("embed protocol: envelope v1 and origin check", () => {
  const env = envelope("measurements.changed", { measurements: [] });
  assert.equal(env.source, "hartren-reporting");
  assert.equal(env.version, 1);
  const ok = readEnvelope({ origin: "https://demos.example.org", data: env } as MessageEvent, "https://demos.example.org", "from-host");
  assert.equal(ok?.type, "measurements.changed");
  assert.equal(readEnvelope({ origin: "https://evil.example.org", data: env } as MessageEvent, "https://demos.example.org", "from-host"), null);
  assert.equal(readEnvelope({ origin: "https://demos.example.org", data: { type: "x" } } as MessageEvent, "https://demos.example.org", "from-host"), null);
});

test("server-only derive (browser runner): traces token exchange, create, derive, record", async () => {
  const c = DERIVE_CASES[0];
  const r = await runDeriveInBrowser({
    apiBaseUrl: "",
    kind: "impression",
    dictation: c.dictation,
    measurements: c.measurements,
    record: true,
    live: false,
  });
  assert.equal(r.derived.itemType, "Impression");
  assert.match(r.derived.itemText, /14\.2 mm right upper lobe pulmonary nodule/);
  assert.equal(r.recorded, true);
  assert.deepEqual(
    r.trace.map((t) => t.status),
    [200, 200, 200, 200, 200, 200]
  );
  const skipped = await runDeriveInBrowser({
    apiBaseUrl: "",
    kind: "recommendation",
    dictation: DERIVE_CASES[2].dictation,
    measurements: [],
    record: false,
    live: false,
  });
  assert.equal(skipped.recorded, false);
  assert.equal(skipped.derived.itemType, "Recommendation");
  assert.equal(synthesizeDerived("friendlySummary", ["Lungs are clear."]).itemType, "Summary");
});
