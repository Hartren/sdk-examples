import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLE_IDS, resolveRoute } from "../src/route.ts";
import {
  SAMPLE_CHEST_CT_REPORT,
  SAMPLE_PRIOR_TEXT_SR,
  activeLinks,
  buildTid1500,
  buildTid2000,
} from "../src/dicomSr/dicomSrModel.ts";
import {
  buildDicomSrReportItems,
  filterNewDicomSrItems,
  matchDicomSrItems,
  parseDicomBuffer,
  parseDicomSrBuffer,
  DicomSrError,
} from "../src/dicomSr/dicomSrParser.ts";
import { checkImport, comparePatients } from "../src/dicomSr/importCheck.ts";
import { draftLetterText, draftProblems, sizesInMm } from "../src/dicomSr/draftText.ts";
import { COMPREHENSIVE_3D_SR_SOP_CLASS, writeSrFile, type SrFileHeader, type SrNode } from "../src/dicomSr/dicomWriter.ts";
import { LiveDicomSrApi, MockDicomSrApi } from "../src/dicomSr/dicomSrApi.ts";

const fixed = new Date("2026-12-01T10:00:00Z");

test("DICOM SR example ids are registered for deep links and embed mode", () => {
  for (const id of ["dicom-sr-export", "dicom-sr-import", "dicom-sr-finding-links"]) {
    assert.ok((EXAMPLE_IDS as readonly string[]).includes(id), id);
    assert.deepEqual(resolveRoute({ search: "?example=" + id + "&embed=1", hash: "" }), { route: "/" + id, embed: true });
  }
});

test("TID 1500 export writes a Part 10 Comprehensive 3D SR with links and report text", async () => {
  const built = await buildTid1500(SAMPLE_CHEST_CT_REPORT, { deterministicIds: true, now: fixed });
  assert.equal(String.fromCharCode(...built.bytes.slice(128, 132)), "DICM");
  const ds = parseDicomBuffer(built.bytes);
  assert.equal(ds.SOPClassUID, "1.2.840.10008.5.1.4.1.1.88.34");
  assert.equal(ds.Modality, "SR");
  const parsed = parseDicomSrBuffer(built.bytes);
  assert.equal(parsed.template, "TID1500");
  assert.equal(parsed.measurements.length, 3);
  assert.deepEqual(parsed.measurements.map((m) => m.value + " " + m.unit), ["12.4 mm", "6 mm", "3.4 cm"]);
  assert.equal(built.linkCount, 2);
  assert.ok(parsed.findings.some((f) => f.text.includes("Solid right upper lobe pulmonary nodule")));
  assert.match(built.fileName, /^hartren-sr-\d{8}-\d{4}\.dcm$/);

  // Tracking UIDs are deterministic across exports
  const again = await buildTid1500(SAMPLE_CHEST_CT_REPORT, { deterministicIds: true, now: fixed });
  assert.deepEqual(Array.from(again.bytes), Array.from(built.bytes));
});

test("rejected links and unconfirmed links on signed reports are not exported", async () => {
  const rejected = {
    ...SAMPLE_CHEST_CT_REPORT,
    items: SAMPLE_CHEST_CT_REPORT.items.map((i) => (i.links ? { ...i, links: i.links.map((l) => ({ ...l, state: "rejected" as const })) } : i)),
  };
  assert.equal((await buildTid1500(rejected, { now: fixed })).linkCount, 0);
  assert.equal(activeLinks(SAMPLE_CHEST_CT_REPORT.items, false).length, 2);
  assert.equal(activeLinks(SAMPLE_CHEST_CT_REPORT.items, true).length, 1);
});

test("bundled synthetic samples parse as TID 1500 and TID 2000", () => {
  const a = parseDicomSrBuffer(readFileSync(new URL("../public/samples/tid1500-measurement-report.dcm", import.meta.url)));
  assert.equal(a.template, "TID1500");
  assert.equal(a.measurements.length, 3);
  const b = parseDicomSrBuffer(readFileSync(new URL("../public/samples/tid2000-basic-text-sr-prior.dcm", import.meta.url)));
  assert.equal(b.template, "TID2000");
  assert.equal(b.measurements.length, 0);
  assert.match(b.priorText, /8 mm solid right upper lobe pulmonary nodule/);
});

test("TID 2000 sample matches the builder output", async () => {
  const b = await buildTid2000(SAMPLE_PRIOR_TEXT_SR);
  assert.deepEqual(Array.from(readFileSync(new URL("../public/samples/tid2000-basic-text-sr-prior.dcm", import.meta.url))), Array.from(b));
});

test("import builds candidates with source DicomSr and skips duplicates", async () => {
  const parsed = parseDicomSrBuffer((await buildTid1500(SAMPLE_CHEST_CT_REPORT, { now: fixed })).bytes);
  const candidates = buildDicomSrReportItems(parsed);
  assert.ok(candidates.length >= 3);
  assert.ok(candidates.every((c) => c.source === "DicomSr"));
  assert.equal(filterNewDicomSrItems(candidates, candidates).length, 0);
  assert.throws(() => parseDicomSrBuffer(new Uint8Array([1, 2, 3])), DicomSrError);
});

test("mock export returns a dicom blob; live export posts the documented request", async () => {
  const mock = await new MockDicomSrApi().exportDicomSr(SAMPLE_CHEST_CT_REPORT, "");
  assert.equal(mock.blob.type, "application/dicom");
  assert.ok(mock.tree);

  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.includes("/StowRs")) {
      return new Response(JSON.stringify({ stored: true, statusCode: 200, sopInstanceUid: "2.25.1", seriesInstanceUid: "2.25.2", sandbox: false, error: null }), { status: 200 });
    }
    return new Response(new Uint8Array([1]), {
      status: 200,
      headers: {
        "Content-Type": "application/dicom",
        "Content-Disposition": 'attachment; filename="hartren-sr-20261201-1000.dcm"',
        "X-Hartren-DicomSr-SopInstanceUid": "2.25.1",
        "X-Hartren-Sandbox": "false",
      },
    });
  }) as unknown as typeof fetch;
  const live = new LiveDicomSrApi({ baseUrl: "https://api.example.org", token: "t", fetchImpl });
  const res = await live.exportDicomSr(SAMPLE_CHEST_CT_REPORT, "sess-1");
  assert.equal(calls[0].url, "https://api.example.org/api/StructuredReport/DicomSr?session=sess-1");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { structuredReportId: "rep-example-001" });
  assert.equal(res.fileName, "hartren-sr-20261201-1000.dcm");
  assert.equal(res.sopInstanceUid, "2.25.1");

  const stow = await live.stowDicomSr(SAMPLE_CHEST_CT_REPORT, "sess-1", { stowRsUrl: "https://pacs.example.org/dicom-web" });
  assert.equal(calls[1].url, "https://api.example.org/api/StructuredReport/DicomSr/StowRs?session=sess-1");
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { structuredReportId: "rep-example-001", stowRsUrl: "https://pacs.example.org/dicom-web" });
  assert.equal(stow.stored, true);
});

// ---- Import: nothing lost, nothing from another patient ----------------------------------------

const code = (value: string, meaning: string, scheme = "DCM") => [value, scheme, meaning] as const;

function lesion(trackingId: string, trackingUid: string, value: string): SrNode {
  return {
    kind: "container",
    rel: "CONTAINS",
    concept: code("125007", "Measurement Group"),
    children: [
      { kind: "text", rel: "HAS OBS CONTEXT", concept: code("112039", "Tracking Identifier"), text: trackingId },
      { kind: "uidref", rel: "HAS OBS CONTEXT", concept: code("112040", "Tracking Unique Identifier"), uid: trackingUid },
      { kind: "code", rel: "CONTAINS", concept: code("363698007", "Finding Site", "SCT"), value: code("39607008", "Lung", "SCT") },
      { kind: "num", rel: "CONTAINS", concept: code("121206", "Distance"), value, unit: code("mm", "mm", "UCUM") },
    ],
  };
}

function srFile(groups: SrNode[], header: Partial<SrFileHeader> = {}): Uint8Array {
  return writeSrFile({
    sopClassUid: COMPREHENSIVE_3D_SR_SOP_CLASS,
    sopInstanceUid: "2.25.1",
    seriesInstanceUid: "2.25.2",
    studyInstanceUid: "2.25.3",
    studyDate: "20261201",
    studyTime: "101010",
    accessionNumber: "SYN-ACC-0002",
    studyDescription: "CT CHEST (SYNTHETIC)",
    seriesDescription: "SR",
    patientName: "SYNTHETIC^OTHER",
    patientId: "SYN-0002",
    signed: true,
    templateId: "1500",
    title: code("126000", "Imaging Measurement Report"),
    content: [{ kind: "container", rel: "CONTAINS", concept: code("126010", "Imaging Measurements"), children: groups }],
    ...header,
  });
}

const itemsOf = (bytes: Uint8Array) => buildDicomSrReportItems(parseDicomSrBuffer(bytes));
const values = (items: { itemText: string }[]) => items.map((i) => JSON.parse(i.itemText).trackingId + "=" + JSON.parse(i.itemText).value);

test("two lesions of the same size are both offered, and neither is offered again", () => {
  const both = itemsOf(srFile([lesion("Nodule 1", "2.25.11", "6"), lesion("Nodule 2", "2.25.12", "6")]));
  assert.deepEqual(values(filterNewDicomSrItems(both, [])), ["Nodule 1=6", "Nodule 2=6"]);
  assert.deepEqual(values(filterNewDicomSrItems(both, [both[0]])), ["Nodule 2=6"]);
  assert.deepEqual(values(filterNewDicomSrItems(both, [both[1]])), ["Nodule 1=6"]);
  assert.equal(filterNewDicomSrItems(both, both).length, 0);

  // The same without tracking IDs: the file has two measurements, so two are offered.
  const plain = both.map((i) => ({ ...i, itemText: JSON.stringify({ name: "Lung Distance", value: "6", unit: "mm" }) }));
  assert.equal(filterNewDicomSrItems(plain, []).length, 2);
  assert.equal(filterNewDicomSrItems(plain, [plain[0]]).length, 1);
  assert.equal(filterNewDicomSrItems(plain, plain).length, 0);
});

test("a corrected value points to the measurement it changes", () => {
  const before = itemsOf(srFile([lesion("Nodule 1", "2.25.11", "6"), lesion("Nodule 2", "2.25.12", "7")]));
  const after = itemsOf(srFile([lesion("Nodule 1", "2.25.11", "6.0"), lesion("Nodule 2", "2.25.12", "9")]));
  const matches = matchDicomSrItems(after, before);
  assert.deepEqual(values(matches.map((m) => m.candidate)), ["Nodule 2=9"]);
  assert.equal(matches[0].replacesIndex, 1);

  // The same lesion in a follow-up study is a new measurement, not a correction.
  const followUp = itemsOf(srFile([lesion("Nodule 1", "2.25.11", "6")], { studyInstanceUid: "2.25.4" }));
  assert.deepEqual(matchDicomSrItems(followUp, before).map((m) => m.replacesIndex), [undefined]);
});

test("an SR that ends early is refused at every length", async () => {
  const built = await buildTid1500(SAMPLE_CHEST_CT_REPORT, { deterministicIds: true, now: fixed });
  for (let length = 200; length < built.bytes.length; length += 97) {
    assert.throws(() => parseDicomSrBuffer(built.bytes.slice(0, length)), DicomSrError, "cut at " + length);
  }
  assert.throws(() => parseDicomSrBuffer(built.bytes.slice(0, -2)), (e: DicomSrError) => e.code === "incomplete");
  const padded = new Uint8Array(built.bytes.length + 100);
  padded.set(built.bytes);
  assert.equal(parseDicomSrBuffer(padded).measurements.length, 3, "zero padding at the end is allowed");
});

test("the patient is read from the SR and compared with the report", () => {
  const parsed = parseDicomSrBuffer(srFile([lesion("Nodule 1", "2.25.11", "6")]));
  assert.equal(parsed.patientId, "SYN-0002");
  assert.equal(parsed.patientName, "SYNTHETIC^OTHER");

  const a = { patientId: "P1", patientName: "DOE^JANE", studyUid: "2.25.3" };
  assert.equal(comparePatients(a, { patientId: " p1 ", patientName: "Doe^Jane^" }), "same");
  assert.equal(comparePatients(a, { patientId: "P2", patientName: "DOE^JANE" }), "different");
  assert.equal(comparePatients(a, { patientName: "ROE^JOHN" }), "different");
  assert.equal(comparePatients(a, { patientId: "P1", patientName: "ROE^JOHN" }), "unsure");
  assert.equal(comparePatients(a, { patientName: "DOE^JANE" }), "unsure");
  assert.equal(comparePatients(a, {}), "unsure");

  assert.equal(checkImport(a, [], [], false), "ok");
  assert.equal(checkImport(a, [a], [], false), "ok");
  assert.equal(checkImport({ ...a, patientId: "P2" }, [a], [], false), "other-patient");
  assert.equal(checkImport({ ...a, patientId: "P2" }, [], [a], true), "other-patient");
  assert.equal(checkImport({ studyUid: a.studyUid }, [a], [], false), "unsure-patient");
  assert.equal(checkImport({ ...a, studyUid: "2.25.9" }, [a], [], false), "other-study");
  assert.equal(checkImport({ ...a, studyUid: "2.25.9" }, [a], [], true), "ok", "a prior comes from another study");
});

// ---- Finding links: one version of the report --------------------------------------------------

test("a draft with contradicting sizes is reported, and the export uses the draft text", async () => {
  const sentences = SAMPLE_CHEST_CT_REPORT.items.filter((i) => i.itemType === "Finding").map((i) => i.itemText);
  assert.deepEqual(draftProblems(SAMPLE_CHEST_CT_REPORT.items, false, sentences), []);

  const swap = (t: string) => t.replace("12.4 mm", "21 mm");
  const items = SAMPLE_CHEST_CT_REPORT.items.map((i) => (i.itemID === "f-rul-nodule" ? { ...i, itemText: swap(i.itemText) } : i));
  const edited = sentences.map(swap);
  assert.equal(draftProblems(items, false, edited).length, 2, "the linked sentence and the impression");

  const allEdited = items.map((i) => (i.itemType === "Impression" ? { ...i, itemText: swap(i.itemText) } : i));
  const built = await buildTid1500({ ...SAMPLE_CHEST_CT_REPORT, items: allEdited, letterText: draftLetterText(allEdited, edited) }, { now: fixed });
  assert.ok(!parseDicomSrBuffer(built.bytes).findings.some((f) => f.text.includes("12.4 mm")), "no old size is left in the text");
});

test("sizes are read in the ways people write them", () => {
  assert.deepEqual(sizesInMm("1.24 cm, 15 millimeters, 15-mm, 8,5 mm, 2 centimetres"), [12.4, 15, 15, 8.5, 20]);
  assert.deepEqual(sizesInMm("Follow-up in 6-12 months, image 42."), []);
});

test("mock export uses the registered Hartren OID root and writes signed reports as COMPLETE, UNVERIFIED", async () => {
  const built = await buildTid1500({ ...SAMPLE_CHEST_CT_REPORT, signed: true }, { deterministicIds: true, now: fixed });
  const ds = parseDicomBuffer(built.bytes);
  const text = Buffer.from(built.bytes).toString("latin1");
  assert.ok(text.includes("1.3.6.1.4.1.68283.1.1"), "Implementation Class UID");
  assert.ok(text.includes("1.3.6.1.4.1.68283.1.2"), "Device Observer UID");
  assert.match(String(ds.SOPInstanceUID), /^1\.3\.6\.1\.4\.1\.68283\.1\.3\.[1-9][0-9]*$/);
  assert.match(String(ds.SeriesInstanceUID), /^1\.3\.6\.1\.4\.1\.68283\.1\.3\.[1-9][0-9]*$/);
  assert.ok(!text.includes("2.25.167005870502236183675450677396692496664"), "earlier Device Observer UID is not written");
  assert.match(text, /COMPLETE/);
  assert.match(text, /UNVERIFIED/);
  assert.doesNotMatch(text, /PARTIAL/);
  assert.equal(text.split("UNVERIFIED").join("").includes("VERIFIED"), false, "signed export is not VERIFIED");
  const tracking = text.match(/1\.3\.6\.1\.4\.1\.68283\.1\.4\.[1-9][0-9]*/g) ?? [];
  assert.ok(tracking.length >= 3, "derived Tracking UIDs use the .1.4 arc");
  for (const uid of [String(ds.SOPInstanceUID), String(ds.SeriesInstanceUID), ...tracking]) assert.ok(uid.length <= 64);
});

test("mock export writes free-text findings as Comment, and import reads them as findings", async () => {
  const built = await buildTid1500(SAMPLE_CHEST_CT_REPORT, { deterministicIds: true, now: fixed });
  const text = Buffer.from(built.bytes).toString("latin1");
  const parsed = parseDicomSrBuffer(built.bytes);
  assert.ok(parsed.findings.some((f) => f.text.includes("Solid right upper lobe pulmonary nodule")));
  assert.ok(parsed.sections.some((s) => s.heading === "Finding"));
  assert.equal(parsed.measurements.length, 3);
});

test("the bundled earlier sample and the current mock export read the same findings", async () => {
  const built = await buildTid1500(SAMPLE_CHEST_CT_REPORT, { deterministicIds: true, now: fixed });
  const earlier = parseDicomSrBuffer(readFileSync(new URL("../public/samples/tid1500-measurement-report.dcm", import.meta.url)));
  const current = parseDicomSrBuffer(built.bytes);
  assert.deepEqual(earlier.findings.map((f) => f.text), current.findings.map((f) => f.text));
});

test("comments from another producer are not read as findings", () => {
  const group = (observer: string): SrNode => ({
    kind: "container",
    rel: "CONTAINS",
    concept: ["126010", "DCM", "Imaging Measurements"],
    children: [
      {
        kind: "container",
        rel: "CONTAINS",
        concept: ["125007", "DCM", "Measurement Group"],
        children: [
          { kind: "text", rel: "HAS OBS CONTEXT", concept: ["112039", "DCM", "Tracking Identifier"], text: "L1" },
          { kind: "text", rel: "CONTAINS", concept: ["121106", "DCM", "Comment"], text: "Comment text " + observer },
          {
            kind: "num",
            rel: "CONTAINS",
            concept: ["121206", "DCM", "Distance"],
            value: "12",
            unit: ["mm", "UCUM", "mm"],
          },
        ],
      },
    ],
  });
  const file = (observer: string) =>
    writeSrFile({
      sopClassUid: COMPREHENSIVE_3D_SR_SOP_CLASS,
      sopInstanceUid: "1.2.3.4.5.6",
      seriesInstanceUid: "1.2.3.4.5.7",
      studyInstanceUid: "1.2.3.4.5.8",
      studyDate: "20261201",
      studyTime: "100000",
      accessionNumber: "",
      studyDescription: "",
      seriesDescription: "",
      patientName: "",
      patientId: "",
      signed: false,
      templateId: "1500",
      title: ["126000", "DCM", "Imaging Measurement Report"],
      content: [
        { kind: "uidref", rel: "HAS OBS CONTEXT", concept: ["121012", "DCM", "Device Observer UID"], uid: observer },
        group(observer),
      ],
    });
  assert.deepEqual(parseDicomSrBuffer(file("1.2.3.4.5")).findings.map((f) => f.text), []);
  assert.deepEqual(parseDicomSrBuffer(file("1.3.6.1.4.1.68283.1.2")).findings.map((f) => f.text), [
    "Comment text 1.3.6.1.4.1.68283.1.2",
  ]);
  assert.deepEqual(
    parseDicomSrBuffer(file("2.25.167005870502236183675450677396692496664")).findings.map((f) => f.text),
    ["Comment text 2.25.167005870502236183675450677396692496664"],
  );
});

test("mock export writes one inference source: 2D SCOORD with SELECTED FROM the source image", async () => {
  const built = await buildTid1500(SAMPLE_CHEST_CT_REPORT, { deterministicIds: true, now: fixed });
  const ds = parseDicomBuffer(built.bytes) as Record<string, unknown>;
  const groups: Record<string, unknown>[] = [];
  const walk = (nodes: unknown) => {
    for (const n of (Array.isArray(nodes) ? nodes : []) as Record<string, unknown>[]) {
      const concept = (n.ConceptNameCodeSequence as Record<string, unknown>[] | undefined)?.[0]?.CodeValue;
      if (n.ValueType === "CONTAINER" && concept === "125007") groups.push(n);
      walk(n.ContentSequence);
    }
  };
  walk(ds.ContentSequence);
  assert.equal(groups.length, 3);
  const sources = groups.map((g) =>
    ((g.ContentSequence as Record<string, unknown>[]) ?? [])
      .flatMap((n) => [n, ...(((n.ContentSequence as Record<string, unknown>[]) ?? []).filter((c) => c.RelationshipType === "INFERRED FROM"))])
      .filter((n) => n.RelationshipType === "INFERRED FROM"),
  );
  // M1 has coordinates and a source image: one 2D SCOORD whose child selects that image.
  assert.equal(sources[0].length, 1);
  assert.equal(sources[0][0].ValueType, "SCOORD");
  const selected = (sources[0][0].ContentSequence as Record<string, unknown>[]) ?? [];
  assert.equal(selected.length, 1);
  assert.equal(selected[0].RelationshipType, "SELECTED FROM");
  assert.equal(selected[0].ValueType, "IMAGE");
  // M2 and M3 have a source image and no coordinates: the image reference alone.
  for (const s of sources.slice(1)) {
    assert.equal(s.length, 1);
    assert.equal(s[0].ValueType, "IMAGE");
  }
  const parsed = parseDicomSrBuffer(built.bytes);
  assert.equal(parsed.measurements.length, 3);
  assert.ok(parsed.measurements.every((m) => !!m.sopUid), "parser reads the source image through the 2D SCOORD");
});

test("mock export writes SCOORD3D when there is no source image and a Frame of Reference UID is known", async () => {
  const items = SAMPLE_CHEST_CT_REPORT.items.map((i) => {
    if (i.itemID !== "m-rul-nodule") return i;
    const text = JSON.parse(i.itemText);
    delete text.sopUid;
    return { ...i, itemText: JSON.stringify(text) };
  });
  const built = await buildTid1500({ ...SAMPLE_CHEST_CT_REPORT, items }, { deterministicIds: true, now: fixed, metadata: { frameOfReferenceUid: "1.2.826.0.1.3680043.2.1125.1" } });
  const ds = parseDicomBuffer(built.bytes) as Record<string, unknown>;
  const types: string[] = [];
  const walk = (nodes: unknown) => {
    for (const n of (Array.isArray(nodes) ? nodes : []) as Record<string, unknown>[]) {
      if (n.RelationshipType === "INFERRED FROM") types.push(String(n.ValueType));
      walk(n.ContentSequence);
    }
  };
  walk(ds.ContentSequence);
  assert.deepEqual(types, ["SCOORD3D", "IMAGE", "IMAGE"]);
  assert.equal(parseDicomSrBuffer(built.bytes).measurements.length, 3);
});
