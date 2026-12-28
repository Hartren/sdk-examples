/**
 * App wiring for "Sign in with Hartren": one session bound to the shared API mode store, plus the
 * 401 watch. Kept apart from liveSignIn.ts so the session logic can be unit-tested in Node.
 */
import { apiModeStore } from "./apiMode.tsx";
import { LiveSignIn, type TokenTarget } from "./liveSignIn.ts";
import { createHartrenAuth } from "@hartren/auth";
import { signInWithPopup } from "@hartren/auth/popup";
import { DEFAULT_SIGN_IN_CLIENT_ID } from "./liveSignIn.ts";

function readClientId(): string {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const raw = env?.VITE_HARTREN_SIGN_IN_CLIENT_ID;
  return typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_SIGN_IN_CLIENT_ID;
}

const storeTarget: TokenTarget = {
  get: () => apiModeStore.get(),
  apply: (next) => apiModeStore.apply(next),
  subscribe: (l) => apiModeStore.subscribe(l),
};

export const liveSignIn = new LiveSignIn(
  {
    openPopup: (options) => signInWithPopup(options),
    createAuth: (options) => createHartrenAuth(options),
    clientId: readClientId(),
  },
  storeTarget
);

function bearerOf(init: RequestInit | undefined, input: RequestInfo | URL): string | null {
  const fromHeaders = (h: HeadersInit | undefined): string | null => {
    if (!h) return null;
    const value = new Headers(h).get("authorization");
    return value && /^Bearer\s+/i.test(value) ? value.replace(/^Bearer\s+/i, "").trim() : null;
  };
  const direct = fromHeaders(init?.headers);
  if (direct) return direct;
  if (typeof Request !== "undefined" && input instanceof Request) return fromHeaders(input.headers);
  return null;
}

/**
 * Watches API responses so a 401 sent with the sign-in session's token triggers one refresh, or the
 * "Session expired" cue. Install once, before any demo creates its API client.
 */
export function installUnauthorizedWatch(
  session: LiveSignIn = liveSignIn,
  target: Pick<TokenTarget, "get"> = apiModeStore
): void {
  const original = globalThis.fetch;
  if (typeof original !== "function") return;
  const watched: typeof fetch = async (input, init) => {
    const response = await original.call(globalThis, input, init);
    if (response.status === 401) {
      try {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const apiOrigin = new URL(target.get().baseUrl).origin;
        const base = typeof globalThis.location?.href === "string" ? globalThis.location.href : undefined;
        if (new URL(url, base).origin === apiOrigin) {
          const bearer = bearerOf(init, input);
          if (bearer && session.ownsToken(bearer)) void session.noteUnauthorized(bearer);
        }
      } catch {
        // Never let the watch break a request.
      }
    }
    return response;
  };
  globalThis.fetch = watched;
}
