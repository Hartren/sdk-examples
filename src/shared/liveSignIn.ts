/**
 * "Sign in with Hartren" for Live Hartren API mode.
 *
 * Uses the Hartren popup sign-in from `@hartren/auth/popup`: OAuth 2.0 authorization code with PKCE
 * (S256). A popup opens the Hartren sign-in page, the user signs in, picks a tenant and approves this
 * page's origin, and the popup posts the code back to this window (no callback page). The code is
 * redeemed at `{baseUrl}/oauth/token`.
 *
 * `createHartrenAuth` then keeps the access token in memory and refreshes it before it expires and
 * once after a 401. The refresh token is kept in memory only (`storage: null`): nothing is written to
 * browser storage, so a reload ends the session.
 *
 * The current access token is published to the shared API mode store, so every demo uses it.
 */
import { createHartrenAuth, type HartrenAuthOptions, type TokenSet } from "@hartren/auth";
import { PopupSignInError, signInWithPopup, type PopupSignInOptions } from "@hartren/auth/popup";
import { normalizeApiBaseUrl } from "../config.ts";

/** Public client id the examples sign in as. Override with VITE_HARTREN_SIGN_IN_CLIENT_ID. */
export const DEFAULT_SIGN_IN_CLIENT_ID = "hartren-ohif";

export const SESSION_EXPIRED_MESSAGE = "Session expired — sign in again.";

export type LiveSignInState =
  | { readonly kind: "signed-out"; readonly message: string | null }
  | { readonly kind: "signing-in" }
  | { readonly kind: "signed-in"; readonly label: string | null }
  | { readonly kind: "expired" };

/** The part of the `@hartren/auth` client this module uses. */
export interface AuthClientLike {
  getAccessToken(): Promise<string | null>;
  handleUnauthorized(rejectedToken?: string | null): Promise<string | null>;
  signOut(): void;
  dispose(): void;
  onChange(listener: (change: { signedIn: boolean }) => void): () => void;
  on(event: "failure", listener: (failure: { reason: string; retryable: boolean }) => void): () => void;
}

export interface LiveSignInDeps {
  openPopup(options: PopupSignInOptions): Promise<TokenSet>;
  createAuth(options: HartrenAuthOptions): AuthClientLike;
  clientId: string;
}

export interface TokenTarget {
  get(): { mode: string; baseUrl: string; token: string };
  apply(next: { mode: "mock" | "live"; baseUrl: string; token: string }): void;
  subscribe(listener: () => void): () => void;
}

/** Reads the `name` claim from an access token for the "Signed in as" label. Display only; never verified here. */
export function displayNameFromAccessToken(token: string): string | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof claims !== "object" || claims === null) return null;
    const record = claims as Record<string, unknown>;
    for (const key of ["name", "preferred_username", "email"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return null;
  } catch {
    return null;
  }
}

/** Plain-language message for a failed popup sign-in. Never includes codes or tokens. */
export function signInErrorMessage(error: unknown): string | null {
  const code = error instanceof PopupSignInError ? error.code : "";
  switch (code) {
    case "popup_blocked":
      return "Your browser blocked the sign-in window. Allow pop-ups for this site, then try again.";
    case "popup_closed":
      return "The sign-in window was closed before sign-in finished.";
    case "access_denied":
      return "Sign-in was declined. Try again, or paste a bearer token instead.";
    case "timeout":
      return "Sign-in took too long. Try again.";
    case "aborted":
      return null;
    case "network":
      return "Could not reach the Hartren API to finish sign-in. Check the API base URL and try again.";
    default:
      return "Sign-in did not finish. Try again, or paste a bearer token instead.";
  }
}

export class LiveSignIn {
  private state: LiveSignInState = { kind: "signed-out", message: null };
  private readonly listeners = new Set<() => void>();
  private auth: AuthClientLike | null = null;
  private unsubscribers: Array<() => void> = [];
  /** Access token this session last published, to tell our own updates from a manual paste. */
  private published: string | null = null;
  private baseUrl = "";
  private handling401 = false;
  private readonly deps: LiveSignInDeps;
  private readonly target: TokenTarget;

  constructor(deps: LiveSignInDeps, target: TokenTarget) {
    this.deps = deps;
    this.target = target;
    target.subscribe(() => this.onTargetChange());
  }

  get = (): LiveSignInState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(next: LiveSignInState): void {
    this.state = next;
    for (const l of this.listeners) l();
  }

  /**
   * Publishes `token` to the shared store. A completed sign-in switches to Live mode. A later refresh
   * keeps the current mode, so a refresh never switches the app back to Live after the user chose
   * Built-in Mock.
   */
  private publish(token: string, intent: "sign-in" | "refresh"): void {
    this.published = token;
    const snap = this.target.get();
    const mode = intent === "sign-in" || snap.mode !== "mock" ? "live" : "mock";
    if (snap.token !== token || snap.mode !== mode || snap.baseUrl !== this.baseUrl) {
      this.target.apply({ mode, baseUrl: this.baseUrl, token });
    }
  }

  private dropAuth(): void {
    for (const u of this.unsubscribers) u();
    this.unsubscribers = [];
    if (this.auth) {
      this.auth.signOut();
      this.auth.dispose();
      this.auth = null;
    }
  }

  /** Forget the sign-in session. Clears the published token when it is still the session's token. */
  private end(next: LiveSignInState, clearToken: boolean): void {
    const wasPublished = this.published;
    this.dropAuth();
    this.published = null;
    if (clearToken && wasPublished !== null && this.target.get().token === wasPublished) {
      const snap = this.target.get();
      this.target.apply({ mode: snap.mode === "mock" ? "mock" : "live", baseUrl: snap.baseUrl, token: "" });
    }
    this.set(next);
  }

  /** A manual paste, Apply, or base URL change replaced the session token: stop managing it. */
  private onTargetChange(): void {
    if (this.published === null) return;
    const snap = this.target.get();
    if (snap.token !== this.published || snap.baseUrl !== this.baseUrl) {
      this.dropAuth();
      this.published = null;
      if (this.state.kind !== "signed-out") this.set({ kind: "signed-out", message: null });
    }
  }

  /**
   * Opens the sign-in popup. Call directly from a click handler: the popup opens before anything is
   * awaited. `baseUrlInput` is the API base URL typed in the Configure panel.
   */
  signIn(baseUrlInput: string): Promise<void> {
    if (this.state.kind === "signing-in") return Promise.resolve();
    const baseUrl = normalizeApiBaseUrl(baseUrlInput);
    let pending: Promise<TokenSet>;
    try {
      pending = this.deps.openPopup({ baseUrl, clientId: this.deps.clientId });
    } catch (error) {
      pending = Promise.reject(error);
    }
    const before = this.state;
    const startedWith = { ...this.target.get() };
    this.set({ kind: "signing-in" });
    return pending.then(
      async (tokens) => {
        // The user switched mode, changed the base URL, or applied a token while the popup was open:
        // keep their choice and drop this sign-in result.
        const now = this.target.get();
        if (
          now.mode !== startedWith.mode ||
          now.token !== startedWith.token ||
          now.baseUrl !== startedWith.baseUrl
        ) {
          if (this.state.kind === "signing-in") {
            this.set(before);
          }
          return;
        }
        this.dropAuth();
        this.baseUrl = baseUrl;
        const auth = this.deps.createAuth({ baseUrl, initialTokens: tokens, storage: null });
        this.auth = auth;
        this.unsubscribers.push(
          auth.onChange(() => {
            void this.syncToken(auth);
          }),
          auth.on("failure", (failure) => {
            if (this.auth !== auth) return;
            if (!failure.retryable && failure.reason !== "no_session") this.end({ kind: "expired" }, true);
          })
        );
        const token = (await auth.getAccessToken()) ?? tokens.accessToken;
        if (this.auth !== auth) return;
        // Same check again: the user may have changed mode or token while the token was being read.
        const later = this.target.get();
        if (
          later.mode !== startedWith.mode ||
          later.token !== startedWith.token ||
          later.baseUrl !== startedWith.baseUrl
        ) {
          this.dropAuth();
          this.published = null;
          if (this.state.kind === "signing-in") {
            this.set(before);
          }
          return;
        }
        this.publish(token, "sign-in");
        this.set({ kind: "signed-in", label: displayNameFromAccessToken(token) });
      },
      (error: unknown) => {
        const message = signInErrorMessage(error);
        if (this.state.kind === "signing-in") this.set({ kind: "signed-out", message });
      }
    );
  }

  /** Publishes a refreshed access token so every demo uses the new one. */
  private async syncToken(auth: AuthClientLike): Promise<void> {
    if (this.auth !== auth || this.state.kind !== "signed-in") return;
    const token = await auth.getAccessToken();
    if (this.auth !== auth || this.state.kind !== "signed-in" || !token) return;
    this.publish(token, "refresh");
  }

  signOut(): void {
    this.end({ kind: "signed-out", message: null }, true);
  }

  /**
   * Called when the Hartren API answered 401 with the session's token. Refreshes once; when the
   * session cannot be refreshed, clears the token and shows "Session expired — sign in again."
   */
  async noteUnauthorized(rejectedToken: string): Promise<void> {
    const auth = this.auth;
    if (!auth || this.published === null || rejectedToken !== this.published || this.handling401) return;
    this.handling401 = true;
    try {
      // `handleUnauthorized()` resolves null both when the session is gone and when the refresh
      // failed transiently (network error or 5xx). In the transient case the library keeps the
      // session and reports a retryable `failure`, so only a non-retryable failure ends the session.
      let transient = false;
      const off = auth.on("failure", (failure) => {
        if (failure.retryable) transient = true;
      });
      let next: string | null;
      try {
        next = await auth.handleUnauthorized(rejectedToken);
      } finally {
        off();
      }
      if (this.auth !== auth) return;
      if (next) {
        this.publish(next, "refresh");
      } else if (!transient) {
        this.end({ kind: "expired" }, true);
      }
    } finally {
      this.handling401 = false;
    }
  }

  /** True when `token` is the access token this sign-in session published. */
  ownsToken(token: string): boolean {
    return this.published !== null && this.published === token;
  }
}
