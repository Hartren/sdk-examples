import { normalizeApiBaseUrl } from "../config.ts";
import { ReportingApiError } from "../reporting/mockReportingApi.ts";
import type { HttpTraceListener } from "../reporting/liveReportingApi.ts";

export interface WorklistOrderSummary {
  readonly orderKey: string;
  readonly accessionNumber: string;
  readonly procedureName: string;
  readonly modality: string;
  readonly status: string;
  readonly mode: "mock" | "live";
}

export interface OrdersClient {
  getSettings(): Promise<{ mode: "mock" | "live"; enabled: boolean; hl7Gateway: string }>;
  queryOrders(input: { search?: string; accessions?: string[]; limit?: number }): Promise<readonly WorklistOrderSummary[]>;
  matchOrder(input: { reportId: string; studyInstanceUid?: string; accessionNumber?: string }): Promise<{ mode: "mock" | "live"; matched: boolean; orderKey: string }>;
  linkOrders(input: { reportId: string; orderKeys: string[] }): Promise<{ mode: "mock" | "live"; linkedCount: number }>;
}

const MOCK_ORDERS: readonly WorklistOrderSummary[] = [
  { orderKey: "ORD-99102", accessionNumber: "ACC-2026-4410", procedureName: "CT Chest with Contrast", modality: "CT", status: "scheduled", mode: "mock" },
  { orderKey: "ORD-99215", accessionNumber: "ACC-2026-4422", procedureName: "MRI Brain without Contrast", modality: "MR", status: "in-progress", mode: "mock" },
  { orderKey: "ORD-99340", accessionNumber: "ACC-2026-4439", procedureName: "MRI Lumbar Spine without Contrast", modality: "MR", status: "scheduled", mode: "mock" },
];

export class MockOrdersApi implements OrdersClient {
  async getSettings() {
    return { mode: "mock" as const, enabled: true, hl7Gateway: "MLLP TLS (simulated)" };
  }

  async queryOrders(input: { search?: string; accessions?: string[]; limit?: number }): Promise<readonly WorklistOrderSummary[]> {
    const q = input.search?.trim().toLowerCase();
    const filtered = MOCK_ORDERS.filter((o) => {
      if (input.accessions?.length && !input.accessions.includes(o.accessionNumber)) return false;
      if (q && !(o.accessionNumber.toLowerCase().includes(q) || o.procedureName.toLowerCase().includes(q))) return false;
      return true;
    });
    return filtered.slice(0, input.limit ?? 10);
  }

  async matchOrder(input: { reportId: string; accessionNumber?: string }) {
    const found = MOCK_ORDERS.find((o) => o.accessionNumber === input.accessionNumber);
    return { mode: "mock" as const, matched: Boolean(found), orderKey: found?.orderKey ?? "" };
  }

  async linkOrders(input: { reportId: string; orderKeys: string[] }) {
    return { mode: "mock" as const, linkedCount: input.orderKeys.length };
  }
}

export interface LiveOrdersOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly onTrace?: HttpTraceListener;
}

export class LiveOrdersApi implements OrdersClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onTrace?: HttpTraceListener;

  constructor(opts: LiveOrdersOptions) {
    this.baseUrl = normalizeApiBaseUrl(opts.baseUrl);
    if (!/^https?:\/\/[^\s/]+/i.test(this.baseUrl)) {
      throw new ReportingApiError(0, "The API base URL must start with http:// or https://.");
    }
    this.token = opts.token.trim();
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
    this.onTrace = opts.onTrace;
  }

  private async request(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<unknown> {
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
      throw new ReportingApiError(0, "Could not reach the Hartren Orders API (network or CORS error).");
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    this.onTrace?.({ method, path, url: this.baseUrl + path, status: res.status, ms: Math.round(performance.now() - started), request: body, response: parsed });
    if (!res.ok) throw new ReportingApiError(res.status, "Hartren Orders API returned HTTP " + res.status + ".");
    return parsed;
  }

  async getSettings() {
    const data = (await this.request("GET", "/orders/settings")) as Record<string, unknown>;
    return { mode: "live" as const, enabled: Boolean(data.enabled ?? true), hl7Gateway: String(data.gateway ?? "Configured") };
  }

  async queryOrders(input: { search?: string; accessions?: string[]; limit?: number }): Promise<readonly WorklistOrderSummary[]> {
    const data = await this.request("POST", "/orders/query", {
      search: input.search ?? null,
      accessions: input.accessions ?? null,
      limit: input.limit ?? 10,
      includeImages: false,
    });
    // Documented POST /api/orders/query response: { status, rows: [{ orderKey, accession, exam, modality, status, ... }] }.
    const obj = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
    const rows = Array.isArray(data)
      ? data
      : obj && Array.isArray(obj.rows)
        ? (obj.rows as unknown[])
        : obj && Array.isArray(obj.orders)
          ? (obj.orders as unknown[])
          : [];
    return rows.map((row, idx) => {
      const r = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
      return {
        orderKey: String(r.orderKey ?? r.id ?? "live-order-" + idx),
        accessionNumber: String(r.accession ?? r.accessionNumber ?? "N/A"),
        procedureName: String(r.exam ?? r.procedureText ?? r.procedureName ?? r.description ?? "Order"),
        modality: String(r.modality ?? "OT"),
        status: String(r.worklistStatus ?? r.status ?? r.orderStatus ?? "open"),
        mode: "live" as const,
      };
    });
  }

  async matchOrder(input: { reportId: string; studyInstanceUid?: string; accessionNumber?: string }) {
    const data = (await this.request("POST", "/orders/match", input)) as Record<string, unknown>;
    return {
      mode: "live" as const,
      matched: Boolean(data.matched ?? true),
      orderKey: String(data.orderKey ?? input.accessionNumber ?? "matched"),
    };
  }

  async linkOrders(input: { reportId: string; orderKeys: string[] }) {
    await this.request("PUT", "/orders/links", input);
    return { mode: "live" as const, linkedCount: input.orderKeys.length };
  }
}
