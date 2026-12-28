/**
 * Sends a host-owned MRRT/HTML template inline on POST /StructuredReport/Generate
 * so nothing needs to be stored in the server template library.
 */
export interface InlineGenerateInput {
  readonly apiBaseUrl: string;
  readonly accessToken: string;
  readonly sessionId: string;
  readonly reportId: string;
  readonly inlineTemplateHtml: string;
  readonly reportItemsIds?: readonly string[];
  readonly fetchImpl?: typeof fetch;
}

export interface InlineGenerateResult {
  readonly reportHtml: string;
}

export const SYNTHETIC_INLINE_TEMPLATE = `<!doctype html>
<html>
  <head><title>Chest CT</title></head>
  <body>
    <section data-section-name="Findings">
      <div data-field-name="lungs" data-field-type="GENERATIVE">Lungs clear.</div>
    </section>
    <section data-section-name="Impression">
      <div data-field-name="impression" data-field-type="GENERATIVE">No acute cardiopulmonary process.</div>
    </section>
  </body>
</html>`;

export async function generateWithInlineTemplate(input: InlineGenerateInput): Promise<InlineGenerateResult> {
  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const base = input.apiBaseUrl.replace(/\/+$/, "");
  const query = new URLSearchParams({
    session: input.sessionId,
    structuredReportId: input.reportId,
  });

  const response = await fetchFn(`${base}/StructuredReport/Generate?${query.toString()}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.accessToken}`,
    },
    body: JSON.stringify({
      template: input.inlineTemplateHtml,
      ...(input.reportItemsIds ? { reportItemsIds: [...input.reportItemsIds] } : {}),
    }),
  });

  if (!response.ok) {
    throw new Error(`Inline generate failed with HTTP ${response.status}`);
  }

  const body = (await response.json()) as Record<string, unknown>;
  const reportHtml =
    typeof body["letterHtml"] === "string"
      ? body["letterHtml"]
      : typeof body["html"] === "string"
        ? body["html"]
        : "";
  return { reportHtml };
}
