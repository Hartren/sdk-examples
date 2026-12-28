/**
 * Live client for the real Hartren Reporting API. Implements the same surface as MockReportingApi
 * (createReport, generate, saveDraft, prelim, sign) so the demo Reporting widget can switch
 * between the built-in mock and a real server without changing its UI.
 *
 * Routes (relative to the API base, e.g. https://api.hartren.com/api):
 *   POST /StructuredReport?session=                               create a report
 *   POST /StructuredReport/StructuredReportItem?session=&structuredReportId=   add dictation / measurements
 *   DELETE /StructuredReport/StructuredReportItem?session=&structuredReportId=&reportItemId=   remove one
 *   POST /StructuredReport/Generate?session=&structuredReportId=   generate with an inline template
 *   POST /StructuredReport/Derive?session=&structuredReportId=     derive impression / recommendation
 *   POST /StructuredReport/SaveDraft | /Prelim | /Sign ?session=   save the report body with a status
 *
 * Every request and response is reported to an optional trace callback with its HTTP status, so the
 * demo event log can show the live traffic. The bearer token is only sent in the Authorization header.
 */
import { liveConfigProblem, normalizeApiBaseUrl } from "../config.ts";
import {
  ReportingApiError,
  SECTIONS,
  TEMPLATES,
  describeAnnotation,
  missingRequiredFields,
  type GenerateDraft,
  type GeneratedRecord,
  type ReportRecord,
  type ReportSections,
  type ReportStatus,
  type SectionId,
} from "./mockReportingApi.ts";
import { mergeGenerated, ownLines, type GeneratedText } from "./hostReport.ts";
import type { ScanKind } from "../viewer/scanModel.ts";
import type { ViewerMeasurement } from "../../viewer-adapter-mock/src/mockViewerAdapter.ts";
import { isViewerAnnotation } from "../viewer/mockViewerAdapter.ts";

export interface HttpTraceEntry {
  readonly method: string;
  readonly path: string;
  readonly url: string;
  readonly request?: unknown;
  readonly status: number;
  readonly response?: unknown;
  readonly ms: number;
}

export type HttpTraceListener = (entry: HttpTraceEntry) => void;

export interface LiveClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly session?: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: HttpTraceListener;
}

export interface ReportingApiClient {
  createReport(scan: ScanKind): Promise<ReportRecord>;
  /** The lists must be complete: items that are no longer in them are removed from the report. */
  generate(
    reportId: string,
    annotations: readonly ViewerMeasurement[],
    dictation: readonly string[],
    draft?: GenerateDraft
  ): Promise<GeneratedRecord>;
  saveDraft(reportId: string, sections: ReportSections): Promise<ReportRecord>;
  prelim(reportId: string, sections: ReportSections): Promise<ReportRecord>;
  sign(reportId: string, sections: ReportSections): Promise<ReportRecord>;
}

type BodyAction = "SaveDraft" | "Prelim" | "Sign";

let sessionCounter = 0;
export function newSessionId(): string {
  sessionCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return "sdk-examples-" + Date.now().toString(36) + "-" + sessionCounter + rand;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function pickString(raw: unknown, ...keys: string[]): string | undefined {
  if (!isRecord(raw)) return undefined;
  for (const k of keys) if (typeof raw[k] === "string") return raw[k] as string;
  return undefined;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unescapeHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

/** Serialize the structured sections to the HTML body the SaveDraft / Prelim / Sign routes store. */
export function sectionsToHtml(sections: ReportSections): string {
  const parts = SECTIONS.map((s) => {
    const lines = sections[s.id]
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => "<p>" + escapeHtml(l) + "</p>")
      .join("");
    return "<h3>" + s.title.toUpperCase() + "</h3>" + (lines || "<p></p>");
  });
  return "<section>" + parts.join("") + "</section>";
}

/** Read sections back from a stored HTML body (best effort; unknown layouts return nothing). */
export function htmlToSections(html: string): Partial<ReportSections> {
  const out: Partial<ReportSections> = {};
  const re = /<h3[^>]*>\s*([A-Za-z ]+?)\s*<\/h3>([\s\S]*?)(?=<h3|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const def = SECTIONS.find((s) => s.title.toLowerCase() === m![1].toLowerCase());
    if (!def) continue;
    const body = m[2]
      .replace(/<\/(p|div|li)>/gi, "\n")
      .split("\n")
      .map(unescapeHtml)
      .filter(Boolean)
      .join("\n");
    out[def.id] = body;
  }
  return out;
}

export function statusFromWire(value: string | undefined, fallback: ReportStatus): ReportStatus {
  const v = (value ?? "").toLowerCase();
  if (v === "signed") return "Signed";
  if (v === "preliminary" || v === "prelim") return "Preliminary";
  if (v === "draft") return "Draft";
  return fallback;
}

/** Map a Generate result xpath (e.g. //section[@data-section-name='FINDINGS']//...) to a section. */
export function sectionForXpath(xpath: string | null | undefined): SectionId | null {
  if (!xpath) return null;
  const x = xpath.toLowerCase();
  for (const s of SECTIONS) {
    if (x.includes(s.id) || x.includes(s.title.toLowerCase())) return s.id;
  }
  return null;
}

/** Inline template (never stored) with one generative field per structured section. Pass typed text to send it instead of the defaults. */
export function inlineTemplateFor(scan: ScanKind, typed: Partial<ReportSections> = {}): Record<string, unknown> {
  return {
    templateId: "sdk-examples-" + scan,
    name: TEMPLATES[scan].name,
    templateType: "structured",
    sections: SECTIONS.map((s) => ({
      sectionName: s.title.toUpperCase(),
      displayName: s.title,
      sectionType: "MultiLine",
      fields: [
        {
          name: s.id,
          displayName: s.title,
          template:
            '<div id="' + s.id + '" data-field-name="' + s.id + '" data-field-type="GENERATIVE">' +
            escapeHtml(typed[s.id] || TEMPLATES[scan].defaults[s.id]) +
            "</div>",
        },
      ],
    })),
  };
}

function errorDetail(status: number, body: unknown): { detail: string; missing: string[] } {
  let detail = "";
  let missing: string[] = [];
  if (typeof body === "string") detail = body;
  else if (isRecord(body)) {
    detail = pickString(body, "message", "detail", "error", "title") ?? "";
    const mf = body["missingFields"] ?? body["MissingFields"];
    if (Array.isArray(mf)) missing = mf.filter((x): x is string => typeof x === "string");
  }
  if (!detail) {
    if (status === 0) detail = "Could not reach the Hartren API (network error or the browser blocked the request, e.g. CORS).";
    else if (status === 401) detail = "The Hartren API rejected the bearer token (401 Unauthorized).";
    else if (status === 403) detail = "The bearer token is not allowed to use this Hartren API route (403 Forbidden).";
    else detail = "The Hartren API answered HTTP " + status + ".";
  }
  return { detail, missing };
}

/** Low-level JSON request helper with tracing and error mapping. */
export class LiveHartrenClient {
  readonly baseUrl: string;
  readonly session: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;

  constructor(opts: LiveClientOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    this.token = opts.token.trim();
    this.session = opts.session ?? newSessionId();
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  async request(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const problem = liveConfigProblem({ baseUrl: this.baseUrl, token: this.token });
    if (problem) throw new ReportingApiError(401, problem);
    const url = this.baseUrl + path;
    const started = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + this.token },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.onTrace?.({ method, path, url, request: body, status: 0, response: { error: msg }, ms: Date.now() - started });
      throw new ReportingApiError(0, errorDetail(0, null).detail + " (" + msg + ")");
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* keep text */
    }
    this.onTrace?.({ method, path, url, request: body, status: res.status, response: parsed, ms: Date.now() - started });
    if (!res.ok) {
      const { detail, missing } = errorDetail(res.status, parsed);
      throw new ReportingApiError(res.status, detail, missing);
    }
    return { status: res.status, body: parsed };
  }

  reportQuery(reportId: string): string {
    return "?session=" + encodeURIComponent(this.session) + "&structuredReportId=" + encodeURIComponent(reportId);
  }

  async createReport(): Promise<{ reportId: string; status: ReportStatus }> {
    const r = await this.request("POST", "/StructuredReport?session=" + encodeURIComponent(this.session), { items: [] });
    const reportId = pickString(r.body, "reportID", "reportId", "structuredReportId");
    if (!reportId) throw new ReportingApiError(502, "The Hartren API did not return a report id.");
    return { reportId, status: statusFromWire(pickString(r.body, "letterStatus", "LetterStatus"), "Draft") };
  }

  async addItem(reportId: string, item: Record<string, unknown>): Promise<string | undefined> {
    const r = await this.request("POST", "/StructuredReport/StructuredReportItem" + this.reportQuery(reportId), item);
    return pickString(r.body, "itemID", "itemId", "ItemID");
  }

  /** Remove a report item. An item that is already gone is not an error. */
  async removeItem(reportId: string, itemId: string): Promise<void> {
    const path = "/StructuredReport/StructuredReportItem" + this.reportQuery(reportId) + "&reportItemId=" + encodeURIComponent(itemId);
    try {
      await this.request("DELETE", path);
    } catch (err) {
      if (!(err instanceof ReportingApiError && err.status === 404)) throw err;
    }
  }

  async generate(reportId: string, template: Record<string, unknown>): Promise<readonly Record<string, unknown>[]> {
    const r = await this.request("POST", "/StructuredReport/Generate" + this.reportQuery(reportId), {
      template,
      reportItemsIds: [],
      analysisMode: "Full",
    });
    if (!Array.isArray(r.body)) throw new ReportingApiError(502, "Generate answered with an unexpected format.");
    return r.body.filter(isRecord);
  }

  async derive(reportId: string, kind: string): Promise<{ itemType: string; itemText: string }> {
    const r = await this.request("POST", "/StructuredReport/Derive" + this.reportQuery(reportId), { kind });
    return {
      itemType: pickString(r.body, "itemType", "ItemType") ?? "Impression",
      itemText: pickString(r.body, "text", "itemText", "Text") ?? "",
    };
  }

  async saveBody(action: BodyAction, reportId: string, sections: ReportSections): Promise<{ status?: string; html?: string }> {
    const html = sectionsToHtml(sections);
    const r = await this.request("POST", "/StructuredReport/" + action + "?session=" + encodeURIComponent(this.session), {
      structuredReportId: reportId,
      bodyHtml: html,
      letterHtml: html,
    });
    return { status: pickString(r.body, "letterStatus", "LetterStatus"), html: pickString(r.body, "bodyHtml", "letterHtml") };
  }
}

interface LiveRecord {
  scan: ScanKind;
  status: ReportStatus;
  sections: ReportSections;
  /** Items on the server, with the ID the API gave each one. */
  sentItems: Map<string, string | undefined>;
}

/** Reporting client backed by the real Hartren API, matching the mock's method surface. */
export class LiveReportingApi implements ReportingApiClient {
  private readonly reports = new Map<string, LiveRecord>();
  readonly client: LiveHartrenClient;

  constructor(opts: LiveClientOptions | LiveHartrenClient) {
    this.client = opts instanceof LiveHartrenClient ? opts : new LiveHartrenClient(opts);
  }

  private get(reportId: string): LiveRecord {
    const r = this.reports.get(reportId);
    if (!r) throw new ReportingApiError(404, "Report " + reportId + " was not found.");
    return r;
  }

  private assertEditable(r: LiveRecord): void {
    if (r.status === "Signed") throw new ReportingApiError(409, "Report is signed and can no longer be edited.");
  }

  private record(reportId: string, r: LiveRecord): ReportRecord {
    return { reportId, scan: r.scan, status: r.status, sections: { ...r.sections }, updatedAt: new Date().toISOString() };
  }

  async createReport(scan: ScanKind): Promise<ReportRecord> {
    const created = await this.client.createReport();
    const rec: LiveRecord = {
      scan,
      status: created.status,
      sections: { ...TEMPLATES[scan].defaults },
      sentItems: new Map(),
    };
    this.reports.set(created.reportId, rec);
    return this.record(created.reportId, rec);
  }

  /**
   * Store dictation lines and viewer annotations as report items (each only once per report).
   * exact also removes items that are no longer in the lists. Use it only when the lists are complete.
   */
  async syncItems(
    reportId: string,
    annotations: readonly ViewerMeasurement[],
    dictation: readonly string[],
    opts: { readonly typedFindings?: readonly string[]; readonly exact?: boolean; readonly noIdHint?: string } = {}
  ): Promise<void> {
    const r = this.get(reportId);
    const typed = (opts.typedFindings ?? []).filter((t) => !dictation.includes(t));
    if (opts.exact) {
      const wanted = new Set([...dictation.map((l) => "d:" + l.trim()), ...typed.map((t) => "t:" + t), ...annotations.map((a) => "a:" + a.id)]);
      for (const [key, itemId] of [...r.sentItems]) {
        if (wanted.has(key)) continue;
        if (!itemId) {
          const hint = opts.noIdHint ?? "Try again to start a new report.";
          throw new ReportingApiError(502, "A deleted item could not be removed, because the API gave it no ID. " + hint);
        }
        await this.client.removeItem(reportId, itemId);
        r.sentItems.delete(key);
      }
    }
    for (const text of typed) {
      if (r.sentItems.has("t:" + text)) continue;
      r.sentItems.set("t:" + text, await this.client.addItem(reportId, { itemType: "Finding", itemText: text, source: "User" }));
    }
    for (const line of dictation) {
      const text = line.trim();
      const key = "d:" + text;
      if (!text || r.sentItems.has(key)) continue;
      r.sentItems.set(key, await this.client.addItem(reportId, { itemType: "Finding", itemText: text, source: "Dictation" }));
    }
    for (const a of annotations) {
      const key = "a:" + a.id;
      if (r.sentItems.has(key)) continue;
      const text = describeAnnotation(a).replace(/^[MF]\d+:\s*/, "");
      const item =
        a.value !== undefined
          ? { itemType: "Measurement", itemText: text, imageId: a.id, toolName: "Length", source: "Dicom" }
          : { itemType: "Finding", itemText: text, Organ: isViewerAnnotation(a) ? a.region : undefined, source: "User" };
      r.sentItems.set(key, await this.client.addItem(reportId, item));
    }
  }

  async generate(
    reportId: string,
    annotations: readonly ViewerMeasurement[],
    dictation: readonly string[],
    draft?: GenerateDraft
  ): Promise<GeneratedRecord> {
    const r = this.get(reportId);
    this.assertEditable(r);
    const { sections: form, generated } = draft ?? { sections: r.sections, generated: r.sections };
    const typed = (id: SectionId) => ownLines(form, generated, id);
    await this.syncItems(reportId, annotations, dictation, {
      typedFindings: typed("findings"),
      exact: true,
      noIdHint: "You can still edit and sign the report by hand.",
    });
    // Typed findings are sent as report items, the other sections in the template.
    const template = inlineTemplateFor(draft?.template ?? r.scan, {
      indication: form.indication,
      technique: form.technique,
      impression: typed("impression").join("\n"),
      recommendation: typed("recommendation").join("\n"),
    });
    const results = await this.client.generate(reportId, template);
    const values: GeneratedText = {};
    let mapped = 0;
    for (const g of results) {
      const id = sectionForXpath(pickString(g, "xpath"));
      const value = pickString(g, "value");
      if (id && value !== undefined) {
        // An empty value means that there is no text for the section, not that its text must go.
        if (value.trim()) values[id] = value;
        mapped += 1;
      }
    }
    if (results.length > 0 && mapped === 0) {
      throw new ReportingApiError(502, "Generate returned " + results.length + " value(s) that did not match a report section.");
    }
    r.sections = mergeGenerated(form, generated, values).form;
    return { ...this.record(reportId, r), values };
  }

  private async save(action: BodyAction, reportId: string, sections: ReportSections, fallback: ReportStatus): Promise<ReportRecord> {
    const r = this.get(reportId);
    this.assertEditable(r);
    if (action !== "SaveDraft") {
      const missing = missingRequiredFields(sections);
      if (missing.length > 0) {
        throw new ReportingApiError(409, "Cannot " + (action === "Sign" ? "sign" : "prelim") + ": required fields are empty.", missing);
      }
    }
    const saved = await this.client.saveBody(action, reportId, sections);
    r.sections = { ...sections, ...(saved.html ? htmlToSections(saved.html) : {}) };
    r.status = statusFromWire(saved.status, fallback);
    return this.record(reportId, r);
  }

  saveDraft(reportId: string, sections: ReportSections): Promise<ReportRecord> {
    return this.save("SaveDraft", reportId, sections, this.get(reportId).status);
  }

  prelim(reportId: string, sections: ReportSections): Promise<ReportRecord> {
    return this.save("Prelim", reportId, sections, "Preliminary");
  }

  sign(reportId: string, sections: ReportSections): Promise<ReportRecord> {
    return this.save("Sign", reportId, sections, "Signed");
  }
}
