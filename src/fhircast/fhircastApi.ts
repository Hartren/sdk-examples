import { normalizeApiBaseUrl } from "../config.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";
import type { FhircastContextItem } from "./fhircastModel.ts";
import type { HttpTraceListener } from "../reporting/liveReportingApi.ts";
import type { FhircastEventName } from "./fhircastModel.ts";

export interface FhircastHub {
  readonly id: string;
  readonly name: string;
}

export interface FhircastSettings {
  readonly mode: "mock" | "live";
  /** Whether FHIRcast is turned on for the tenant. */
  readonly enabled: boolean;
  /** Whether Hartren may send events to the hub. */
  readonly driver: boolean;
  readonly hubs: readonly FhircastHub[];
}

/** Send hubId for one of the tenant's hubs, or launchHubUrl and launchTopic when they come from a SMART launch. */
export interface FhircastSessionInput {
  readonly hubId?: string;
  readonly launchHubUrl?: string;
  readonly launchTopic?: string;
}

export interface FhircastSessionResult {
  readonly mode: "mock" | "live";
  readonly hubId: string;
  readonly hubUrl: string;
  readonly topic: string;
  readonly status: "subscribed";
}

export interface SmartTokenResult {
  readonly mode: "mock" | "live";
  readonly launchId: string;
  /** Seconds until the session ends, or null when the API does not say. */
  readonly expiresIn: number | null;
  readonly status: "redeemed" | "refreshed" | "ended";
  /** Hub, topic and scope of the launch, when the API returns them. */
  readonly hubUrl?: string;
  readonly topic?: string;
  readonly scope?: string;
}

export interface FhircastDriveInput {
  readonly hubId: string;
  readonly topic: string;
  readonly event: FhircastEventName;
  readonly context: readonly FhircastContextItem[];
  readonly versionId?: string;
}

export interface FhircastDriveResult {
  readonly mode: "mock" | "live";
  readonly accepted: boolean;
  /** The version the hub gave the report. The live API does not return it: it arrives with the event on /ws/fhircast. */
  readonly contextVersionId?: string;
}

export interface FhircastClient {
  getSettings(): Promise<FhircastSettings>;
  createSession(input: FhircastSessionInput): Promise<FhircastSessionResult>;
  driveEvent(input: FhircastDriveInput): Promise<FhircastDriveResult>;
  redeemSmartToken(input: { hubId: string; code: string; codeVerifier: string; redirectUri: string }): Promise<SmartTokenResult>;
  refreshSmartToken(launchId: string): Promise<SmartTokenResult>;
  endSmartSession(launchId: string): Promise<SmartTokenResult>;
}

function hubRefused(event: FhircastEventName, status: number, reason = ""): ReportingApiError {
  return new ReportingApiError(status, ("The FHIRcast hub did not accept " + event + " (hub status " + status + "). " + reason).trim() + " Nothing was changed.");
}

/** For an answer without the values the next step needs. Using made-up ones would look like success. */
function unexpectedAnswer(missing: string): ReportingApiError {
  return new ReportingApiError(0, "Unexpected answer: the Hartren API did not return " + missing + ".");
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const seconds = (value: unknown): number | null => (typeof value === "number" && value > 0 ? value : null);

export class MockFhircastApi implements FhircastClient {
  /** The open reports of the simulated hub, with the version it gave each one. */
  private readonly openReports = new Map<string, string>();

  async getSettings() {
    return { mode: "mock" as const, enabled: true, driver: true, hubs: [{ id: "hub-pacs-demo", name: "Demo hub" }] };
  }

  async createSession(input: FhircastSessionInput): Promise<FhircastSessionResult> {
    return {
      mode: "mock",
      hubId: input.hubId?.trim() || "hub-pacs-demo",
      hubUrl: input.launchHubUrl?.trim() || "https://fhircast.example.org/hub",
      topic: input.launchTopic?.trim() || "topic-workstation-01",
      status: "subscribed",
    };
  }

  /** Follows the FHIRcast rules for reports: an update needs an open report and its current version, and gets a new version. */
  async driveEvent(input: FhircastDriveInput): Promise<FhircastDriveResult> {
    const accepted = { mode: "mock" as const, accepted: true };
    if (!input.event.startsWith("DiagnosticReport-")) return accepted;
    const report = input.context.find((c) => c.key === "report");
    const ref = report?.reference?.reference ?? "DiagnosticReport/" + String(report?.resource?.id);
    if (input.event === "DiagnosticReport-close") {
      this.openReports.delete(ref);
      return accepted;
    }
    if (input.event === "DiagnosticReport-update") {
      if (!this.openReports.has(ref)) throw hubRefused(input.event, 409, "The report is not open.");
      if (this.openReports.get(ref) !== input.versionId) throw hubRefused(input.event, 409, "The report version is not the current one.");
    }
    const contextVersionId = crypto.randomUUID();
    this.openReports.set(ref, contextVersionId);
    return { ...accepted, contextVersionId };
  }

  async redeemSmartToken(): Promise<SmartTokenResult> {
    return { mode: "mock", launchId: "smart-launch-" + Math.random().toString(36).slice(2, 8), expiresIn: 3600, status: "redeemed" };
  }

  async refreshSmartToken(launchId: string): Promise<SmartTokenResult> {
    return { mode: "mock", launchId, expiresIn: 3600, status: "refreshed" };
  }

  async endSmartSession(launchId: string): Promise<SmartTokenResult> {
    return { mode: "mock", launchId, expiresIn: 0, status: "ended" };
  }
}

export interface LiveClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: HttpTraceListener;
}

export class LiveFhircastApi implements FhircastClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;

  constructor(opts: LiveClientOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    if (!/^https?:\/\/[^\s/]+/i.test(this.baseUrl)) {
      throw new ReportingApiError(0, "The API base URL must start with http:// or https://.");
    }
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  private async request(method: "GET" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> {
    const started = performance.now();
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method,
        headers: {
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          Authorization: "Bearer " + this.token,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      this.onTrace?.({ method, path, url: this.baseUrl + path, status: 0, ms: Math.round(performance.now() - started), request: body, response: { error: "network" } });
      throw new ReportingApiError(0, "Could not reach the Hartren API (network or CORS error).");
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    this.onTrace?.({ method, path, url: this.baseUrl + path, status: res.status, ms: Math.round(performance.now() - started), request: body, response: parsed });
    if (!res.ok) {
      throw new ReportingApiError(res.status, "Hartren FHIRcast API returned HTTP " + res.status + ".");
    }
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  }

  async getSettings() {
    const data = await this.request("GET", "/Fhircast/Settings");
    return {
      mode: "live" as const,
      enabled: data.enabled === true,
      driver: data.driver === true,
      hubs: (Array.isArray(data.hubs) ? (data.hubs as Array<Record<string, unknown> | null>) : []).flatMap((h) =>
        typeof h?.id === "string" ? [{ id: h.id, name: typeof h.name === "string" ? h.name : h.id }] : []
      ),
    };
  }

  async createSession(input: FhircastSessionInput): Promise<FhircastSessionResult> {
    const data = await this.request("POST", "/Fhircast/Session", input);
    const topic = text(data.topic);
    if (!topic) throw unexpectedAnswer("a topic");
    return {
      mode: "live",
      hubId: text(data.hubId) ?? input.hubId ?? "",
      hubUrl: text(data.hubUrl) ?? input.launchHubUrl ?? "",
      topic,
      status: "subscribed",
    };
  }

  async driveEvent(input: FhircastDriveInput): Promise<FhircastDriveResult> {
    const data = await this.request("POST", "/Fhircast/Drive", input);
    // The API answers 200 even when the hub refuses the event; the hub's own status is in hubStatus.
    const hubStatus = Number(data.hubStatus);
    if (hubStatus && (hubStatus < 200 || hubStatus > 299)) {
      throw hubRefused(input.event, hubStatus);
    }
    return { mode: "live" as const, accepted: true };
  }

  async redeemSmartToken(input: { hubId: string; code: string; codeVerifier: string; redirectUri: string }): Promise<SmartTokenResult> {
    const data = await this.request("POST", "/Fhircast/Smart/Token", input);
    const launchId = text(data.launchId);
    if (!launchId) throw unexpectedAnswer("a launch ID");
    return {
      mode: "live",
      launchId,
      expiresIn: seconds(data.expiresIn),
      status: "redeemed",
      hubUrl: text(data.hubUrl),
      topic: text(data.topic),
      scope: text(data.scope),
    };
  }

  async refreshSmartToken(launchId: string): Promise<SmartTokenResult> {
    const data = await this.request("POST", "/Fhircast/Smart/Refresh", { launchId });
    const newLaunchId = text(data.launchId);
    if (!newLaunchId && !text(data.accessToken) && seconds(data.expiresIn) === null) throw unexpectedAnswer("a refreshed session");
    return {
      mode: "live",
      launchId: newLaunchId ?? launchId,
      expiresIn: seconds(data.expiresIn),
      status: "refreshed",
    };
  }

  async endSmartSession(launchId: string): Promise<SmartTokenResult> {
    await this.request("POST", "/Fhircast/Smart/End", { launchId });
    return { mode: "live", launchId, expiresIn: 0, status: "ended" };
  }
}
