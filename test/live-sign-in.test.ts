import test from "node:test";
import assert from "node:assert/strict";
import {
  LiveSignIn,
  displayNameFromAccessToken,
  signInErrorMessage,
  type AuthClientLike,
  type LiveSignInDeps,
  type TokenTarget,
} from "../src/shared/liveSignIn.ts";
import { PopupSignInError } from "@hartren/auth/popup";
import { createHartrenAuth } from "@hartren/auth";
import type { HartrenAuthOptions, TokenSet } from "@hartren/auth";

function jwt(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return b64({ alg: "none" }) + "." + b64(claims) + ".sig";
}

function fakeTarget(initial = { mode: "live", baseUrl: "https://api.hartren.com/api", token: "" }) {
  let snap = { ...initial };
  const listeners = new Set<() => void>();
  const target: TokenTarget = {
    get: () => snap,
    apply(next) {
      snap = { ...next };
      for (const l of listeners) l();
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return { target, snap: () => snap };
}

class FakeAuth implements AuthClientLike {
  token: string | null;
  nextAfterUnauthorized: string | null = null;
  signedOut = false;
  storageOption: unknown;
  private change: Array<() => void> = [];
  private failure: Array<(f: { reason: string; retryable: boolean }) => void> = [];
  constructor(tokens: TokenSet, options: HartrenAuthOptions) {
    this.token = tokens.accessToken;
    this.storageOption = options.storage;
  }
  async getAccessToken() {
    return this.token;
  }
  async handleUnauthorized() {
    this.token = this.nextAfterUnauthorized;
    // Like @hartren/auth: a failed refresh reports why through the failure event.
    if (this.nextAfterUnauthorized === null) {
      const f = this.failureOnUnauthorized ?? { reason: "invalid_grant", retryable: false };
      this.emitFailure(f.reason, f.retryable);
    }
    return this.nextAfterUnauthorized;
  }
  failureOnUnauthorized: { reason: string; retryable: boolean } | null = null;
  signOut() {
    this.signedOut = true;
    this.token = null;
  }
  dispose() {}
  onChange(_listener: (change: { signedIn: boolean }) => void) {
    this.change.push(() => _listener({ signedIn: true }));
    return () => {};
  }
  on(_event: "failure", listener: (f: { reason: string; retryable: boolean }) => void) {
    this.failure.push(listener);
    return () => {};
  }
  emitChange() {
    for (const l of this.change) l();
  }
  emitFailure(reason: string, retryable: boolean) {
    for (const l of this.failure) l({ reason, retryable });
  }
}

function setup(popup: () => Promise<TokenSet>) {
  const t = fakeTarget();
  const created: FakeAuth[] = [];
  const calls: Array<{ baseUrl: string; clientId: string }> = [];
  const deps: LiveSignInDeps = {
    openPopup: (o) => {
      calls.push({ baseUrl: o.baseUrl, clientId: o.clientId });
      return popup();
    },
    createAuth: (o) => {
      const a = new FakeAuth(o.initialTokens ?? { accessToken: "", expiresIn: 0 }, o);
      created.push(a);
      return a;
    },
    clientId: "hartren-ohif",
  };
  return { ...t, session: new LiveSignIn(deps, t.target), created, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("sign-in: applies the access token in live mode and shows the signed-in name", async () => {
  const token = jwt({ name: "Dr. Alex Rivera" });
  const s = setup(async () => ({ accessToken: token, expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  assert.deepEqual(s.calls, [{ baseUrl: "https://api.hartren.com/api", clientId: "hartren-ohif" }]);
  assert.deepEqual(s.snap(), { mode: "live", baseUrl: "https://api.hartren.com/api", token });
  assert.deepEqual(s.session.get(), { kind: "signed-in", label: "Dr. Alex Rivera" });
  // Refresh token stays in memory: storage is disabled.
  assert.equal(s.created[0]?.storageOption, null);
  assert.equal(s.session.ownsToken(token), true);
});

test("sign-in: a refreshed token is published to the API mode store", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  const auth = s.created[0]!;
  auth.token = "a2";
  auth.emitChange();
  await tick();
  assert.equal(s.snap().token, "a2");
  assert.equal(s.session.ownsToken("a2"), true);
});

test("sign-in: 401 refreshes once, and a failed refresh shows session expired and clears the token", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  const auth = s.created[0]!;
  auth.nextAfterUnauthorized = "a2";
  await s.session.noteUnauthorized("a1");
  assert.equal(s.snap().token, "a2");
  assert.equal(s.session.get().kind, "signed-in");

  auth.nextAfterUnauthorized = null;
  await s.session.noteUnauthorized("a2");
  assert.equal(s.snap().token, "");
  assert.deepEqual(s.session.get(), { kind: "expired" });
});

test("sign-in: a refused refresh token ends the session as expired", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  s.created[0]!.emitFailure("invalid_grant", false);
  assert.equal(s.snap().token, "");
  assert.deepEqual(s.session.get(), { kind: "expired" });
  // A transient failure keeps the session.
  const s2 = setup(async () => ({ accessToken: "b1", expiresIn: 3600 }));
  await s2.session.signIn("https://api.hartren.com");
  s2.created[0]!.emitFailure("network", true);
  assert.equal(s2.snap().token, "b1");
  assert.equal(s2.session.get().kind, "signed-in");
});

test("sign-in: sign out clears the session token; a manual paste replaces the session", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600 }));
  await s.session.signIn("https://api.hartren.com");
  s.session.signOut();
  assert.equal(s.snap().token, "");
  assert.deepEqual(s.session.get(), { kind: "signed-out", message: null });
  assert.equal(s.created[0]!.signedOut, true);

  const s2 = setup(async () => ({ accessToken: "a1", expiresIn: 3600 }));
  await s2.session.signIn("https://api.hartren.com");
  s2.target.apply({ mode: "live", baseUrl: "https://api.hartren.com/api", token: "pasted-token" });
  assert.equal(s2.snap().token, "pasted-token");
  assert.deepEqual(s2.session.get(), { kind: "signed-out", message: null });
  assert.equal(s2.session.ownsToken("pasted-token"), false);
  s2.session.signOut();
  // Signing out later never clears a manually pasted token.
  assert.equal(s2.snap().token, "pasted-token");
});

test("sign-in: a closed popup or blocked popup reports a message and leaves the token alone", async () => {
  const s = setup(async () => {
    throw new PopupSignInError("popup_closed");
  });
  s.target.apply({ mode: "live", baseUrl: "https://api.hartren.com/api", token: "env-token" });
  await s.session.signIn("https://api.hartren.com");
  assert.equal(s.snap().token, "env-token");
  const state = s.session.get();
  assert.equal(state.kind, "signed-out");
  assert.match(state.kind === "signed-out" ? state.message ?? "" : "", /closed/);
  assert.match(signInErrorMessage(new PopupSignInError("popup_blocked")) ?? "", /pop-ups/);
});

test("sign-in: display name falls back to email, and unknown tokens give no label", () => {
  assert.equal(displayNameFromAccessToken(jwt({ email: "alex@example.org" })), "alex@example.org");
  assert.equal(displayNameFromAccessToken("not-a-jwt"), null);
  assert.equal(displayNameFromAccessToken(jwt({ sub: "x" })), null);
});

function deferredPopup() {
  let resolve!: (tokens: TokenSet) => void;
  const promise = new Promise<TokenSet>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("sign-in: a background refresh after switching to Built-in Mock keeps Mock mode", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  s.target.apply({ mode: "mock", baseUrl: s.snap().baseUrl, token: s.snap().token });
  const auth = s.created[0]!;
  auth.token = "a2";
  auth.emitChange();
  await tick();
  assert.deepEqual(s.snap(), { mode: "mock", baseUrl: "https://api.hartren.com/api", token: "a2" });
  assert.equal(s.session.ownsToken("a2"), true);
  assert.equal(s.session.get().kind, "signed-in");
});

test("sign-in: a 401 refresh after switching to Built-in Mock keeps Mock mode", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  s.target.apply({ mode: "mock", baseUrl: s.snap().baseUrl, token: "a1" });
  s.created[0]!.nextAfterUnauthorized = "a2";
  await s.session.noteUnauthorized("a1");
  assert.equal(s.snap().mode, "mock");
  assert.equal(s.snap().token, "a2");
});

test("sign-in: a popup that finishes after switching to Built-in Mock does not change mode or token", async () => {
  const d = deferredPopup();
  const s = setup(() => d.promise);
  s.target.apply({ mode: "live", baseUrl: "https://api.hartren.com/api", token: "env-token" });
  const pending = s.session.signIn("https://api.hartren.com");
  assert.equal(s.session.get().kind, "signing-in");
  s.target.apply({ mode: "mock", baseUrl: "https://api.hartren.com/api", token: "env-token" });
  d.resolve({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" });
  await pending;
  assert.deepEqual(s.snap(), { mode: "mock", baseUrl: "https://api.hartren.com/api", token: "env-token" });
  assert.deepEqual(s.session.get(), { kind: "signed-out", message: null });
  assert.equal(s.created.length, 0);
});

test("sign-in: a popup that finishes after a manual token was applied keeps the pasted token", async () => {
  const d = deferredPopup();
  const s = setup(() => d.promise);
  const pending = s.session.signIn("https://api.hartren.com");
  s.target.apply({ mode: "live", baseUrl: "https://api.hartren.com/api", token: "pasted-token" });
  d.resolve({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" });
  await pending;
  assert.deepEqual(s.snap(), { mode: "live", baseUrl: "https://api.hartren.com/api", token: "pasted-token" });
  assert.deepEqual(s.session.get(), { kind: "signed-out", message: null });
  assert.equal(s.session.ownsToken("pasted-token"), false);
});

test("sign-in: a transient refresh failure after a 401 keeps the session and its token", async () => {
  const s = setup(async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }));
  await s.session.signIn("https://api.hartren.com");
  const auth = s.created[0]!;
  auth.nextAfterUnauthorized = null;
  auth.failureOnUnauthorized = { reason: "network", retryable: true };
  await s.session.noteUnauthorized("a1");
  assert.equal(s.snap().token, "a1");
  assert.equal(s.session.get().kind, "signed-in");
  assert.equal(auth.signedOut, false);
  assert.equal(s.session.ownsToken("a1"), true);

  // The library retries later and succeeds: the new token is published.
  auth.token = "a2";
  auth.emitChange();
  await tick();
  assert.equal(s.snap().token, "a2");
});

/** Real @hartren/auth client with a stubbed refresh endpoint, to cover transient failures end to end. */
function realAuthSetup(refresh: () => Promise<Response>) {
  const t = fakeTarget();
  const originalFetch = globalThis.fetch;
  const refreshCalls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    refreshCalls.push(url);
    return refresh();
  };
  const clients: AuthClientLike[] = [];
  const deps: LiveSignInDeps = {
    openPopup: async () => ({ accessToken: "a1", expiresIn: 3600, refreshToken: "r1" }),
    createAuth: (o) => {
      const a = createHartrenAuth({ ...o, autoRefresh: false });
      clients.push(a);
      return a;
    },
    clientId: "hartren-ohif",
  };
  const restore = () => {
    for (const c of clients) c.dispose();
    globalThis.fetch = originalFetch;
  };
  return { ...t, session: new LiveSignIn(deps, t.target), clients, refreshCalls, restore };
}

test("sign-in: real auth client, 401 followed by a network error keeps the session", async () => {
  const s = realAuthSetup(async () => {
    throw new TypeError("fetch failed");
  });
  try {
    await s.session.signIn("https://api.hartren.com");
    assert.equal(s.snap().token, "a1");
    await s.session.noteUnauthorized("a1");
    assert.equal(s.refreshCalls.length, 1);
    assert.equal(s.snap().token, "a1");
    assert.equal(s.snap().mode, "live");
    assert.equal(s.session.get().kind, "signed-in");
    assert.equal(s.session.ownsToken("a1"), true);
  } finally {
    s.restore();
  }
});

test("sign-in: real auth client, 401 followed by a 503 keeps the session", async () => {
  const s = realAuthSetup(async () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
  try {
    await s.session.signIn("https://api.hartren.com");
    await s.session.noteUnauthorized("a1");
    assert.equal(s.refreshCalls.length, 1);
    assert.equal(s.snap().token, "a1");
    assert.equal(s.session.get().kind, "signed-in");
  } finally {
    s.restore();
  }
});

test("sign-in: real auth client, 401 followed by a refused refresh token ends the session", async () => {
  const s = realAuthSetup(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }));
  try {
    await s.session.signIn("https://api.hartren.com");
    await s.session.noteUnauthorized("a1");
    assert.equal(s.snap().token, "");
    assert.deepEqual(s.session.get(), { kind: "expired" });
  } finally {
    s.restore();
  }
});

test("sign-in: real auth client, 401 followed by a successful refresh publishes the new token", async () => {
  const s = realAuthSetup(
    async () =>
      new Response(JSON.stringify({ access_token: "a2", refresh_token: "r2", expires_in: 3600, token_type: "Bearer" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
  );
  try {
    await s.session.signIn("https://api.hartren.com");
    await s.session.noteUnauthorized("a1");
    assert.equal(s.snap().token, "a2");
    assert.equal(s.session.get().kind, "signed-in");
  } finally {
    s.restore();
  }
});
