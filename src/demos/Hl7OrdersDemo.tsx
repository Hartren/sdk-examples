import { useMemo, useRef, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { useApiMode } from "../shared/apiMode.tsx";
import { liveConfigProblem } from "../config.ts";
import { EventLog } from "../shared/bus.ts";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import {
  SAMPLE_ORM_PRESETS,
  generateAckMessage,
  generateOruMessage,
  orderKey,
  orderProblem,
  parseOrmMessage,
  type AckCode,
  type ParsedAck,
} from "../hl7/hl7Model.ts";
import { LiveOrdersApi, MockOrdersApi, type WorklistOrderSummary } from "../hl7/ordersApi.ts";
import { slugifyFilename } from "../document/documentModel.ts";

interface DraftText {
  readonly technique: string;
  readonly findings: string;
  readonly impression: string;
  readonly recommendation: string;
}

/** HL7 segments end with a carriage return, which the browser does not show as a line break. */
const displayHl7 = (raw: string) => raw.replace(/\r/g, "\n").trimEnd();

const EMPTY_DRAFT: DraftText = { technique: "", findings: "", impression: "", recommendation: "" };

export function Hl7OrdersDemo() {
  const api = useApiMode();
  const log = useMemo(() => new EventLog(), []);
  const [presetIdx, setPresetIdx] = useState(0);
  const [rawOrm, setRawOrm] = useState(SAMPLE_ORM_PRESETS[0].rawOrm);
  // Report text is kept per patient and study, so one patient's text can never be signed for another.
  const [drafts, setDrafts] = useState<Readonly<Record<string, DraftText>>>(() => ({
    [orderKey(parseOrmMessage(SAMPLE_ORM_PRESETS[0].rawOrm))]: SAMPLE_ORM_PRESETS[0].defaultDraft,
  }));
  const [signed, setSigned] = useState(false);
  // The signed ORU is built once at signing time and kept, so its MSH-10 never drifts from the ACK's MSA-2.
  const [signedOru, setSignedOru] = useState<{ controlId: string; raw: string } | null>(null);
  const [ack, setAck] = useState<ParsedAck | null>(null);
  const [nackReason, setNackReason] = useState("Accession not matched in downstream RIS");
  const [worklist, setWorklist] = useState<readonly WorklistOrderSummary[]>([]);
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);

  const problem = api.mode === "live" ? liveConfigProblem(api) : null;
  const order = useMemo(() => parseOrmMessage(rawOrm), [rawOrm]);
  const orderIssue = orderProblem(order);
  const draftKey = orderKey(order);
  // Lets a slow Orders API answer notice that the order has changed since it was asked.
  const currentKey = useRef(draftKey);
  currentKey.current = draftKey;
  const { technique, findings, impression, recommendation } = drafts[draftKey] ?? EMPTY_DRAFT;

  const draftOru = useMemo(
    () =>
      generateOruMessage(order, {
        reportId: "RPT-" + order.accessionNumber,
        status: "P",
        signerName: "Vance^Samira^MD",
        indication: order.clinicalIndication,
        technique,
        findings,
        impression,
        recommendation,
      }),
    [order, technique, findings, impression, recommendation]
  );
  const oru = signed && signedOru ? signedOru : draftOru;
  const ackHint = signed ? undefined : "Sign the report first. The RIS can only reply to a result that was sent.";

  function unsign() {
    setSigned(false);
    setSignedOru(null);
    setAck(null);
  }

  function editDraft(patch: Partial<DraftText>) {
    setDrafts((prev) => ({ ...prev, [draftKey]: { ...(prev[draftKey] ?? EMPTY_DRAFT), ...patch } }));
    setNotice(null);
    unsign();
  }

  function editOrder(raw: string) {
    setRawOrm(raw);
    unsign();
    const next = parseOrmMessage(raw);
    const nextKey = orderKey(next);
    if (nextKey !== draftKey) setWorklist([]);
    // A message that is not a usable order has its own warning under the order box.
    if (nextKey === draftKey || orderProblem(next)) {
      setNotice(null);
      return;
    }
    setNotice({
      kind: "info",
      text: drafts[nextKey]
        ? "The order changed to another patient or study. Showing the report text for that order."
        : "The order changed to another patient or study, so the report text is empty. Write the report for this order.",
    });
  }

  const ordersClient = useMemo(() => {
    if (api.mode === "live" && !problem) {
      return new LiveOrdersApi({
        baseUrl: api.baseUrl,
        token: api.token,
        onTrace: (t) => log.push("api", t.method + " " + t.path, { status: t.status, ms: t.ms }),
      });
    }
    return new MockOrdersApi();
  }, [api.mode, api.baseUrl, api.token, problem, log]);

  function selectPreset(idx: number) {
    const p = SAMPLE_ORM_PRESETS[idx] ?? SAMPLE_ORM_PRESETS[0];
    setPresetIdx(idx);
    setRawOrm(p.rawOrm);
    setDrafts((prev) => ({ ...prev, [orderKey(parseOrmMessage(p.rawOrm))]: p.defaultDraft }));
    setWorklist([]);
    setNotice(null);
    unsign();
    log.push("dom", "hl7:load-orm", { preset: p.id });
  }

  function signAndEmit() {
    if (orderIssue) {
      setNotice({ kind: "error", text: orderIssue + " Correct the order before signing." });
      return;
    }
    if (!findings.trim() || !impression.trim()) {
      setNotice({ kind: "error", text: "Write the Findings and Impression for this order before signing." });
      return;
    }
    const finalOru = generateOruMessage(order, {
      reportId: "RPT-" + order.accessionNumber,
      status: "F",
      signerName: "Vance^Samira^MD",
      indication: order.clinicalIndication,
      technique,
      findings,
      impression,
      recommendation,
    });
    setSignedOru(finalOru);
    setSigned(true);
    const nextAck = generateAckMessage(order, finalOru.controlId, "AA");
    setAck(nextAck);
    log.push("reporting", "hl7:oru-emitted", { controlId: finalOru.controlId, status: "F" });
    setNotice({ kind: "ok", text: "Report signed (OBR-25 = F) and ORU^R01 emitted with MSA|AA." });
  }

  function simulateAck(code: AckCode) {
    if (!signed) return;
    const next = generateAckMessage(order, oru.controlId, code, nackReason);
    setAck(next);
    log.push("api", "hl7:ack-" + code.toLowerCase(), { controlId: oru.controlId, ackCode: code });
    setNotice({
      kind: code === "AA" ? "ok" : "error",
      text: code === "AA" ? "RIS accepted ORU^R01 (MSA|AA)." : "RIS rejected ORU^R01 (MSA|" + code + ").",
    });
  }

  async function queryWorklist() {
    if (problem) {
      setNotice({ kind: "error", text: problem });
      return;
    }
    const isStale = () => currentKey.current !== draftKey;
    try {
      const rows = await ordersClient.queryOrders({ accessions: [order.accessionNumber], limit: 5 });
      if (isStale()) return;
      setWorklist(rows);
      const match = await ordersClient.matchOrder({ reportId: "RPT-" + order.accessionNumber, accessionNumber: order.accessionNumber });
      log.push("api", "orders:query-match", { count: rows.length, accession: order.accessionNumber });
      if (isStale()) return;
      if (rows.length > 0 && match.matched) {
        setNotice({ kind: "ok", text: "Queried Orders API (" + rows.length + " matching order(s))." });
      } else {
        setNotice({ kind: "info", text: "The Orders API has no matching order for accession " + order.accessionNumber + "." });
      }
    } catch (e) {
      if (isStale()) return;
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }

  function downloadOru() {
    const blob = new Blob([oru.raw], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = slugifyFilename("oru-" + order.accessionNumber, "hl7");
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="demo-page">
      <DemoHeader
        title="HL7 v2 & Orders Loop"
        subtitle="Parse an incoming ORM^O01 order into worklist context, draft and sign a radiology report, emit an outbound ORU^R01 result, and inspect RIS ACK/NACK responses."
      >
        <span className={"pill " + (signed ? "ok" : "")}>{signed ? "Signed · ORU^R01 Final" : "Draft · Preliminary"}</span>
      </DemoHeader>

      <div className="alert info">
        The RIS on this page is simulated. Signing, sending the result and the reply all happen in your browser, and nothing is sent to a
        real RIS.{api.mode === "live" && " In Live mode, only Query & Match calls your Hartren API."}
      </div>
      {notice && <div className={"alert " + notice.kind}>{notice.text}</div>}

      <div className="comp-grid-2">
        <section className="comp-card">
          <div className="comp-subhead">
            <h3>1. Inbound ORM^O01 Order</h3>
            <select value={presetIdx} onChange={(e) => selectPreset(Number(e.target.value))}>
              {SAMPLE_ORM_PRESETS.map((p, idx) => (
                <option key={p.id} value={idx}>{p.label}</option>
              ))}
            </select>
          </div>
          <textarea
            className="comp-mono-area"
            rows={7}
            value={rawOrm}
            onChange={(e) => editOrder(e.target.value)}
          />
          {orderIssue && <div className="alert error" role="alert">{orderIssue} It cannot be signed.</div>}
          <div className="comp-actions">
            <button className="btn" onClick={queryWorklist}>Query & Match Orders API</button>
          </div>
          {worklist.length > 0 && (
            <ul className="comp-list">
              {worklist.map((w) => (
                <li key={w.orderKey}>
                  <code>{w.accessionNumber}</code> · {w.procedureName} ({w.modality}) — <span className="muted">{w.status} ({w.mode})</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="comp-card">
          <h3>2. Parsed Worklist & Order Context</h3>
          <dl className="comp-kv">
            <dt>Patient</dt>
            <dd>{order.patientName} (<code>{order.patientId}</code> · {order.sex} · DOB {order.dob})</dd>
            <dt>Accession</dt>
            <dd><code>{order.accessionNumber}</code> (Placer: <code>{order.placerOrderNumber}</code>)</dd>
            <dt>Procedure</dt>
            <dd>{order.procedureName} (<code>{order.procedureCode}</code> · {order.modality})</dd>
            <dt>Priority / Control</dt>
            <dd>{order.priority} · ORC-1 <code>{order.orderControl}</code></dd>
            <dt>Referring Physician</dt>
            <dd>{order.referringPhysician}</dd>
            <dt>Clinical Indication</dt>
            <dd>{order.clinicalIndication}</dd>
          </dl>
        </section>
      </div>

      <div className="comp-grid-2">
        <section className="comp-card">
          <h3>3. Draft & Sign Report</h3>
          <label className="comp-field">
            Technique
            <textarea rows={2} value={technique} onChange={(e) => editDraft({ technique: e.target.value })} />
          </label>
          <label className="comp-field">
            Findings
            <textarea rows={3} value={findings} onChange={(e) => editDraft({ findings: e.target.value })} />
          </label>
          <label className="comp-field">
            Impression
            <textarea rows={2} value={impression} onChange={(e) => editDraft({ impression: e.target.value })} />
          </label>
          <label className="comp-field">
            Recommendation
            <input value={recommendation} onChange={(e) => editDraft({ recommendation: e.target.value })} />
          </label>
          <div className="comp-actions">
            <button className="btn sign" onClick={signAndEmit}>Sign Report & Emit ORU^R01</button>
          </div>
        </section>

        <section className="comp-card">
          <div className="comp-subhead">
            <h3>4. Outbound ORU^R01 & ACK/NACK Inspector</h3>
            <div className="comp-actions">
              <button className="btn small" onClick={() => navigator.clipboard?.writeText(oru.raw)}>Copy ORU</button>
              <button className="btn small" onClick={downloadOru}>Download .hl7</button>
            </div>
          </div>
          <pre className="code comp-pre">{displayHl7(oru.raw)}</pre>

          <div className="comp-ack-bar">
            <button className="btn small primary" disabled={!signed} title={ackHint} onClick={() => simulateAck("AA")}>Simulate MSA|AA (Accept)</button>
            <button className="btn small" disabled={!signed} title={ackHint} onClick={() => simulateAck("AE")}>Simulate MSA|AE (Error)</button>
            <input
              aria-label="NACK error reason"
              value={nackReason}
              onChange={(e) => setNackReason(e.target.value)}
            />
          </div>
          {ack && (
            <div className={"alert " + (ack.ackCode === "AA" ? "ok" : "error")}>
              <strong>MSA|{ack.ackCode}</strong> · Acknowledges <code>{ack.acknowledgedControlId}</code> — {ack.textMessage}
              <pre className="code comp-pre">{displayHl7(ack.raw)}</pre>
            </div>
          )}
        </section>
      </div>

      <EventLogDrawer log={log} />
    </div>
  );
}
