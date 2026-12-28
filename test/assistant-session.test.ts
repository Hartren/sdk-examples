/** The Assistant demo: dictation, Mock answers, inserting text, and Live sessions. Synthetic data only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AssistantSessionStore } from "../src/assistant/assistantSession.ts";
import { LiveAssistantApi, audioFileProblem } from "../src/assistant/assistantApi.ts";
import { serverReason } from "../src/shared/serverReason.ts";
import {
  DICTATION_CHUNKS,
  MOCK_AUDIO_TEXT,
  QUICK_COMMANDS,
  applySuggestionToReport,
  createInitialAssistantReport,
  missingDetails,
  runMockAssistantTurn,
} from "../src/assistant/assistantModel.ts";

const [FINDINGS, FOLLOW_UP, IMPRESSION] = QUICK_COMMANDS.map((c) => c.prompt);
const FULL = DICTATION_CHUNKS.map((c) => c.text).join(" ");
const empty = createInitialAssistantReport();
const wav = (name = "a.wav") => new File(["x"], name, { type: "audio/wav" });
const LIVE = { mode: "live", baseUrl: "https://api.example.org", token: "tok" } as const;

interface Call {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly body: any;
}

/** A Live store with a stand-in API. `answer` gets the number of the Assistant call, from 0. */
function liveStore(answer: (n: number, call: Call) => unknown) {
  const calls: Call[] = [];
  let sessions = 0;
  let turns = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const call: Call = {
      method: init?.method ?? "GET",
      url,
      path: new URL(url).pathname,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
    };
    calls.push(call);
    if (call.method === "DELETE") return new Response(null, { status: 204 });
    if (call.path === "/api/sessions") return Response.json({ sessionId: "s" + ++sessions });
    const res = await answer(turns++, call);
    return res instanceof Response ? res : Response.json(res);
  };
  const store = new AssistantSessionStore({ fetchImpl });
  store.connect(LIVE);
  return { store, calls, asked: () => calls.filter((c) => c.path === "/api/Assistant") };
}
const says = (text: string) => ({ functions: [], assistantMessages: [text], errorCode: "" });
const EXPIRED = says("This session is not valid or is no longer active. Please reload the page or start a new session.");

test("dictation: an upload never replaces a dictated line, and the counter counts only the sample lines", async () => {
  const store = new AssistantSessionStore();
  await store.upload(wav());
  for (let i = 0; i < 9; i += 1) store.playNext();
  const { chunks, played } = store.get();
  assert.deepEqual(chunks.filter((c) => !c.fileName).map((c) => c.id), DICTATION_CHUNKS.map((c) => c.id));
  assert.equal(chunks.length, 6);
  assert.equal(played, 5);
  const upload = chunks.find((c) => c.fileName)!;
  assert.equal(upload.confidence, undefined);
  assert.equal(upload.timestampSec, undefined);
  assert.equal(store.log.snapshot().filter((e) => e.name === "dictation:chunk").length, 4);
});

test("mock: answers only with what was dictated", () => {
  for (const prompt of [FINDINGS, IMPRESSION]) {
    const none = runMockAssistantTurn(prompt, DICTATION_CHUNKS[0].text, empty);
    assert.equal(none.suggestion, undefined);
    assert.match(none.reply, /can't find any findings/);
  }
  const partial = runMockAssistantTurn(FINDINGS, DICTATION_CHUNKS.slice(0, 2).map((c) => c.text).join(" "), empty);
  assert.match(partial.suggestion!.text, /8 mm solid/);
  assert.doesNotMatch(partial.suggestion!.text, /Heart|consolidation/);
  const audio = runMockAssistantTurn(FINDINGS, MOCK_AUDIO_TEXT, empty);
  assert.doesNotMatch(audio.suggestion!.text, /Heart|series|non-calcified|consolidation/);
});

test("mock: the full dictation gives the reviewed sample text, word for word", () => {
  assert.equal(
    runMockAssistantTurn(FINDINGS, FULL, empty).suggestion?.text,
    "Lungs and Airways: 8 mm solid non-calcified pulmonary nodule in the right upper lobe (series 3, image 42), unchanged. Central airways are patent. No focal consolidation, pleural effusion, or pneumothorax.\nHeart and Mediastinum: Normal cardiac silhouette without pericardial effusion or mediastinal lymphadenopathy."
  );
  assert.equal(
    runMockAssistantTurn(IMPRESSION, FULL, empty).suggestion?.text,
    "1. Stable 8 mm solid pulmonary nodule in the right upper lobe (series 3, image 42).\n2. No acute cardiopulmonary abnormality, consolidation, or pleural effusion."
  );
  assert.equal(
    runMockAssistantTurn(FOLLOW_UP, FULL, empty).suggestion?.text,
    "Consider follow-up low-dose chest CT in 6-12 months (or PET/CT / tissue sampling depending on clinical risk) per Fleischner Society 2017 guidelines for a solitary solid nodule >= 8 mm."
  );
});

test("mock: other questions do not get the nodule text", () => {
  for (const q of ["Hello", "The liver has a 3 cm cyst", "Delete the findings", "Add a left lower lobe nodule", "Follow-up for a 4 mm nodule", "What is the weather?"]) {
    const res = runMockAssistantTurn(q, FULL, empty);
    assert.equal(res.suggestion, undefined, q);
    assert.match(res.reply, /only answer the four sample requests/, q);
  }
});

test("check missing details: all sections, a measurement and the comparison date", () => {
  assert.equal(missingDetails({ ...empty, indication: " " }).length, 5);
  const done = { indication: "Cough", findings: "8 mm nodule. Comparison: CT of 2026-03-02.", impression: "Stable", recommendation: "CT" };
  assert.deepEqual(missingDetails(done), []);
  assert.deepEqual(missingDetails({ ...done, findings: "Nodule, unchanged from prior." }), [
    "No measurement in Findings",
    "No explicit prior comparison exam date referenced",
  ]);
});

test("insert: no repeated text, continued numbering, and a completed line replaces the shorter one", () => {
  const impression = runMockAssistantTurn(IMPRESSION, FULL, empty).suggestion!;
  const once = applySuggestionToReport({ ...empty, impression: "1. My own point." }, impression);
  assert.deepEqual(once.impression.split("\n").map((l) => l.slice(0, 2)), ["1.", "2.", "3."]);
  assert.equal(applySuggestionToReport(once, impression), once);

  const first = runMockAssistantTurn(FINDINGS, DICTATION_CHUNKS.slice(0, 2).map((c) => c.text).join(" "), empty).suggestion!;
  const all = runMockAssistantTurn(FINDINGS, FULL, empty).suggestion!;
  const partial = applySuggestionToReport({ ...empty, findings: "My note." }, first);
  const full = applySuggestionToReport(partial, all);
  assert.equal(full.findings, "My note.\n" + all.text);
  assert.equal(applySuggestionToReport(full, first), full);
});

test("reset: asks before text is lost, and drops an upload that is still running", async () => {
  const store = new AssistantSessionStore();
  store.editReport("findings", "typed");
  store.reset();
  assert.equal(store.get().askReset, true);
  assert.equal(store.get().report.findings, "typed");
  const running = store.upload(wav());
  store.reset(true);
  await running;
  assert.equal(store.get().chunks.length, 1);
  assert.equal(store.get().messages.length, 1);
  assert.equal(store.get().report.findings, "");
  assert.equal(store.get().pending, null);
  store.reset();
  assert.equal(store.get().askReset, false);
});

test("audio files: the same check in Mock and Live", async () => {
  assert.match(audioFileProblem(new File(["x"], "notes.txt", { type: "text/plain" }))!, /not a supported audio file/);
  assert.match(audioFileProblem(new File([], "a.wav", { type: "audio/wav" }))!, /is empty/);
  assert.equal(audioFileProblem(new File(["x"], "a.WEBM", { type: "video/webm" })), null);
  const { store, calls } = liveStore(() => ({ transcript: " " }));
  await store.upload(new File(["x"], "notes.txt", { type: "text/plain" }));
  assert.equal(calls.length, 0);
  await store.upload(wav());
  assert.match(store.get().notice!.text, /No speech was found/);
  assert.equal(store.get().chunks.length, 1);
});

test("live: sends the required tools, and answers report functions honestly", async () => {
  const { store, asked } = liveStore((n) =>
    n === 0 ? { functions: [{ id: "f1", name: "addFinding", arguments: "{}" }], assistantMessages: [] } : says("Please add it yourself.")
  );
  await store.ask("Add a nodule");
  assert.deepEqual(asked()[0].body.tools, []);
  assert.equal(asked()[0].body.type, "user");
  assert.equal(asked()[1].body.type, "tool");
  assert.equal(asked()[1].body.tools[0].toolId, "f1");
  assert.match(asked()[1].body.tools[0].result, /not changed/);
  const reply = store.get().messages.at(-1)!.text;
  assert.match(reply, /Please add it yourself[^]*addFinding[^]*was not changed/);
  assert.equal(store.get().report.findings, "");
});

test("live: an endless series of functions stops, and its session is not used again", async () => {
  const { store, calls, asked } = liveStore(() => ({ functions: [{ id: "f", name: "loop" }], assistantMessages: [] }));
  await store.ask("Hi");
  assert.equal(asked().length, 6);
  assert.equal(store.get().liveSessionId, null);
  assert.equal(calls.at(-1)!.method, "DELETE");
});

test("live: a failed answer is an error with its reason, and the question goes back to the box", async () => {
  const answers = [
    { functions: [], assistantMessages: [], errorCode: "ChatCompletionFailed" },
    Response.json({ errors: { Tools: ["The Tools field is required."] }, title: "Bad" }, { status: 400 }),
    new Response("<html>secret</html>", { status: 502 }),
  ];
  const { store } = liveStore((n) => answers[n]);
  for (const expected of [/could not answer/, /HTTP 400: The Tools field is required\./, /HTTP 502\.$/]) {
    store.setPrompt("My question");
    await store.ask();
    assert.equal(store.get().notice?.kind, "error");
    assert.match(store.get().notice!.text, expected);
    assert.equal(store.get().prompt, "My question");
    assert.equal(store.get().messages.length, 1);
  }
  assert.equal(serverReason({ error: { message: "Nested" } }), "Nested");
});

test("live: a successful reply with errorCode 0 is not an error", async () => {
  const { store } = liveStore(() => ({ ...says("Fine"), errorCode: 0 }));
  await store.ask("Hi");
  assert.equal(store.get().messages.at(-1)!.text, "Fine");
});

test("live: an expired session is replaced once, and the question is sent again", async () => {
  const { store, asked } = liveStore((n) => (n === 0 ? EXPIRED : says("Answer")));
  await store.ask("Hi");
  assert.deepEqual(asked().map((c) => c.body.session), ["s1", "s2"]);
  assert.equal(store.get().messages.at(-1)!.text, "Answer");
  assert.match(store.get().notice!.text, /new one was started/);

  const always = liveStore(() => EXPIRED);
  await always.store.ask("Hi");
  assert.equal(always.asked().length, 2);
  assert.equal(always.store.get().notice?.kind, "error");
  assert.equal(always.store.get().liveSessionId, null);
});

test("live: changing the API never mixes sessions, closes the old one and clears old errors", async () => {
  const { store, calls } = liveStore(() => says("Answer"));
  const running = store.ask("Hi");
  store.connect({ ...LIVE, baseUrl: "https://other.example.org" });
  await running;
  assert.equal(store.get().prompt, "Hi");
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(!calls.some((c) => c.path === "/api/Assistant"));
  assert.deepEqual(calls.filter((c) => c.method === "DELETE").map((c) => c.url), ["https://api.example.org/api/sessions/s1"]);
  await store.ask();
  assert.equal(calls.at(-1)!.url, "https://other.example.org/api/Assistant");

  store.connect({ ...LIVE, token: "" });
  await store.ask("Hi");
  assert.equal(store.get().notice?.kind, "error");
  store.connect({ mode: "mock", baseUrl: "", token: "" });
  assert.equal(store.get().notice, null);
});

test("live client: closing a session never throws", async () => {
  const live = new LiveAssistantApi({
    baseUrl: "https://api.example.org",
    token: "tok",
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  await live.endSession("s1");
});
