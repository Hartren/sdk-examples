import assert from "node:assert/strict";
import { test } from "node:test";
import * as hl7 from "../src/hl7/hl7Model.ts";
import { MockOrdersApi } from "../src/hl7/ordersApi.ts";
import { SAMPLE_ORM_PRESETS, generateAckMessage, generateOruMessage, parseOrmMessage } from "../src/hl7/hl7Model.ts";

const ris = parseOrmMessage(SAMPLE_ORM_PRESETS[0].rawOrm);

const report = {
  reportId: "RPT-1",
  status: "F" as const,
  signerName: "Vance^Samira^MD",
  indication: "Headache",
  technique: "MRI",
  findings: "Normal.",
  impression: "Normal.",
  recommendation: "None.",
};

/** Fields of one segment. The array index is the HL7 field number, except in MSH. */
function fields(raw: string, segment: string, nth = 0): string[] {
  const line = raw.split(/\r\n|\r|\n/).filter((l) => l.startsWith(segment + "|"))[nth];
  assert.ok(line, segment + " segment is missing");
  return line.split("|");
}

for (const preset of SAMPLE_ORM_PRESETS) {
  test("hl7: result header, status, signer and patient ID are correct for " + preset.id, () => {
    const oru = generateOruMessage(parseOrmMessage(preset.rawOrm), report).raw;
    assert.equal(fields(oru, "MSH")[1], "^~\\&");
    const obr = fields(oru, "OBR");
    assert.equal(obr[24], fields(preset.rawOrm, "OBR")[24], "OBR-24 modality");
    assert.equal(obr[25], "F", "OBR-25 status");
    assert.equal(obr[32], "Vance^Samira^MD", "OBR-32 signer");
    assert.equal(obr.length, 33, "nothing after OBR-32");
    assert.equal(fields(oru, "PID")[3], fields(preset.rawOrm, "PID")[3], "PID-3 is the patient ID from the order");
  });
}

test("hl7: ACK header has the standard encoding characters", () => {
  assert.equal(fields(generateAckMessage(ris, "ORU-1", "AA").raw, "MSH")[1], "^~\\&");
  assert.equal(fields(generateAckMessage(ris, "ORU-1", "AE", "a & b").raw, "MSA")[3], "a \\T\\ b");
});

test("hl7: special characters in report text are escaped", () => {
  const findings = "A & B ^ C ~ D \\ E | F\nG";
  const oru = generateOruMessage(parseOrmMessage(SAMPLE_ORM_PRESETS[0].rawOrm), { ...report, findings }).raw;
  const obx = fields(oru, "OBX", 2);
  assert.equal(obx[5], "A \\T\\ B \\S\\ C \\R\\ D \\E\\ E \\F\\ F\\.br\\G");
  assert.equal(obx[11], "F", "OBX-11 status stays in place");
});

test("hl7: escaped text in an order is decoded once and escaped once in the result", () => {
  const raw = SAMPLE_ORM_PRESETS[0].rawOrm
    .replace("Persistent cough", "Cough \\T\\ fever")
    .replace("CT CHEST WITH", "CT CHEST \\T\\ NECK WITH");
  const order = parseOrmMessage(raw);
  assert.match(order.clinicalIndication, /^Cough & fever/);
  assert.match(order.procedureName, /CHEST & NECK/);
  const oru = generateOruMessage(order, { ...report, indication: order.clinicalIndication }).raw;
  assert.match(fields(oru, "OBX")[5], /^Cough \\T\\ fever/);
  assert.equal(fields(oru, "OBR")[4], "71260^CT CHEST \\T\\ NECK WITH CONTRAST^CPT");
});

test("hl7: orders are read with CR, LF and CRLF line endings", () => {
  const lf = SAMPLE_ORM_PRESETS[1].rawOrm;
  const expected = parseOrmMessage(lf);
  assert.equal(expected.accessionNumber, "ACC-2026-4422");
  assert.deepEqual(parseOrmMessage(lf.replace(/\n/g, "\r")), expected);
  assert.deepEqual(parseOrmMessage(lf.replace(/\n/g, "\r\n")), expected);
});

test("hl7: every segment sent ends with a carriage return", () => {
  const oru = generateOruMessage(parseOrmMessage(SAMPLE_ORM_PRESETS[0].rawOrm), { ...report, findings: "One\nTwo" });
  const ack = generateAckMessage(ris, oru.controlId, "AE", "reason");
  for (const [raw, count] of [[oru.raw, 8], [ack.raw, 3]] as const) {
    assert.doesNotMatch(raw, /\n/);
    assert.ok(raw.endsWith("\r"));
    assert.equal(raw.split("\r").filter(Boolean).length, count);
  }
});

test("hl7: message IDs do not repeat and fit in MSH-10", () => {
  const order = parseOrmMessage(SAMPLE_ORM_PRESETS[0].rawOrm);
  const now = new Date("2026-12-18T04:40:53Z");
  const oruIds = Array.from({ length: 200 }, () => generateOruMessage(order, report, now).controlId);
  const ackIds = Array.from({ length: 200 }, () => generateAckMessage(ris, "ORU-1", "AA", undefined, now).ackControlId);
  assert.equal(new Set([...oruIds, ...ackIds]).size, 400);
  // The same time on another day must differ too, without relying on the random part.
  const nextDay = generateOruMessage(order, report, new Date("2026-12-19T04:40:53Z")).controlId;
  assert.notEqual(nextDay.slice(0, 14), oruIds[0].slice(0, 14));
  for (const id of [...oruIds, ...ackIds]) assert.match(id, /^[A-Z0-9]{20}$/, "HL7 2.5.1 allows 20 characters");
});

test("hl7: orderProblem explains what stops an order from being reported", () => {
  const raw = SAMPLE_ORM_PRESETS[0].rawOrm;
  const problem = (r: string) => hl7.orderProblem(parseOrmMessage(r));
  for (const p of SAMPLE_ORM_PRESETS) assert.equal(problem(p.rawOrm), null);
  assert.equal(problem(raw.replace("ORM^O01", "ORM^O01^ORM_O01")), null);
  assert.match(problem("") ?? "", /order is empty|not an ORM\^O01 order/);
  assert.match(problem(raw.replace("ORM^O01", "ADT^A01")) ?? "", /ADT\^A01/);
  assert.match(problem(raw.replace("ORM^O01", "ORM^O02")) ?? "", /ORM\^O02/);
  assert.match(problem(raw.replace("MRN-884120^^^METRO^MR", "")) ?? "", /patient ID/);
  assert.match(problem(raw.replace("MRN-884120^^^METRO^MR", "^^^METRO^MR")) ?? "", /patient ID/);
  assert.match(problem(raw.replace("ACC-2026-4410", "").replace("FIL-77102", "")) ?? "", /accession number/);
});

test("hl7: the reply comes from the RIS that sent the order", () => {
  for (const preset of SAMPLE_ORM_PRESETS) {
    const sent = fields(preset.rawOrm, "MSH");
    for (const code of ["AA", "AE", "AR"] as const) {
      const msh = fields(generateAckMessage(parseOrmMessage(preset.rawOrm), "ORU-1", code).raw, "MSH");
      assert.deepEqual(msh.slice(2, 4), sent.slice(2, 4));
    }
  }
});

test("orders: the mock matches only orders that exist", async () => {
  const mock = new MockOrdersApi();
  const match = (accessionNumber?: string) => mock.matchOrder({ reportId: "RPT-1", accessionNumber });
  assert.deepEqual(await match("ACC-2026-4422"), { mode: "mock", matched: true, orderKey: "ORD-99215" });
  assert.deepEqual(await match("ACC-NOPE"), { mode: "mock", matched: false, orderKey: "" });
  assert.equal((await match()).matched, false);
});
