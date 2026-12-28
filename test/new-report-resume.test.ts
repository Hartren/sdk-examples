import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LiveReportingApi } from "../src/reporting/liveReportingApi.ts";
import { CanvasViewerAdapter } from "../src/viewer/mockViewerAdapter.ts";

const widget = readFileSync(new URL("../src/reporting/ReportingWidget.tsx", import.meta.url), "utf8");

test("New report creates a fresh report even when sessionStartMode is resume", () => {
  const handler = widget.slice(widget.indexOf("const newReport = () => {"));
  const body = handler.slice(0, handler.indexOf("};") + 2);
  assert.match(body, /openReport\(scan, \{ forceNew: true \}\)/);
  assert.match(widget, /!options\.forceNew && sessionStartModeRef\.current === "resume"/);
  // The freshly created report is remembered as the study's latest report.
  assert.match(widget, /rememberReport\(api, r\);/);
});

test("The open report is remembered under the client and study it was opened for", () => {
  const start = widget.indexOf("// Keep the remembered report current");
  const effect = widget.slice(start, widget.indexOf("\n  });", start));
  assert.ok(start > 0 && effect.length > 0);
  // Not under the current `api` and `scan`: they change before the next study's report opens.
  assert.match(effect, /rememberReport\(opened\.api,/);
  assert.match(effect, /scan: opened\.scan/);
});

test("Opening a report closes the previous one before anything can fail", () => {
  const open = widget.slice(widget.indexOf("const openReport = useCallback("));
  const reset = open.indexOf("setOpened(null);");
  assert.ok(reset > 0 && reset < open.indexOf("if (liveProblem)"));
  assert.ok(reset < open.indexOf("api.createReport(next)"));
});

test("A cleared or unknown study shows a message instead of the previous report", () => {
  // Widgets need a browser, so this checks the wiring; the messages themselves live next to scanFromStudyUid.
  const guest = readFileSync(new URL("../src/demos/EmbedReporting.tsx", import.meta.url), "utf8");
  const element = readFileSync(new URL("../src/webcomponent/hartrenReportingElement.tsx", import.meta.url), "utf8");
  assert.match(guest, /setNoStudy\(noStudyMessage\(uid\)\)/);
  assert.match(guest, /noStudy=\{noStudy\}/);
  assert.match(element, /noStudyMessage\(value\)/);
  const open = widget.slice(widget.indexOf("const openReport = useCallback("));
  assert.ok(open.indexOf("setOpened(null);") < open.indexOf("if (noStudy) return;"));
  assert.ok(open.indexOf("if (noStudy) return;") < open.indexOf("api.createReport(next)"));
});

test("report.signed names the signed report's own study", () => {
  const guest = readFileSync(new URL("../src/demos/EmbedReporting.tsx", import.meta.url), "utf8");
  assert.match(guest, /studyFor\(report\.scan\)/);
  assert.match(widget, /onSigned\?\.\(\{ reportId, scan: r\.scan,/);
});

test("A measurement drawn after returning to a study is added to its reopened report", async () => {
  const sent: string[] = [];
  const api = new LiveReportingApi({
    baseUrl: "https://api.example.hartren.com",
    token: "synthetic-token",
    fetchImpl: async (url, init) => {
      if (String(url).includes("/StructuredReportItem")) sent.push(JSON.parse(String(init?.body)).itemText);
      return new Response(JSON.stringify(String(url).includes("/Generate") ? [] : { structuredReportId: "rep-1" }));
    },
  });
  const viewer = new CanvasViewerAdapter("chest-ct");
  const report = await api.createReport("chest-ct");
  viewer.addCaliper({ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 });
  const before = viewer.listAnnotations();
  await api.generate(report.reportId, before, []);
  viewer.setScan("brain-mri");
  assert.match(viewer.measureLesion()?.label ?? "", /^M1 /, "labels start again for another study");
  viewer.setScan("chest-ct");
  const again = viewer.addCaliper({ x: 0.5, y: 0.5 }, { x: 0.8, y: 0.8 });
  // The panel keeps the measurements from before the switch, and sends them with the new ones.
  const all = [...before, ...viewer.listAnnotations()];
  await api.generate(report.reportId, all, []);
  await api.generate(report.reportId, all, []);
  assert.equal(sent.length, 2, "each measurement is sent exactly once");
  assert.match(again?.label ?? "", /^M2 /, "a reopened study does not use the same label twice");
});
