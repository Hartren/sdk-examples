/**
 * Embed envelope v1 used between a host page and the Reporting iframe.
 *
 * This is the @hartren/reporting embed contract: every message is
 * { source: "hartren-reporting", version: 1, type, payload }.
 *
 *   Host page -> Reporting frame:  context.set, measurements.changed
 *   Reporting frame -> host page:  ready, report.drafted, report.updated, report.signed,
 *                                  auth.required, measurement.focus, error
 *
 * A message is accepted only from the expected origin, with this source and version 1, a type
 * allowed for the direction it arrived from, and a payload of the right shape.
 *
 * The demo adds messages of its own, which are not part of the SDK contract:
 *   demo.api.config (host -> frame), demo.api.trace (frame -> host): the frame follows the top-bar
 *     Live/Mock switch.
 *   demo.measurement.remove, demo.measurements.clear (frame -> host): the user removed one or all
 *     measurements in the panel, so the host removes them from its viewer too.
 *   demo.layout.changed (frame -> host): the user collapsed, docked or expanded the panel, so the
 *     host gives the frame less or more room.
 */
import { PANEL_LAYOUTS, type PanelLayout } from "../reporting/mockReportingApi.ts";
import type { StudyContext, ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import { isViewerAnnotation } from "../viewer/mockViewerAdapter.ts";

export const EMBED_SOURCE = "hartren-reporting";
export const EMBED_VERSION = 1;

export const HOST_MESSAGE_TYPES = ["context.set", "measurements.changed"] as const;
export const WIDGET_MESSAGE_TYPES = [
  "ready",
  "report.drafted",
  "report.updated",
  "report.signed",
  "auth.required",
  "measurement.focus",
  "error",
] as const;
export const DEMO_MESSAGE_TYPES = [
  "demo.api.config",
  "demo.api.trace",
  "demo.measurement.remove",
  "demo.measurements.clear",
  "demo.layout.changed",
] as const;

export type HostMessageType = (typeof HOST_MESSAGE_TYPES)[number];
export type WidgetMessageType = (typeof WIDGET_MESSAGE_TYPES)[number];
export type DemoMessageType = (typeof DEMO_MESSAGE_TYPES)[number];
export type EmbedType = HostMessageType | WidgetMessageType | DemoMessageType;

/** Which side sent the message being read. */
export type Direction = "from-host" | "from-frame";

export interface EmbedEnvelope<T = unknown> {
  readonly source: typeof EMBED_SOURCE;
  readonly version: typeof EMBED_VERSION;
  readonly type: EmbedType;
  readonly payload: T;
}

export function envelope<T>(type: EmbedType, payload: T): EmbedEnvelope<T> {
  return { source: EMBED_SOURCE, version: EMBED_VERSION, type, payload };
}

export interface ContextPayload {
  readonly study: StudyContext | null;
  readonly templateId?: string;
  readonly reportId?: string;
}

export interface MeasurementsPayload {
  readonly measurements: readonly unknown[];
}

/** Demo-only: host tells the embedded Reporting frame which API mode, base URL and token to use. */
export interface ApiConfigPayload {
  readonly mode: "mock" | "live";
  readonly baseUrl: string;
  readonly token: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const str = (value: unknown): boolean => typeof value === "string" && value !== "";

/** Payload shape check, matching what the SDK accepts for each type. */
function validPayload(type: EmbedType, p: Record<string, unknown>): boolean {
  switch (type) {
    case "context.set":
      return p["study"] === null || isRecord(p["study"]);
    case "measurements.changed":
      return Array.isArray(p["measurements"]);
    case "ready":
      return p["version"] === EMBED_VERSION;
    case "report.drafted":
    case "report.updated":
    case "report.signed":
      return str(p["reportId"]);
    case "auth.required":
      return true;
    case "measurement.focus":
    case "demo.measurement.remove":
      return str(p["measurementId"]);
    case "error":
      return str(p["code"]) && typeof p["message"] === "string";
    case "demo.api.config":
    case "demo.api.trace":
    case "demo.measurements.clear":
      return true;
    case "demo.layout.changed":
      return PANEL_LAYOUTS.includes(p["layout"] as PanelLayout);
  }
}

/**
 * The usable measurements in a received list. As in the SDK, an entry without an id, kind or image is
 * dropped, and so is any key outside the contract unless the demo viewer's own fields are complete.
 */
export function measurementsFrom(list: readonly unknown[]): ViewerMeasurement[] {
  return list.flatMap((raw): ViewerMeasurement[] => {
    if (!isRecord(raw) || !str(raw["id"]) || !str(raw["kind"]) || !isRecord(raw["image"])) return [];
    const image = raw["image"];
    if (!str(image["studyInstanceUid"]) || !str(image["seriesInstanceUid"]) || !str(image["sopInstanceUid"])) return [];
    const m = raw as unknown as ViewerMeasurement;
    const { label, value, unit } = raw;
    const contract: ViewerMeasurement = {
      id: m.id,
      kind: m.kind,
      image: m.image,
      ...(typeof label === "string" && label ? { label } : {}),
      ...(typeof value === "number" && Number.isFinite(value) ? { value } : {}),
      ...(typeof unit === "string" && unit ? { unit } : {}),
    };
    return [isViewerAnnotation(m) ? { ...m, ...contract } : contract];
  });
}

function allowedTypes(direction: Direction): readonly string[] {
  return direction === "from-host"
    ? [...HOST_MESSAGE_TYPES, "demo.api.config"]
    : [...WIDGET_MESSAGE_TYPES, "demo.api.trace", "demo.measurement.remove", "demo.measurements.clear", "demo.layout.changed"];
}

/**
 * Accept only messages from expectedOrigin that carry a valid envelope for the given direction.
 * direction "from-frame" reads messages the host page received from the Reporting frame;
 * direction "from-host" reads messages the frame received from the host page.
 */
export function readEnvelope(event: MessageEvent, expectedOrigin: string, direction: Direction): EmbedEnvelope | null {
  if (event.origin !== expectedOrigin) return null;
  const data: unknown = event.data;
  if (!isRecord(data)) return null;
  if (data["source"] !== EMBED_SOURCE || data["version"] !== EMBED_VERSION) return null;
  const type = data["type"];
  if (typeof type !== "string" || !allowedTypes(direction).includes(type)) return null;
  const payload = data["payload"];
  if (!isRecord(payload) || !validPayload(type as EmbedType, payload)) return null;
  return data as unknown as EmbedEnvelope;
}
