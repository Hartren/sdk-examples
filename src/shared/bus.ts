/** Tiny event log used by the "Live Event Log" drawer in each demo. */

export type LogSource = "viewer" | "reporting" | "host" | "postMessage" | "dom" | "api";

export interface LogEntry {
  readonly id: number;
  readonly at: Date;
  readonly source: LogSource;
  readonly name: string;
  readonly detail?: unknown;
}

export class EventLog {
  private entries: LogEntry[] = [];
  private seq = 0;
  private readonly listeners = new Set<() => void>();

  push(source: LogSource, name: string, detail?: unknown): void {
    this.seq += 1;
    this.entries = [...this.entries.slice(-199), { id: this.seq, at: new Date(), source, name, detail }];
    for (const l of this.listeners) l();
  }

  clear(): void {
    this.entries = [];
    for (const l of this.listeners) l();
  }

  snapshot(): readonly LogEntry[] {
    return this.entries;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export function safeJson(value: unknown, max = 600): string {
  if (value === undefined) return "";
  let text: string;
  try {
    text = JSON.stringify(value, (_k, v) => (typeof v === "function" ? undefined : v));
  } catch {
    text = String(value);
  }
  return text.length > max ? text.slice(0, max) + "…" : text;
}

/**
 * Shared trace of live Hartren API calls. Reporting widgets that have no event log of their own
 * (iframe guest, <hartren-reporting> web component) publish here, and the host demo's event log
 * mirrors the entries.
 */
export const liveApiTrace = new EventLog();

/** Mirror entries added to `source` after this call into `target`. Returns an unsubscribe function. */
export type LogSink = Pick<EventLog, "push">;

export function mirrorLog(source: EventLog, target: LogSink): () => void {
  let seen = source.snapshot().at(-1)?.id ?? 0;
  return source.subscribe(() => {
    for (const e of source.snapshot()) {
      if (e.id > seen) {
        seen = e.id;
        target.push(e.source, e.name, e.detail);
      }
    }
  });
}
