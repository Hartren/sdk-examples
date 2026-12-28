/**
 * Host-side bridge for a single Reporting + Assistant iframe.
 * Implements the embed envelope v1 (source: "hartren-reporting", version: 1) and signs the frame in
 * by answering its token requests with @hartren/auth.
 */
import { createHartrenAuth } from "@hartren/auth";
import { answerFrameTokenRequests, type MessageEventTarget } from "@hartren/auth/frame";
import type { StudyContext, ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import type { UserExchangeResult } from "./tokenExchange.ts";

export const EMBED_SOURCE = "hartren-reporting";
export const EMBED_VERSION = 1;

export type HostEnvelope =
  | {
      readonly source: typeof EMBED_SOURCE;
      readonly version: typeof EMBED_VERSION;
      readonly type: "context.set";
      readonly payload: { readonly study: StudyContext | null; readonly templateId?: string };
    }
  | {
      readonly source: typeof EMBED_SOURCE;
      readonly version: typeof EMBED_VERSION;
      readonly type: "measurements.changed";
      readonly payload: { readonly measurements: readonly ViewerMeasurement[] };
    };

export interface FrameTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** The part of the exchange result the page needs. */
export type HostToken = Pick<UserExchangeResult, "accessToken" | "expiresIn">;

export interface TokenHandoffOptions {
  /**
   * Gets a user token from your own backend, which runs exchangeUserToken for the signed-in user.
   * Each call must get a new token, because one reason to ask again is that the last was rejected.
   * Return null when the user is signed out; throw when the request failed and may be retried.
   */
  readonly fetchToken: () => Promise<HostToken | null>;
  /** Exact origin of the Reporting frame, e.g. "https://reporting.example.hartren.com". */
  readonly frameOrigin: string;
  /** The frame's window: () => iframe.contentWindow. No other window gets a token. */
  readonly frameWindow: () => unknown;
  /** Where to listen. Default: window. */
  readonly window?: MessageEventTarget;
}

/**
 * Answers the frame's token requests. Call it before loading the frame, so the first request is not
 * missed. Returns a function that stops answering.
 */
export function answerTokenRequests({ fetchToken, frameOrigin, frameWindow, window }: TokenHandoffOptions): () => void {
  const auth = createHartrenAuth({ tokenSource: fetchToken });
  const stopAnswering = answerFrameTokenRequests({
    auth,
    allowedOrigins: [frameOrigin],
    isAllowedSource: (source) => source === frameWindow(),
    ...(window ? { window } : {}),
  });
  return () => {
    stopAnswering();
    auth.dispose();
  };
}

export function sendStudyContext(
  target: FrameTarget,
  frameOrigin: string,
  study: StudyContext | null,
  templateId?: string
): HostEnvelope {
  const envelope: HostEnvelope = {
    source: EMBED_SOURCE,
    version: EMBED_VERSION,
    type: "context.set",
    payload: { study, ...(templateId ? { templateId } : {}) },
  };
  target.postMessage(envelope, frameOrigin);
  return envelope;
}

export function sendMeasurements(
  target: FrameTarget,
  frameOrigin: string,
  measurements: readonly ViewerMeasurement[]
): HostEnvelope {
  const envelope: HostEnvelope = {
    source: EMBED_SOURCE,
    version: EMBED_VERSION,
    type: "measurements.changed",
    payload: { measurements },
  };
  target.postMessage(envelope, frameOrigin);
  return envelope;
}
