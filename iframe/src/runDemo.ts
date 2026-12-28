import { buildFrameAncestorsHeader } from "./csp.ts";
import { frameTokenSource, type FrameMessageEvent } from "@hartren/auth/frame";
import { answerTokenRequests, sendStudyContext } from "./frameHost.ts";
import { exchangeUserToken } from "./tokenExchange.ts";
import { SYNTHETIC_CHEST_CT } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";

const HOST_ORIGIN = "https://host.example.org";
const FRAME_ORIGIN = "https://reporting.example.hartren.com";

const csp = buildFrameAncestorsHeader([HOST_ORIGIN]);

// Runs on your backend: the PAT stays there, and only the short-lived user token is returned.
const fetchToken = () =>
  exchangeUserToken({
    apiBaseUrl: "https://api.example.hartren.com/api",
    pat: "synthetic-server-only-pat",
    externalUserId: "demo-radiologist-1",
    fetchImpl: async () =>
      new Response(JSON.stringify({ access_token: "synthetic-user-jwt", expires_in: 900, token_type: "Bearer" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  });

// Node has no windows, so these two stand in for the host page and the frame.
function standInWindow() {
  const listeners = new Set<(event: FrameMessageEvent) => void>();
  return {
    addEventListener: (_type: "message", listener: (event: FrameMessageEvent) => void) => void listeners.add(listener),
    removeEventListener: (_type: "message", listener: (event: FrameMessageEvent) => void) => void listeners.delete(listener),
    deliver: (event: FrameMessageEvent) => listeners.forEach((listener) => listener(event)),
  };
}
const hostPage = standInWindow();
const frame = standInWindow();
const frameFromHost = { postMessage: (data: unknown) => frame.deliver({ data, origin: HOST_ORIGIN, source: hostFromFrame }) };
const hostFromFrame = { postMessage: (data: unknown) => hostPage.deliver({ data, origin: FRAME_ORIGIN, source: frameFromHost }) };

const stopTokens = answerTokenRequests({
  fetchToken,
  frameOrigin: FRAME_ORIGIN,
  frameWindow: () => frameFromHost,
  window: hostPage,
});
// The Reporting frame does this part itself.
const token = await frameTokenSource({ allowedOrigins: [HOST_ORIGIN], target: () => hostFromFrame, window: frame })();
stopTokens();
if (!token) throw new Error("The frame did not get a token.");

const posted: unknown[] = [];
sendStudyContext(
  { postMessage: (msg) => posted.push(msg) },
  FRAME_ORIGIN,
  SYNTHETIC_CHEST_CT
);

console.log("iframe demo ok:", {
  csp,
  frameSignedIn: token.accessToken === "synthetic-user-jwt",
  expiresIn: token.expiresIn,
  postedCount: posted.length,
});
