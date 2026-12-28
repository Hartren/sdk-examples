/**
 * Reporting guest frame (surface=reporting).
 *
 * TwoFrameClient from @hartren/reporting-ui joins the two-frame handshake with the host, receives the
 * brokered MessagePort, answers tool calls from the Assistant frame, and announces report changes.
 * The frame asks its host for a user token with @hartren/auth/frame.
 */
import { TwoFrameClient } from "@hartren/reporting-ui";
import { frameTokenSource } from "@hartren/auth/frame";
import { byId, guestStatus } from "./shared.ts";

const ORIGIN = window.location.origin;
const reportStatus = byId<HTMLSpanElement>("report-status");
const tokenStatus = byId<HTMLSpanElement>("token-status");
const transport = byId<HTMLSpanElement>("transport");
const calls = byId<HTMLUListElement>("calls");
const draftButton = byId<HTMLButtonElement>("save-draft");
const signButton = byId<HTMLButtonElement>("sign-report");
const findings = byId<HTMLTextAreaElement>("findings");

const reportId = "demo-report-1";
let status = "draft";
let inserted = 0;

function tellHost(event: string, detail?: string): void {
  window.parent.postMessage(guestStatus("reporting", event, detail), ORIGIN);
}

function showStatus(): void {
  reportStatus.textContent = "Report " + reportId + ": " + status;
}

function addCall(text: string): void {
  const li = document.createElement("li");
  li.textContent = text;
  calls.prepend(li);
}

const client = new TwoFrameClient({
  role: "reporting",
  frameId: "reporting-" + (new URLSearchParams(window.location.search).get("load") ?? "0"),
  hostOrigin: ORIGIN,
  executeToolCall: (name, args) => {
    switch (name) {
      case "report.getStatus":
        addCall("Assistant asked for the report status");
        return { reportId, status };
      case "report.insertFindings": {
        const text = typeof args["text"] === "string" ? args["text"].trim() : "";
        if (!text) throw new Error("Nothing to insert.");
        if (status === "signed") throw new Error("The report is signed and cannot be changed.");
        inserted += 1;
        findings.value = findings.value ? findings.value + "\n" + text : text;
        addCall("Assistant inserted: " + text);
        return { inserted: true, lines: inserted };
      }
      default:
        throw new Error("Unknown tool: " + name);
    }
  },
  onError: ({ code, message }) => tellHost("error " + code, message),
});

function announce(): void {
  client.notifyReportChanged(reportId, "demo-session-1", status);
  showStatus();
}

draftButton.addEventListener("click", () => {
  if (status === "signed") return;
  status = "preliminary";
  announce();
});

signButton.addEventListener("click", () => {
  status = "signed";
  draftButton.disabled = true;
  signButton.disabled = true;
  announce();
});

client.start();
tellHost("joined", "TwoFrameClient started");

// The port is offered after both frames finish the handshake.
const transportTimer = window.setInterval(() => {
  const direct = client.hasDirectPort;
  transport.textContent = direct ? "Direct MessageChannel" : "Host relay";
  transport.classList.toggle("ok", direct);
}, 300);

const requestToken = frameTokenSource({ allowedOrigins: [ORIGIN] });
requestToken({ reason: "start" })
  .then((tokens) => {
    // Show only that a token arrived, never the token itself.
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

showStatus();
