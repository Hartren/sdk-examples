import test from "node:test";
import assert from "node:assert/strict";
import { envelope, measurementsFrom, readEnvelope } from "../src/demos/embedProtocol.ts";
import { TEMPLATES, describeAnnotation, generateReport } from "../src/reporting/mockReportingApi.ts";
import { CanvasViewerAdapter } from "../src/viewer/mockViewerAdapter.ts";

const ORIGIN = "https://host.example.org";
const image = { studyInstanceUid: "2.25.1", seriesInstanceUid: "2.25.1.1", sopInstanceUid: "2.25.1.1.1" };
const msg = (data: unknown) => ({ origin: ORIGIN, data }) as MessageEvent;

test("measurements with only the SDK contract's fields get readable text", () => {
  const list = measurementsFrom([
    { id: "a", kind: "caliper", image, label: "Nodule", value: 8.2, unit: "mm" },
    { id: "b", kind: "length", image, value: 5 },
    { id: "c", kind: "pin", image },
    { id: "d", kind: "caliper", image, label: "M1 20.2 mm", value: 20.2, unit: "mm" },
  ]);
  assert.deepEqual(list.map(describeAnnotation), ["Nodule: 8.2 mm.", "Length: 5.", "Pin.", "M1 20.2 mm."]);
  const report = generateReport({ scan: "chest-ct", sections: TEMPLATES["chest-ct"].defaults, annotations: list, dictation: [] });
  assert.doesNotMatch(JSON.stringify(report), /undefined|NaN/);
});

test("unusable measurements are dropped and incomplete demo fields are not trusted", () => {
  const partial = { id: "a", kind: "caliper", image, value: 3, unit: "mm", scan: "knee-mr", slice: 2, region: "x", a: { x: 0, y: 0 }, b: null };
  assert.deepEqual(measurementsFrom([null, 7, "x", {}, { id: "n", kind: "length" }, { id: "n", kind: "length", image: {} }, partial]), [
    { id: "a", kind: "caliper", image, value: 3, unit: "mm" },
  ]);
});

test("the demo viewer's own measurements pass through unchanged", () => {
  const viewer = new CanvasViewerAdapter("chest-ct");
  viewer.measureLesion();
  viewer.addPin({ x: 0.4, y: 0.4 });
  assert.deepEqual(measurementsFrom(viewer.listAnnotations()), viewer.listAnnotations());
  assert.match(describeAnnotation(viewer.listAnnotations()[0]), /^M1: 20\.2 mm right upper lobe pulmonary nodule on slice 12\.$/);
});

test("removing and clearing measurements are demo-only messages from the frame", () => {
  const remove = envelope("demo.measurement.remove", { measurementId: "m-1" });
  const clear = envelope("demo.measurements.clear", {});
  for (const m of [remove, clear]) {
    assert.equal(readEnvelope(msg(m), ORIGIN, "from-frame")?.type, m.type);
    assert.equal(readEnvelope(msg(m), ORIGIN, "from-host"), null);
  }
  assert.equal(readEnvelope(msg(envelope("demo.measurement.remove", {})), ORIGIN, "from-frame"), null);
  assert.ok(readEnvelope(msg(envelope("demo.layout.changed", { layout: "collapsed" })), ORIGIN, "from-frame"));
  assert.equal(readEnvelope(msg(envelope("demo.layout.changed", { layout: "tiny" })), ORIGIN, "from-frame"), null);
});
