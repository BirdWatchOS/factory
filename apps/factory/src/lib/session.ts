// The session and the remembered UI state.
//
// The session says whether this browser is signed in, names this deployment's live update
// namespace and says whether its Send to agent is on. It comes from GET /api/session
// (src/server/session.ts) once per page load: sign-in and sign-out both load the page again, so it
// cannot go stale. It also carries the session's file tag, which the file addresses carry.
//
// The UI values (sidebar, thread panel, channels section, theme) live in cookies, which
// the browser reads itself. The pages that use them render only in the browser
// (app/(signed-in)/layout.tsx), so their first render already shows the remembered layout.
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { setFileTag } from "~/lib/file-tag";
import { UI_COOKIES } from "~/lib/ui-cookies";

export type Theme = "system" | "light" | "dark";

/** Remembered UI state. Widths are null until the person resizes; callers apply defaults. */
export interface UiState {
  sidebarOpen: boolean;
  sidebarWidth: number | null;
  threadWidth: number | null;
  channelsOpen: boolean;
  /** The sidebar's Direct messages section is open. */
  directOpen: boolean;
  theme: Theme;
}

export interface Session {
  /** Whether the request carries a valid Better Auth session. */
  signedIn: boolean;
  /** The namespace of this deployment's live update channels (data/live-updates.tsx). */
  realtimeNamespace: string;
  /**
   * Send to agent is on in this deployment (TASK_RUNS_ENABLED=1). The task header and rows read it
   * before the slower task run availability answers, so they keep the button's place only when it
   * can come (features/tasks/agent-run/send-to-agent.tsx).
   */
  taskRuns: boolean;
  /**
   * A tag of this session alone, when signed in (lib/file-tag.ts). The file addresses carry it,
   * so the browser never shows a file it kept in memory for an earlier session without asking
   * the server.
   */
  fileTag?: string;
}

export { UI_COOKIES };

export type UiCookie = (typeof UI_COOKIES)[keyof UiState];

export const DEFAULT_UI: UiState = {
  sidebarOpen: true,
  sidebarWidth: null,
  threadWidth: null,
  channelsOpen: true,
  directOpen: true,
  theme: "system",
};

const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

function parseFlag(raw: string | undefined, fallback: boolean): boolean {
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return fallback;
}

function parseWidth(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n < 10_000 ? Math.round(n) : null;
}

function parseTheme(raw: string | undefined): Theme {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

/** UI state from cookie values. Anything missing or malformed falls back to the default. */
export function parseUi(cookies: Record<string, string | undefined>): UiState {
  const read = (key: keyof UiState) => {
    const raw = cookies[UI_COOKIES[key]];
    if (raw === undefined) return undefined;
    try {
      return decodeURIComponent(raw);
    } catch {
      return undefined;
    }
  };
  return {
    sidebarOpen: parseFlag(read("sidebarOpen"), DEFAULT_UI.sidebarOpen),
    sidebarWidth: parseWidth(read("sidebarWidth")),
    threadWidth: parseWidth(read("threadWidth")),
    channelsOpen: parseFlag(read("channelsOpen"), DEFAULT_UI.channelsOpen),
    directOpen: parseFlag(read("directOpen"), DEFAULT_UI.directOpen),
    theme: parseTheme(read("theme")),
  };
}

/** The session, asked of the server once per page load. */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async ({ signal }): Promise<Session> => {
    const response = await fetch("/api/session", { cache: "no-store", signal });
    if (!response.ok) throw new Error(`The session could not be read (${response.status}).`);
    const session = (await response.json()) as Session;
    setFileTag(session.fileTag);
    return session;
  },
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
});

/** The session. Suspends until the first answer. */
export function useSession(): Session {
  return useSuspenseQuery(sessionQuery).data;
}

// Browser only: the UI values as the person last set them, read from the cookies on first use.
let liveUi: UiState | undefined;
const uiListeners = new Set<() => void>();

const inBrowser = () => typeof window !== "undefined";

function readDocumentCookies(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of document.cookie.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

function encodeCookieValue(value: string | number | boolean): string {
  if (typeof value === "boolean") return value ? "1" : "0";
  return encodeURIComponent(String(typeof value === "number" ? Math.round(value) : value));
}

/**
 * Remembers one UI value for a year (path /, SameSite=Lax) and updates every useUi() reader.
 * Booleans are stored as 1 or 0 and numbers are rounded. Does nothing on the server.
 */
export function setUiCookie(name: UiCookie, value: string | number | boolean): void {
  if (!inBrowser()) return;
  const encoded = encodeCookieValue(value);
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${name}=${encoded}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax${secure}`;
  liveUi = parseUi({ ...readDocumentCookies(), [name]: encoded });
  for (const listener of uiListeners) listener();
}

function subscribeUi(listener: () => void): () => void {
  uiListeners.add(listener);
  return () => {
    uiListeners.delete(listener);
  };
}

function getUi(): UiState {
  liveUi ??= parseUi(readDocumentCookies());
  return liveUi;
}

const getDefaultUi = () => DEFAULT_UI;

/**
 * The remembered UI state: the cookies' values in the browser, changed at once by setUiCookie.
 * Prerendered HTML uses the defaults.
 */
export function useUi(): UiState {
  return useSyncExternalStore(subscribeUi, getUi, getDefaultUi);
}
