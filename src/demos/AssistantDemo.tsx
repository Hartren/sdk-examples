import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { useApiMode } from "../shared/apiMode.tsx";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import { QuestionBox } from "../shared/QuestionBox.tsx";
import { AUDIO_ACCEPT } from "../assistant/assistantApi.ts";
import { DICTATION_CHUNKS, QUICK_COMMANDS, SECTION_LABELS, applySuggestionToReport, type ReportSectionKey } from "../assistant/assistantModel.ts";
import { AssistantSessionStore } from "../assistant/assistantSession.ts";

/** Outside the component, so the work is still there after visiting another demo. */
const store = new AssistantSessionStore();
if (typeof window !== "undefined") window.addEventListener("pagehide", () => store.closeSession());

const REPORT_FIELDS: readonly { readonly key: ReportSectionKey; readonly rows: number; readonly placeholder?: string }[] = [
  { key: "indication", rows: 2 },
  { key: "findings", rows: 4, placeholder: "Use Assistant to structure dictated findings..." },
  { key: "impression", rows: 3, placeholder: "Click Summarize Impression..." },
  { key: "recommendation", rows: 2, placeholder: "Click Draft Fleischner follow-up..." },
];

/** Scrolls a list to its newest item. A long item is shown from its start. */
function useNewestInView<T extends HTMLElement>(count: number) {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const last = list?.lastElementChild;
    if (list && last) list.scrollTop += last.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [count]);
  return ref;
}

const clock = (sec: number): string => String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");

export function AssistantDemo() {
  const { mode, baseUrl, token } = useApiMode();
  const { chunks, played, streaming, report, prompt, messages, pending, notice, askReset, liveSessionId } = useSyncExternalStore(
    store.subscribe,
    store.get
  );
  const chatRef = useNewestInView<HTMLDivElement>(messages.length);
  const dictationRef = useNewestInView<HTMLUListElement>(chunks.length);
  const resetRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => store.connect({ mode, baseUrl, token }), [mode, baseUrl, token]);

  useEffect(() => {
    if (!streaming) return;
    const timer = window.setInterval(() => store.playNext(), 900);
    return () => window.clearInterval(timer);
  }, [streaming]);
  useEffect(() => () => store.pause(), []);

  const busy = pending !== null;
  const allPlayed = played >= DICTATION_CHUNKS.length;
  const audioFiles = chunks.filter((c) => c.fileName).length;
  const reset = (confirmed: boolean) => {
    store.reset(confirmed);
    if (confirmed) resetRef.current?.focus();
  };

  return (
    <div className="demo-page">
      <DemoHeader
        title="Assistant & Audio Transcription"
        subtitle="Stream radiology voice dictation, transcribe audio files, type commands or clinical questions for Hartren Assistant, and insert structured findings into a report."
      >
        <span className={"pill " + (streaming ? "ok" : "")}>
          {streaming ? "Streaming dictation..." : played + " / " + DICTATION_CHUNKS.length + " chunks"}
          {audioFiles > 0 && " + " + audioFiles + (audioFiles === 1 ? " audio file" : " audio files")}
        </span>
        {mode === "live" && (
          <span className="pill">{liveSessionId ? "Live session " + liveSessionId : "Live session starts on first turn"}</span>
        )}
      </DemoHeader>

      <div className="comp-notice" role={notice?.kind === "error" ? "alert" : "status"} data-testid="assistant-notice">
        {notice && <div className={"alert " + notice.kind}>{notice.text}</div>}
      </div>

      <div className="comp-grid-3">
        <section className="comp-card">
          <h3>1. Dictation & Audio Transcription</h3>
          <div className="comp-actions">
            <button type="button" className="btn primary" disabled={allPlayed} onClick={() => store.toggleStream()}>
              {streaming ? "Pause Stream" : "Stream Dictation"}
            </button>
            <button type="button" className="btn" disabled={allPlayed} onClick={() => store.playNext()}>
              + Next Chunk
            </button>
            <button type="button" className="btn" ref={resetRef} onClick={() => reset(false)}>
              Reset
            </button>
          </div>
          {askReset && (
            <QuestionBox
              text="Reset clears the report, the chat and the uploaded transcripts."
              cancel="Keep my work"
              onCancel={() => {
                store.cancelReset();
                resetRef.current?.focus();
              }}
            >
              <button type="button" className="btn small tb-danger" onClick={() => reset(true)}>
                Reset everything
              </button>
            </QuestionBox>
          )}

          <ul className="comp-transcript-list" ref={dictationRef} tabIndex={0} aria-label="Dictation">
            {chunks.map((c) => (
              <li key={c.id}>
                <div className="comp-chunk-meta">
                  {c.timestampSec !== undefined ? <time>{clock(c.timestampSec)}</time> : <span>Audio file</span>}
                  {c.confidence !== undefined && <span className="pill">{Math.round(c.confidence * 100)}%</span>}
                </div>
                <p>{c.text}</p>
              </li>
            ))}
          </ul>

          <label className="comp-file-label">
            <span>
              Transcribe audio file (<code>POST /api/speech/filetranscription</code>)
            </span>
            <input
              type="file"
              accept={AUDIO_ACCEPT}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Cleared, so the same file can be chosen again.
                e.target.value = "";
                if (file) void store.upload(file);
              }}
            />
          </label>
        </section>

        <section className="comp-card">
          <h3>2. Hartren Assistant Side Panel</h3>
          <div className="comp-event-chips">
            {QUICK_COMMANDS.map((cmd) => (
              <button type="button" key={cmd.id} className="btn small" disabled={busy} onClick={() => void store.ask(cmd.prompt)}>
                {cmd.label}
              </button>
            ))}
          </div>

          <div className="comp-chat-log" ref={chatRef} role="log" tabIndex={0} aria-label="Assistant chat">
            {messages.map((m) => {
              const inserted = m.suggestion && applySuggestionToReport(report, m.suggestion) === report;
              return (
                <div key={m.id} className={"comp-chat-msg " + m.role}>
                  <div className="comp-chat-role">{m.role === "user" ? "Radiologist" : "Assistant"}</div>
                  <p>{m.text}</p>
                  {m.suggestion && (
                    <div className="comp-suggestion">
                      <pre className="code">{m.suggestion.text}</pre>
                      {/* aria-disabled keeps the keyboard focus on the button after inserting. */}
                      <button type="button" className="btn small primary" aria-disabled={inserted} onClick={() => store.insert(m.suggestion!)}>
                        {inserted ? "Already in " + SECTION_LABELS[m.suggestion.section] : m.suggestion.label}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <form
            className="dictate-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void store.ask();
            }}
          >
            <input
              aria-label="Question or command for the Assistant"
              placeholder="Ask Assistant or type a command..."
              value={prompt}
              onChange={(e) => store.setPrompt(e.target.value)}
            />
            <button type="submit" disabled={busy || !prompt.trim()}>Send</button>
          </form>
        </section>

        <section className="comp-card">
          <h3>3. Live Report Draft</h3>
          {REPORT_FIELDS.map(({ key, rows, placeholder }) => (
            <label key={key} className="comp-field">
              {SECTION_LABELS[key]}
              <textarea rows={rows} value={report[key]} placeholder={placeholder} onChange={(e) => store.editReport(key, e.target.value)} />
            </label>
          ))}
          <p className="muted">AI drafts assist; a qualified clinician reviews and signs the final report.</p>
        </section>
      </div>

      <EventLogDrawer log={store.log} />
    </div>
  );
}
