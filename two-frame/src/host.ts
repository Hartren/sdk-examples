/**
 * Host page of the two-frame embed example.
 *
 * Two guest iframes run side by side:
 *   reporting.html?surface=reporting   Hartren Reporting
 *   assistant.html?surface=assistant   Hartren Assistant, floating above the viewer and Reporting
 *
 * TwoFrameHostRelay verifies every message's origin and source window, brokers a direct
 * MessageChannel between the two frames, and falls back to relaying through the host.
 * createDragShield covers the iframes while the Assistant is dragged, so pointer moves are not
 * swallowed by a frame underneath. Both frames get the same short-lived user token through
 * @hartren/auth/frame, which accepts requests only from windows that pass relay.isAllowedSource.
 */
import { TwoFrameHostRelay, createDragShield } from "@hartren/reporting-ui";
import { answerFrameTokenRequests, FRAME_TOKEN_REQUEST } from "@hartren/auth/frame";
import { createHartrenAuth } from "@hartren/auth";
import { clampPosition, clampSize, moveBy, type Point } from "./position.ts";
import { byId, guestUrl, readGuestStatus } from "./shared.ts";

const ORIGIN = window.location.origin;

const stage = byId<HTMLDivElement>("stage");
const reportingFrame = byId<HTMLIFrameElement>("reporting-frame");
const assistantWrap = byId<HTMLDivElement>("assistant-wrap");
let assistantFrame = byId<HTMLIFrameElement>("assistant-frame");

const logList = byId<HTMLOListElement>("log");
const statusReporting = byId<HTMLSpanElement>("status-reporting");
const statusAssistant = byId<HTMLSpanElement>("status-assistant");
const statusTransport = byId<HTMLSpanElement>("status-transport");
const statusShield = byId<HTMLSpanElement>("status-shield");
const channelToggle = byId<HTMLInputElement>("use-channel");

let loads = 0;
let assistantOpen = true;
let assistantPosition: Point = { x: 0, y: 0 };
let relay: TwoFrameHostRelay | null = null;
const shield = createDragShield();

function log(kind: string, text: string): void {
  const li = document.createElement("li");
  const time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString();
  const k = document.createElement("span");
  k.className = "kind";
  k.textContent = kind;
  const t = document.createElement("span");
  t.textContent = text;
  li.append(time, k, t);
  logList.prepend(li);
  while (logList.children.length > 80) logList.lastElementChild?.remove();
}

function setPill(el: HTMLElement, text: string, ok: boolean): void {
  el.textContent = text;
  el.classList.toggle("ok", ok);
}

function stageSize() {
  return { width: stage.clientWidth, height: stage.clientHeight };
}

function frameSize() {
  return { width: assistantWrap.offsetWidth, height: assistantWrap.offsetHeight };
}

function placeAssistant(next: Point): void {
  assistantPosition = clampPosition(next, frameSize(), stageSize());
  assistantWrap.style.left = assistantPosition.x + "px";
  assistantWrap.style.top = assistantPosition.y + "px";
}

function defaultAssistantPosition(): Point {
  const stageRect = stageSize();
  const size = frameSize();
  return { x: stageRect.width - size.width - 24, y: stageRect.height - size.height - 24 };
}

// ---- Token handoff -------------------------------------------------------------------------

// Demo host session: issues a placeholder token held in memory only. A real host gets the token
// from its own backend (see iframe/src/tokenExchange.ts) and never puts a long-lived secret in the page.
let issued = 0;
const hostAuth = createHartrenAuth({
  tokenSource: async () => {
    issued += 1;
    return { accessToken: "demo-user-token-" + issued, expiresIn: 300 };
  },
});

let stopTokens: (() => void) | null = null;

function startTokenResponder(current: TwoFrameHostRelay): void {
  stopTokens?.();
  stopTokens = answerFrameTokenRequests({
    auth: hostAuth,
    allowedOrigins: [ORIGIN],
    isAllowedSource: (source) => current.isAllowedSource(source),
  });
}

// Observe token requests (never the replies, which carry the token) to show which windows were accepted.
window.addEventListener("message", (event: MessageEvent) => {
  if (event.origin !== ORIGIN) return;
  const data: unknown = event.data;
  if (typeof data !== "object" || data === null || (data as { type?: unknown }).type !== FRAME_TOKEN_REQUEST) return;
  const allowed = relay?.isAllowedSource(event.source) ?? false;
  const who =
    event.source === reportingFrame.contentWindow
      ? "Reporting frame"
      : event.source === assistantFrame.contentWindow && assistantOpen
        ? "Assistant frame"
        : "another window";
  log("token", who + " asked for a token: " + (allowed ? "accepted (relay.isAllowedSource)" : "ignored (not a verified frame)"));
});

// ---- Relay ---------------------------------------------------------------------------------

function createRelay(): void {
  relay?.destroy();
  const useMessageChannel = channelToggle.checked;
  const next = new TwoFrameHostRelay({
    reportingFrame: reportingFrame.contentWindow,
    assistantFrame: assistantOpen ? assistantFrame.contentWindow : null,
    reportingOrigin: ORIGIN,
    assistantOrigin: ORIGIN,
    useMessageChannel,
    onReady: (role) => {
      log("relay", role + " frame ready (hello/ready handshake)");
      if (role === "reporting") setPill(statusReporting, "Reporting: ready", true);
      else setPill(statusAssistant, "Assistant: ready", true);
      updateTransport();
    },
    onAssistantDrag: ({ dx, dy, phase }) => {
      if (phase === "start") {
        shield.show();
        setPill(statusShield, "Drag shield: on", true);
      }
      placeAssistant(moveBy(assistantPosition, dx, dy, frameSize(), stageSize()));
      if (phase === "end") {
        shield.hide();
        setPill(statusShield, "Drag shield: off", false);
        log("drag", "Assistant moved to " + Math.round(assistantPosition.x) + ", " + Math.round(assistantPosition.y));
      }
    },
    onAssistantResize: ({ width, height }) => {
      const size = clampSize({ width, height }, { width: 260, height: 220 }, stageSize());
      assistantWrap.style.width = size.width + "px";
      assistantWrap.style.height = size.height + "px";
      placeAssistant(assistantPosition);
      log("resize", "Assistant resized to " + Math.round(size.width) + " x " + Math.round(size.height));
    },
    onAssistantSetOpen: ({ open }) => {
      log("relay", "Assistant asked to " + (open ? "open" : "close"));
    },
    onReportChanged: ({ reportId, status }) => {
      log("report", "report.changed " + (reportId ?? "(none)") + " -> " + status);
    },
    onError: ({ code, message }) => log("error", code + ": " + message),
  });
  relay = next;
  next.start();
  startTokenResponder(next);
  setPill(statusReporting, "Reporting: connecting", false);
  setPill(statusAssistant, assistantOpen ? "Assistant: connecting" : "Assistant: closed", false);
  updateTransport();
}

function updateTransport(): void {
  if (!channelToggle.checked) {
    setPill(statusTransport, "Transport: host relay", true);
  } else if (relay?.isReportingReady && relay.isAssistantReady) {
    setPill(statusTransport, "Transport: direct MessageChannel", true);
  } else {
    setPill(statusTransport, "Transport: waiting for both frames", false);
  }
}

// Guest frames report demo-only status such as whether they hold the brokered port.
window.addEventListener("message", (event: MessageEvent) => {
  if (event.origin !== ORIGIN) return;
  const fromReporting = event.source === reportingFrame.contentWindow;
  const fromAssistant = assistantOpen && event.source === assistantFrame.contentWindow;
  if (!fromReporting && !fromAssistant) return;
  const status = readGuestStatus(event.data);
  if (!status) return;
  log(status.role, status.event + (status.detail ? ": " + status.detail : ""));
});

// ---- Frame lifecycle -----------------------------------------------------------------------

function loadReporting(): void {
  loads += 1;
  setPill(statusReporting, "Reporting: loading", false);
  reportingFrame.src = guestUrl("reporting.html", "reporting", loads);
}

function mountAssistant(): void {
  loads += 1;
  const frame = document.createElement("iframe");
  frame.id = "assistant-frame";
  frame.title = "Hartren Assistant";
  frame.setAttribute("allow", "microphone");
  frame.dataset["testid"] = "assistant-iframe";
  frame.src = guestUrl("assistant.html", "assistant", loads);
  assistantFrame.replaceWith(frame);
  assistantFrame = frame;
  assistantOpen = true;
  assistantWrap.hidden = false;
  // Register the new window before it loads, so its hello is not missed.
  relay?.setAssistantFrame(frame.contentWindow);
  byId<HTMLButtonElement>("toggle-assistant").textContent = "Close Assistant";
}

function closeAssistant(): void {
  assistantOpen = false;
  relay?.setAssistantFrame(null);
  assistantWrap.hidden = true;
  assistantFrame.removeAttribute("src");
  setPill(statusAssistant, "Assistant: closed", false);
  byId<HTMLButtonElement>("toggle-assistant").textContent = "Open Assistant";
  shield.hide();
  setPill(statusShield, "Drag shield: off", false);
  updateTransport();
  log("host", "Assistant frame closed; Reporting keeps working");
}


byId<HTMLButtonElement>("toggle-assistant").addEventListener("click", () => {
  if (assistantOpen) {
    closeAssistant();
  } else {
    mountAssistant();
    log("host", "Assistant frame opened again");
  }
});

byId<HTMLButtonElement>("reload-assistant").addEventListener("click", () => {
  if (!assistantOpen) return;
  loads += 1;
  setPill(statusAssistant, "Assistant: reloading", false);
  assistantFrame.src = guestUrl("assistant.html", "assistant", loads);
  log("host", "Assistant frame reloaded");
});

byId<HTMLButtonElement>("reload-reporting").addEventListener("click", () => {
  setPill(statusReporting, "Reporting: reloading", false);
  log("host", "Reporting frame reloaded");
  loadReporting();
});

channelToggle.addEventListener("change", () => {
  log("host", channelToggle.checked ? "Direct MessageChannel enabled" : "Direct MessageChannel disabled; using host relay");
  // The transport is chosen when the relay is created, so restart both frames with a new relay.
  createRelay();
  loadReporting();
  if (assistantOpen) {
    loads += 1;
    assistantFrame.src = guestUrl("assistant.html", "assistant", loads);
  }
});

byId<HTMLButtonElement>("foreign-token").addEventListener("click", () => {
  // A request from the host window itself stands in for any window the host did not embed.
  window.postMessage({ type: FRAME_TOKEN_REQUEST, v: 1, nonce: "foreign-" + Date.now(), reason: "start" }, ORIGIN);
});

byId<HTMLButtonElement>("clear-log").addEventListener("click", () => {
  logList.replaceChildren();
});

window.addEventListener("resize", () => placeAssistant(assistantPosition));

window.addEventListener("pagehide", () => {
  stopTokens?.();
  relay?.destroy();
  shield.destroy();
  hostAuth.dispose();
});

createRelay();
loadReporting();
loads += 1;
assistantFrame.src = guestUrl("assistant.html", "assistant", loads);
placeAssistant(defaultAssistantPosition());
