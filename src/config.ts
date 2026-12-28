/**
 * API configuration for the demos.
 *
 * Default is the built-in mock (no login, no token). Optional build/dev-time defaults come from
 * Vite env variables (see .env.example):
 *   VITE_HARTREN_MODE=mock | live
 *   VITE_HARTREN_API_URL=https://api.hartren.com
 *   VITE_HARTREN_API_TOKEN=<bearer token>   (optional; read only by `npm run dev`, never bundled)
 * The top-bar switcher can still change the mode, base URL and token at runtime.
 */

export type ApiMode = "mock" | "live";

export interface HartrenConfig {
  readonly mode: ApiMode;
  readonly baseUrl: string;
  readonly token: string;
}

export const DEFAULT_API_ORIGIN = "https://api.hartren.com";

/** Raw env values as Vite exposes them (all optional strings). */
export type EnvRecord = Readonly<Record<string, unknown>>;

/**
 * Normalize an API base URL: trim, drop trailing slashes, and add the "/api" prefix when the
 * user entered just the origin (https://api.hartren.com -> https://api.hartren.com/api).
 */
export function normalizeApiBaseUrl(input: string | undefined | null): string {
  let url = (input ?? "").trim().replace(/\/+$/, "");
  if (!url) url = DEFAULT_API_ORIGIN;
  if (!/\/api$/i.test(url)) url += "/api";
  return url;
}

export function parseMode(value: unknown): ApiMode {
  return typeof value === "string" && value.trim().toLowerCase() === "live" ? "live" : "mock";
}

/**
 * Build the starting config from env values. Unknown or missing mode falls back to mock.
 *
 * VITE_HARTREN_API_TOKEN is only honored in local dev (`isDev` true). In production builds it is
 * ignored, so a hosted build always starts with an empty token and the user pastes one into the
 * runtime top-bar input.
 */
export function readConfig(env: EnvRecord | undefined, isDev: boolean): HartrenConfig {
  const e = env ?? {};
  const str = (k: string) => (typeof e[k] === "string" ? (e[k] as string).trim() : "");
  return {
    mode: parseMode(e["VITE_HARTREN_MODE"]),
    baseUrl: normalizeApiBaseUrl(str("VITE_HARTREN_API_URL")),
    token: isDev ? str("VITE_HARTREN_API_TOKEN") : "",
  };
}

/** Why live mode cannot send requests yet, or null when it is ready. */
export function liveConfigProblem(cfg: Pick<HartrenConfig, "baseUrl" | "token">): string | null {
  const base = cfg.baseUrl.trim();
  if (!base) return "Enter the Hartren API base URL.";
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "The API base URL must start with http:// or https://.";
  if (!cfg.token.trim()) return "Enter a bearer token for the Live Hartren API.";
  return null;
}

// Static property access on import.meta.env. Never hand the whole `import.meta.env` object
// around: Vite inlines every VITE_* variable into that object, which would bake a token from
// .env.local into production dist/ bundles.
type ViteEnv = { readonly DEV?: boolean } & EnvRecord;
// Outside Vite (plain Node test runs) import.meta.env is undefined; treat that as not-dev.
const viteMetaEnv = (import.meta as unknown as { env?: ViteEnv }).env;
const IS_DEV: boolean = viteMetaEnv?.DEV === true;

export const ENV_CONFIG: HartrenConfig = readConfig(
  {
    VITE_HARTREN_MODE: viteMetaEnv?.VITE_HARTREN_MODE,
    VITE_HARTREN_API_URL: viteMetaEnv?.VITE_HARTREN_API_URL,
    // Only referenced inside the dev branch, so `vite build` (DEV = false) drops it entirely.
    VITE_HARTREN_API_TOKEN: viteMetaEnv?.DEV ? viteMetaEnv.VITE_HARTREN_API_TOKEN : "",
  },
  IS_DEV
);
