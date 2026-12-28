/**
 * Saving authored templates, in Built-in Mock mode (default) or against a live Hartren API.
 *
 * Live route (relative to the API base, e.g. https://api.hartren.com/api):
 *   PUT /StructuredReportTemplate/{templateId}    store the template document (HTML body, text/plain)
 *                                                 ?owner=user (default) or owner=tenant
 *
 * Every live request is reported to an optional trace callback with its HTTP status so the demo
 * event log can show the traffic. The bearer token is only sent in the Authorization header and is
 * never part of a trace entry.
 */
import { liveConfigProblem, normalizeApiBaseUrl } from "../config.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";
import type { HttpTraceListener } from "../reporting/liveReportingApi.ts";
import { templateProblems, templateToHtml, type ReportTemplateDoc } from "./templateModel.ts";

export type TemplateOwner = "user" | "tenant";

export interface SavedTemplate {
  readonly templateId: string;
  readonly title: string;
  readonly version: string;
  readonly savedAt: string;
  readonly mode: "mock" | "live";
  readonly status: number;
}

export interface TemplateSaveClient {
  saveTemplate(doc: ReportTemplateDoc, owner?: TemplateOwner): Promise<SavedTemplate>;
  list(): readonly SavedTemplate[];
}

/** Both clients refuse the same templates, before anything is sent. */
function assertSavable(doc: ReportTemplateDoc): void {
  const problems = templateProblems(doc);
  if (problems.length > 0) throw new ReportingApiError(400, problems.join(" "));
}

/** Mock template library held in memory for the lifetime of the page. */
export class MockTemplateApi implements TemplateSaveClient {
  private saved: SavedTemplate[] = [];

  async saveTemplate(doc: ReportTemplateDoc): Promise<SavedTemplate> {
    await new Promise((r) => setTimeout(r, 120));
    assertSavable(doc);
    const entry: SavedTemplate = {
      templateId: doc.meta.templateId.trim(),
      title: doc.meta.title,
      version: doc.meta.version,
      savedAt: new Date().toISOString(),
      mode: "mock",
      status: 200,
    };
    this.saved = [entry, ...this.saved.filter((s) => !(s.templateId === entry.templateId && s.version === entry.version))];
    return entry;
  }

  list(): readonly SavedTemplate[] {
    return this.saved;
  }
}

export interface LiveTemplateOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: HttpTraceListener;
}

function detailFor(status: number, body: unknown): string {
  // An error page of a proxy or gateway is not a message for the user.
  if (typeof body === "string" && body.trim() && !body.trim().startsWith("<")) return body.trim();
  if (body && typeof body === "object") {
    const o = body as Record<string, unknown>;
    for (const k of ["message", "detail", "error", "title"]) if (typeof o[k] === "string") return o[k] as string;
  }
  if (status === 0) return "Could not reach the Hartren API (network error or the browser blocked the request, e.g. CORS).";
  if (status === 400) return "The Hartren API rejected the template (400 Bad Request).";
  if (status === 401) return "The Hartren API rejected the bearer token (401 Unauthorized).";
  if (status === 403) return "The bearer token is not allowed to save this template (403 Forbidden; tenant templates need the tenant admin role).";
  return "The Hartren API answered HTTP " + status + ".";
}

/** Template library client backed by the real Hartren API. */
export class LiveTemplateApi implements TemplateSaveClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;
  private saved: SavedTemplate[] = [];

  constructor(opts: LiveTemplateOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  async saveTemplate(doc: ReportTemplateDoc, owner: TemplateOwner = "user"): Promise<SavedTemplate> {
    const problem = liveConfigProblem({ baseUrl: this.baseUrl, token: this.token });
    if (problem) throw new ReportingApiError(401, problem);
    assertSavable(doc);
    const templateId = doc.meta.templateId.trim();
    const path = "/StructuredReportTemplate/" + encodeURIComponent(templateId) + (owner === "tenant" ? "?owner=tenant" : "");
    const url = this.baseUrl + path;
    const html = templateToHtml(doc);
    const started = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "PUT",
        headers: { "Content-Type": "text/plain", Accept: "*/*", Authorization: "Bearer " + this.token },
        body: html,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.onTrace?.({ method: "PUT", path, url, request: { bytes: html.length }, status: 0, response: { error: msg }, ms: Date.now() - started });
      throw new ReportingApiError(0, detailFor(0, null) + " (" + msg + ")");
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* keep text */
    }
    this.onTrace?.({ method: "PUT", path, url, request: { bytes: html.length, contentType: "text/plain" }, status: res.status, response: parsed, ms: Date.now() - started });
    if (!res.ok) throw new ReportingApiError(res.status, detailFor(res.status, parsed));
    const entry: SavedTemplate = {
      templateId,
      title: doc.meta.title,
      version: doc.meta.version,
      savedAt: new Date().toISOString(),
      mode: "live",
      status: res.status,
    };
    this.saved = [entry, ...this.saved];
    return entry;
  }

  list(): readonly SavedTemplate[] {
    return this.saved;
  }
}
