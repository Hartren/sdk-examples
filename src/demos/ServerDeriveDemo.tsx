import { useEffect, useRef, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { DEMO_SESSION, DERIVE_CASES, DeriveRunError, runDeriveInBrowser, type DeriveKind, type DeriveRunResult } from "./serverDerive.ts";
import { useApiMode } from "../shared/apiMode.tsx";

export function ServerDeriveDemo() {
  const api = useApiMode();
  const [caseId, setCaseId] = useState(DERIVE_CASES[0].id);
  const [dictation, setDictation] = useState(DERIVE_CASES[0].dictation);
  const [measurements, setMeasurements] = useState(DERIVE_CASES[0].measurements.join("\n"));
  const [kind, setKind] = useState<DeriveKind>("impression");
  const [session, setSession] = useState(DEMO_SESSION);
  const [record, setRecord] = useState(true);
  const [result, setResult] = useState<DeriveRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const runRef = useRef<AbortController | null>(null);

  // A result belongs to the inputs it was made from: any change clears it and stops a run in progress.
  useEffect(() => {
    setResult(null);
    setError(null);
    setBusy(false);
    return () => runRef.current?.abort();
  }, [caseId, dictation, measurements, kind, session, record, api.mode, api.baseUrl, api.token]);

  const pickCase = (id: string) => {
    setCaseId(id);
    const c = DERIVE_CASES.find((x) => x.id === id);
    if (c) {
      setDictation(c.dictation);
      setMeasurements(c.measurements.join("\n"));
    }
  };

  const run = async () => {
    const run = new AbortController();
    runRef.current = run;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await runDeriveInBrowser({
        apiBaseUrl: api.baseUrl,
        kind,
        dictation,
        measurements: measurements
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        record,
        live: api.mode === "live",
        token: api.token,
        session,
        signal: run.signal,
      });
      if (!run.signal.aborted) setResult(r);
    } catch (err) {
      if (run.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
      if (err instanceof DeriveRunError) setResult(err.result);
    } finally {
      if (!run.signal.aborted) setBusy(false);
    }
  };

  return (
    <div className="demo-page">
      <DemoHeader
        title="Server-Only Derive"
        subtitle={
          "A backend calls POST /StructuredReport/Derive and decides whether to record the result. " +
          (api.mode === "live" ? "Live mode: requests go to " + api.baseUrl + "." : "Mock mode: an in-browser fake server answers each request.")
        }
      />
      <div className="split derive">
        <section className="panel derive-form">
          <label className="field">
            <span>Sample case</span>
            <select value={caseId} onChange={(e) => pickCase(e.target.value)} data-testid="derive-case">
              {DERIVE_CASES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Dictation</span>
            <textarea rows={5} value={dictation} onChange={(e) => setDictation(e.target.value)} data-testid="derive-dictation" />
          </label>
          <label className="field">
            <span>Measurements (one per line)</span>
            <textarea rows={3} value={measurements} onChange={(e) => setMeasurements(e.target.value)} />
          </label>
          <div className="row">
            <label className="field inline">
              <span>Derive</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as DeriveKind)} data-testid="derive-kind">
                <option value="impression">Impression</option>
                <option value="recommendation">Recommendation</option>
                <option value="friendlySummary">Friendly summary</option>
              </select>
            </label>
            <label className="toggle">
              <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} />
              Record derived item on the report
            </label>
          </div>
          {api.mode === "live" ? (
            <>
              <label className="field">
                <span>Session ID (session)</span>
                <input value={session} onChange={(e) => setSession(e.target.value)} data-testid="derive-session" />
              </label>
              <p className="muted small">Each run creates a new report in this session.</p>
            </>
          ) : (
            <p className="muted small">The mock only repeats your findings. The real API writes the text with a model.</p>
          )}
          <button type="button" className="btn primary" onClick={run} disabled={busy} data-testid="derive-run">
            {busy ? "Deriving…" : "✨ Derive Structured Report"}
          </button>
          {error && <div className="alert error">{error}</div>}
          <p className="muted small">
            Prefer a terminal? Run <code>npm run example:derive</code> to execute the same flow as a Node script.
          </p>
        </section>

        <section className="panel" data-testid="derive-result">
          <h2>Structured result</h2>
          {!result && !error && <p className="muted">Click “Derive Structured Report” to see the result and the HTTP trace.</p>}
          {result && result.derived.itemType && (
            <div className="derived-card">
              <div className="tray-head">
                <span>{result.derived.itemType}</span>
                <span className={"pill " + (result.recorded ? "ok" : "")}>{result.recorded ? "Recorded on report" : "Not recorded"}</span>
              </div>
              <pre className="derived-text">{result.derived.itemText}</pre>
            </div>
          )}
          {result && result.trace.length > 0 && (
            <>
              <h3>HTTP request / response trace</h3>
              <div className="trace-list">
                {result.trace.map((t, i) => (
                  <details key={i} className="trace" open={t.step.startsWith("4.") || t.status < 200 || t.status >= 300}>
                    <summary>
                      <span className={"pill " + (t.status >= 200 && t.status < 300 ? "ok" : "bad")}>{t.status || "ERR"}</span>
                      <span>
                        <span className="trace-step">{t.step}</span>
                        <code>
                          {t.method} {t.url.replace(/^https?:\/\/[^/]+/, "")}
                        </code>
                      </span>
                    </summary>
                    <div className="trace-cols">
                      <div>
                        <div className="muted small">Request</div>
                        <pre>{JSON.stringify(t.request, null, 2)}</pre>
                      </div>
                      <div>
                        <div className="muted small">Response</div>
                        <pre>{JSON.stringify(t.response, null, 2)}</pre>
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
