import { HeadlessAssistantHost } from "./headlessAssistantWidget.ts";
import { generateWithInlineTemplate, SYNTHETIC_INLINE_TEMPLATE } from "./inlineGenerate.ts";

const events: string[] = [];
const widget = new HeadlessAssistantHost();
widget.subscribe((e) => events.push(e.type));
widget.open();
widget.requestPriorUpload("synthetic-prior.txt", 256);
widget.close();

const generated = await generateWithInlineTemplate({
  apiBaseUrl: "https://api.example.hartren.com/api",
  accessToken: "synthetic-user-jwt",
  sessionId: "session-synthetic-1",
  reportId: "report-synthetic-1",
  inlineTemplateHtml: SYNTHETIC_INLINE_TEMPLATE,
  fetchImpl: async () =>
    new Response(JSON.stringify({ letterHtml: "<section><h3>Impression</h3><p>No acute findings.</p></section>" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
});

console.log("headless-host demo ok:", {
  events,
  generatedLength: generated.reportHtml.length,
});
