/**
 * Assistant guest frame (surface=assistant).
 *
 * TwoFrameClient from @hartren/reporting-ui joins the two-frame handshake, sends drag deltas from the
 * header to the host (assistant.drag), asks for resizes (assistant.resize), calls Reporting tools
 * (tool.call), and shows report changes sent by the Reporting frame (report.changed).
 * The frame asks its host for the same user token as the Reporting frame.
 */
import { TwoFrameClient } from "@hartren/reporting-ui";
import { frameTokenSource } from "@hartren/auth/frame";
import { byId, guestStatus } from "./shared.ts";

const ORIGIN = window.location.origin;
const header = byId<HTMLDivElement>("drag-handle");
const reportState = byId<HTMLSpanElement>("report-state");
const tokenStatus = byId<HTMLSpanElement>("token-status");
const transport = byId<HTMLSpanElement>("transport");
const result = byId<HTMLParagraphElement>("tool-result");
const findingText = byId<HTMLInputElement>("finding-text");

function tellHost(event: string, detail?: string): void {
  window.parent.postMessage(guestStatus("assistant", event, detail), ORIGIN);
}

const client = new TwoFrameClient({
  role: "assistant",
  frameId: "assistant-" + (new URLSearchParams(window.location.search).get("load") ?? "0"),
  hostOrigin: ORIGIN,
  onReportChanged: ({ reportId, status }) => {
    reportState.textContent = "Report " + (reportId ?? "(none)") + ": " + status;
  },
  onError: ({ code, message }) => tellHost("error " + code, message),
});

// ---- Drag the floating frame by its header ---------------------------------------------------

let last: { x: number; y: number } | null = null;

header.addEventListener("pointerdown", (event: PointerEvent) => {
  if (event.button !== 0) return;
  last = { x: event.screenX, y: event.screenY };
  header.setPointerCapture(event.pointerId);
  client.sendDrag(0, 0, "start");
  event.preventDefault();
});

header.addEventListener("pointermove", (event: PointerEvent) => {
  if (!last) return;
  // Screen coordinates stay stable while the host moves this iframe under the pointer.
  const dx = event.screenX - last.x;
  const dy = event.screenY - last.y;
  if (dx === 0 && dy === 0) return;
  last = { x: event.screenX, y: event.screenY };
  client.sendDrag(dx, dy, "move");
});

function endDrag(event: PointerEvent): void {
  if (!last) return;
  last = null;
  if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId);
  client.sendDrag(0, 0, "end");
}

header.addEventListener("pointerup", endDrag);
header.addEventListener("pointercancel", endDrag);

// ---- Resize ----------------------------------------------------------------------------------

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-size]")) {
  button.addEventListener("click", () => {
    const [w, h] = (button.dataset["size"] ?? "").split("x").map(Number);
    if (w && h) client.sendResize(w, h);
  });
}

// ---- Tool calls to the Reporting frame -------------------------------------------------------

async function call(name: string, args: Record<string, unknown>): Promise<void> {
  result.textContent = "Calling " + name + "…";
  const started = performance.now();
  try {
    const value = await client.callTool(name, args);
    const via = client.hasDirectPort ? "direct MessageChannel" : "host relay";
    result.textContent = name + " -> " + JSON.stringify(value) + " (" + via + ", " + Math.round(performance.now() - started) + " ms)";
  } catch (err) {
    result.textContent = name + " failed: " + (err instanceof Error ? err.message : String(err));
  }
}

byId<HTMLButtonElement>("get-status").addEventListener("click", () => {
  void call("report.getStatus", {});
});

byId<HTMLButtonElement>("insert-finding").addEventListener("click", () => {
  void call("report.insertFindings", { text: findingText.value });
});

client.start();
tellHost("joined", "TwoFrameClient started");

const transportTimer = window.setInterval(() => {
  const direct = client.hasDirectPort;
  transport.textContent = direct ? "Direct MessageChannel" : "Host relay";
  transport.classList.toggle("ok", direct);
}, 300);

const requestToken = frameTokenSource({ allowedOrigins: [ORIGIN] });
requestToken({ reason: "start" })
  .then((tokens) => {
    tokenStatus.textContent = tokens ? "Signed in with host token" : "No token from host";
    tokenStatus.classList.toggle("ok", tokens !== null);
    tellHost("token", tokens ? "received" : "not received");
  })
  .catch(() => {
    tokenStatus.textContent = "Token request timed out";
    tellHost("token", "timed out");
  });

window.addEventListener("pagehide", () => {
  window.clearInterval(transportTimer);
  client.destroy();
});
