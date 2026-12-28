import test from "node:test";
import assert from "node:assert/strict";
import { DeriveRunError, runDeriveInBrowser, synthesizeDerived, type DeriveRunOptions } from "../src/demos/serverDerive.ts";
import { runServerOnlyDerive } from "../server-only-derive/src/derive.ts";

const NO_FINDINGS = "The report has no findings to derive from.";
const base: DeriveRunOptions = {
  apiBaseUrl: "https://api.hartren.com",
  kind: "impression",
  dictation: "Lungs are clear.",
  measurements: ["14.2 mm nodule", "6 mm nodule"],
  record: true,
  live: false,
};

interface Sent {
  url: string;
  body: Record<string, unknown>;
}

/** Stand-in API that behaves like the Hartren Reporting API: Derive needs a stored Finding. */
function api(override: (url: string, body: Record<string, unknown>) => Response | undefined = () => undefined) {
  const sent: Sent[] = [];
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sent.push({ url, body });
    const custom = override(url, body);
    if (custom) return custom;
    if (url.includes("user-exchange")) return json({ access_token: "jwt", expires_in: 900 });
    if (url.includes("/Derive")) {
      return sent.some((s) => s.body.itemType === "Finding")
        ? json({ itemType: "Impression", text: "1. Nodule." })
        : new Response(NO_FINDINGS, { status: 400 });
    }
    return json(url.includes("StructuredReportItem") ? { itemID: "i" } : { reportID: "r-1" });
  };
  return { sent, fetchImpl };
}

const live = (fetchImpl: typeof fetch, extra: Partial<DeriveRunOptions> = {}) =>
  runDeriveInBrowser({ ...base, live: true, token: "t", fetchImpl, ...extra });
const failure = async (run: Promise<unknown>): Promise<DeriveRunError> => {
  const err = await run.then(() => assert.fail("expected a failure"), (e: unknown) => e);
  assert.ok(err instanceof DeriveRunError);
  return err;
};
const node = (fetchImpl: typeof fetch, findings: string[]) =>
  runServerOnlyDerive({ apiBaseUrl: "https://x.test/api", pat: "p", externalUserId: "u", sessionId: "s", kind: "impression", findings, fetchImpl });

test("server derive: the Node script adds findings before Derive", async () => {
  const { sent, fetchImpl } = api();
  const out = await node(fetchImpl, ["Large mass.", " ", "8 mm nodule"]);
  assert.equal(out.derived.itemText, "1. Nodule.");
  assert.deepEqual(sent.slice(2, 4).map((s) => s.body), [
    { itemType: "Finding", itemText: "Large mass." },
    { itemType: "Finding", itemText: "8 mm nodule" },
  ]);
  assert.ok(sent[4]!.url.includes("/Derive"));
});

test("server derive: the Node script sends nothing without findings, and gives the API's reason", async () => {
  const empty = api();
  await assert.rejects(node(empty.fetchImpl, [" "]), /at least one finding/);
  assert.equal(empty.sent.length, 0);
  const refused = api((url) => (url.includes("/Derive") ? new Response("Reason text", { status: 400 }) : undefined));
  await assert.rejects(node(refused.fetchImpl, ["Mass."]), /Derive failed with HTTP 400: Reason text/);
});

test("server derive: dictation and every measurement are sent as findings", async () => {
  const { sent, fetchImpl } = api();
  await live(fetchImpl);
  assert.deepEqual(
    sent.filter((s) => s.body.itemType === "Finding").map((s) => s.body.itemText),
    ["Lungs are clear.", "14.2 mm nodule", "6 mm nodule"]
  );
});

test("server derive: the mock never contradicts the dictation", () => {
  const abnormal = ["Large pleural effusion. Displaced rib fracture."];
  for (const kind of ["impression", "friendlySummary"] as const) {
    const text = synthesizeDerived(kind, abnormal).itemText;
    assert.match(text, /Large pleural effusion/);
    assert.match(text, /Displaced rib fracture/);
    assert.doesNotMatch(text, /normal|no acute|no urgent/i);
  }
  const negative = synthesizeDerived("friendlySummary", ["No nodule or mass."]).itemText;
  assert.match(negative, /No nodule or mass\./);
  assert.doesNotMatch(negative, /shows a finding/);
  assert.doesNotMatch(synthesizeDerived("recommendation", abnormal).itemText, /no .*follow-up/i);
  assert.equal(synthesizeDerived("recommendation", ["Mass. Recommend biopsy."]).itemText, "Recommend biopsy.");
});

test("server derive: the mock answers 400 without findings, like the API", async () => {
  const err = await failure(runDeriveInBrowser({ ...base, dictation: " ", measurements: [] }));
  assert.ok(err.message.includes("HTTP 400: " + NO_FINDINGS));
  assert.equal(err.result.trace.at(-1)?.status, 400);
});

test("server derive: live mode checks findings and session before creating a report", async () => {
  const { sent, fetchImpl } = api();
  await failure(live(fetchImpl, { dictation: "", measurements: [] }));
  await failure(live(fetchImpl, { session: " " }));
  assert.equal(sent.length, 0);
  await live(fetchImpl, { session: "my session" });
  assert.ok(sent.every((s) => s.url.includes("session=my%20session")));
});

test("server derive: stops when the API gives no report ID or no derived text", async () => {
  const noId = api((url) => (/\/StructuredReport\?/.test(url) ? new Response("{}") : undefined));
  assert.match((await failure(live(noId.fetchImpl))).message, /no reportID/);
  assert.equal(noId.sent.length, 1);
  const noText = api((url) => (url.includes("/Derive") ? new Response("{}") : undefined));
  assert.match((await failure(live(noText.fetchImpl))).message, /no itemType or text/);
});

test("server derive: a failure keeps the trace and any derived text", async () => {
  const offline = await failure(live(async () => Promise.reject(new TypeError("Failed to fetch"))));
  assert.equal(offline.result.trace.at(-1)?.status, 0);
  const signed = api((_url, body) => (body.itemType === "Impression" ? new Response("Signed", { status: 409 }) : undefined));
  const err = await failure(live(signed.fetchImpl));
  assert.match(err.message, /HTTP 409: Signed/);
  assert.equal(err.result.derived.itemText, "1. Nodule.");
  assert.equal(err.result.recorded, false);
});

test("server derive: a cancelled run sends no more requests", async () => {
  const ctl = new AbortController();
  const { sent, fetchImpl } = api(() => void ctl.abort());
  await failure(live(fetchImpl, { signal: ctl.signal }));
  assert.equal(sent.length, 1);
});
