import test from "node:test";
import assert from "node:assert/strict";
import { frameTokenSource, type FrameMessageEvent } from "@hartren/auth/frame";
import { answerTokenRequests, type HostToken } from "../iframe/src/frameHost.ts";

const HOST = "https://host.example.org";
const FRAME = "https://reporting.example.hartren.com";

class StandInWindow {
  listeners = new Set<(event: FrameMessageEvent) => void>();
  addEventListener(_type: "message", listener: (event: FrameMessageEvent) => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "message", listener: (event: FrameMessageEvent) => void) {
    this.listeners.delete(listener);
  }
}

/** A host page and one window that asks it for tokens with the SDK's own frame code. */
function setup(fetchToken: () => Promise<HostToken | null>, { origin = FRAME, isFrame = true } = {}) {
  const host = new StandInWindow();
  const asker = new StandInWindow();
  const replies: Array<{ data: unknown; targetOrigin: string }> = [];
  const askerWindow = {
    postMessage(data: unknown, targetOrigin: string) {
      replies.push({ data, targetOrigin });
      asker.listeners.forEach((listener) => listener({ data, origin: HOST, source: hostWindow }));
    },
  };
  const hostWindow = {
    postMessage: (data: unknown) => host.listeners.forEach((listener) => listener({ data, origin, source: askerWindow })),
  };
  const stop = answerTokenRequests({
    fetchToken,
    frameOrigin: FRAME,
    frameWindow: () => (isFrame ? askerWindow : {}),
    window: host,
  });
  const ask = frameTokenSource({ allowedOrigins: [HOST], target: () => hostWindow, window: asker, timeoutMs: 100 });
  return { ask, stop, replies };
}

test("the frame gets the backend's token, sent only to its own origin", async () => {
  const { ask, stop, replies } = setup(async () => ({ accessToken: "jwt-1", expiresIn: 900 }));
  const token = await ask();
  assert.equal(token?.accessToken, "jwt-1");
  assert.ok(token.expiresIn > 890 && token.expiresIn <= 900);
  assert.deepEqual(replies.map((r) => r.targetOrigin), [FRAME]);
  stop();
});

test("a refresh token from the backend never reaches the frame", async () => {
  const { ask, stop, replies } = setup(async () => ({ accessToken: "jwt-1", expiresIn: 900, refreshToken: "secret-refresh" }));
  await ask();
  assert.equal(replies.length, 1);
  assert.doesNotMatch(JSON.stringify(replies), /secret-refresh/);
  stop();
});

test("a rejected token is replaced with a new one", async () => {
  let n = 0;
  const { ask, stop } = setup(async () => ({ accessToken: `jwt-${++n}`, expiresIn: 900 }));
  assert.equal((await ask())?.accessToken, "jwt-1");
  assert.equal((await ask({ reason: "refresh" }))?.accessToken, "jwt-1");
  assert.equal((await ask({ reason: "unauthorized" }))?.accessToken, "jwt-2");
  stop();
});

test("the frame is told when there is no token", async () => {
  for (const fetchToken of [async () => null, async () => Promise.reject(new Error("backend down"))]) {
    const { ask, stop, replies } = setup(fetchToken);
    assert.equal(await ask(), null);
    assert.equal((replies[0]?.data as { error?: string }).error, "no_session");
    stop();
  }
});

test("other origins and other windows get no answer", async () => {
  for (const asker of [{ origin: "https://evil.example" }, { isFrame: false }]) {
    const { ask, stop, replies } = setup(async () => ({ accessToken: "jwt-1", expiresIn: 900 }), asker);
    await assert.rejects(ask(), /did not answer/);
    assert.equal(replies.length, 0);
    stop();
  }
});

test("nothing is answered after stop", async () => {
  const { ask, stop } = setup(async () => ({ accessToken: "jwt-1", expiresIn: 900 }));
  stop();
  await assert.rejects(ask(), /did not answer/);
});
