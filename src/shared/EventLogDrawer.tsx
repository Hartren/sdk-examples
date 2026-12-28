import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { safeJson, EventLog } from "./bus.ts";

export function useEventLog(): EventLog {
  const ref = useRef<EventLog | null>(null);
  if (!ref.current) ref.current = new EventLog();
  return ref.current;
}

export function EventLogDrawer({
  log,
  title = "Live Event Log",
  defaultOpen = false,
}: {
  log: EventLog;
  title?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const entries = useSyncExternalStore(
    (cb) => log.subscribe(cb),
    () => log.snapshot()
  );
  const listRef = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [entries, open]);

  return (
    <div className={"event-log" + (open ? " open" : "")} data-testid="event-log">
      <button type="button" className="event-log-toggle" onClick={() => setOpen((o) => !o)} data-testid="event-log-toggle">
        <span>
          {open ? "▾" : "▸"} {title}
        </span>
        <span className="muted small">{entries.length} events</span>
      </button>
      {open && (
        <div className="event-log-body">
          <ol ref={listRef} className="event-log-list">
            {entries.length === 0 && <li className="muted">Interact with the viewer or reporting panel to see events.</li>}
            {entries.map((e) => (
              <li key={e.id}>
                <time>{e.at.toLocaleTimeString()}</time>
                <span className={"src src-" + e.source}>{e.source}</span>
                <span className="ev-name">{e.name}</span>
                {e.detail !== undefined && <code>{safeJson(e.detail)}</code>}
              </li>
            ))}
          </ol>
          <button type="button" className="link" onClick={() => log.clear()}>
            Clear log
          </button>
        </div>
      )}
    </div>
  );
}
