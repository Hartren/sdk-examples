/**
 * Small helpers shared by the two-frame host page and the two guest frames.
 *
 * Guest -> host status messages are demo-only (they drive the status panel and message log of this
 * example). They are not part of the two-frame protocol.
 */

export const DEMO_STATUS = "demo.two-frame.status";

export type GuestRole = "reporting" | "assistant";

export interface GuestStatus {
  readonly type: typeof DEMO_STATUS;
  readonly role: GuestRole;
  readonly event: string;
  readonly detail?: string;
}

export function guestStatus(role: GuestRole, event: string, detail?: string): GuestStatus {
  return detail === undefined ? { type: DEMO_STATUS, role, event } : { type: DEMO_STATUS, role, event, detail };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readGuestStatus(data: unknown): GuestStatus | null {
  if (!isRecord(data) || data["type"] !== DEMO_STATUS) return null;
  const role = data["role"];
  const event = data["event"];
  if ((role !== "reporting" && role !== "assistant") || typeof event !== "string") return null;
  const detail = data["detail"];
  return typeof detail === "string" ? { type: DEMO_STATUS, role, event, detail } : { type: DEMO_STATUS, role, event };
}

/** Page URL of a guest frame, next to the host page, with the surface and a cache-busting load counter. */
export function guestUrl(page: "reporting.html" | "assistant.html", surface: GuestRole, load: number): string {
  const url = new URL(page, window.location.href);
  url.searchParams.set("surface", surface);
  url.searchParams.set("load", String(load));
  return url.pathname + url.search;
}

export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error("Missing element #" + id);
  return el as T;
}
