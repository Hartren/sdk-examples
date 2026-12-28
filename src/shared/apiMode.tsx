/**
 * Global API mode: built-in mock (default, no login) or a live Hartren API base URL + bearer token.
 * The mode, base URL and token start from optional VITE_HARTREN_* env defaults and can be changed
 * at runtime with the top-bar switcher. Everything is kept in memory only (never localStorage).
 *
 * The state lives in a small external store so the React demos (via context) and the
 * <hartren-reporting> web component (its own React root inside shadow DOM) share one mode.
 */
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { ENV_CONFIG, liveConfigProblem, normalizeApiBaseUrl, type ApiMode } from "../config.ts";

export type { ApiMode } from "../config.ts";

export interface ApiModeSnapshot {
  readonly mode: ApiMode;
  readonly baseUrl: string;
  readonly token: string;
}

export interface ApiModeState extends ApiModeSnapshot {
  setMode(mode: ApiMode): void;
  /** Change several settings at once, so a report is opened only once. */
  apply(next: ApiModeSnapshot): void;
}

let snapshot: ApiModeSnapshot = { mode: ENV_CONFIG.mode, baseUrl: ENV_CONFIG.baseUrl, token: ENV_CONFIG.token };
const listeners = new Set<() => void>();

function update(patch: Partial<ApiModeSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const l of listeners) l();
}

export const apiModeStore = {
  get: (): ApiModeSnapshot => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setMode(mode: ApiMode): void {
    update({ mode });
  },
  /** Apply a full snapshot: from the top bar, or from the host page (used by the embedded iframe guest). */
  apply(next: ApiModeSnapshot): void {
    if (next.mode !== "mock" && next.mode !== "live") return;
    update({ mode: next.mode, baseUrl: String(next.baseUrl ?? ""), token: String(next.token ?? "") });
  },
  /** Reset to the env defaults (used by tests). */
  reset(): void {
    update({ mode: ENV_CONFIG.mode, baseUrl: ENV_CONFIG.baseUrl, token: ENV_CONFIG.token });
  },
};

const actions = {
  setMode: apiModeStore.setMode,
  apply: apiModeStore.apply,
};

export function useApiModeSnapshot(): ApiModeSnapshot {
  return useSyncExternalStore(apiModeStore.subscribe, apiModeStore.get, apiModeStore.get);
}

const Ctx = createContext<boolean>(false);

export function ApiModeProvider({ children }: { children: ReactNode }) {
  return <Ctx.Provider value={true}>{children}</Ctx.Provider>;
}

export function useApiMode(): ApiModeState {
  const ok = useContext(Ctx);
  if (!ok) throw new Error("ApiModeProvider missing");
  const snap = useApiModeSnapshot();
  return { ...snap, ...actions };
}

/** True when live mode is selected and a base URL + token are configured. */
export function isLiveReady(s: ApiModeSnapshot): boolean {
  return s.mode === "live" && liveConfigProblem(s) === null;
}

export { liveConfigProblem, normalizeApiBaseUrl };
