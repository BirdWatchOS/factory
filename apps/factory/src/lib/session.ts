// The session and the remembered UI state, read once per page load.
//
// getSession() is a server function: it reads the Better Auth session and the factory_* cookies
// of the request. Root beforeLoad calls it through loadSession(). On the server every request gets
// its own call, and the result lives only in that request's router context. In the browser the
// first result is kept in this module (sign-in and sign-out both do full page loads, so it
// cannot go stale), so navigations and hover preloads make no server round trip.
//
// The UI values (sidebar, thread panel, channels section, theme, time zone) live in cookies so
// the server renders the same layout the browser will show, with no hydration mismatch.
import { rootRouteId, useRouteContext } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookies, getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { useSyncExternalStore } from "react";

import { validTimeZone } from "~/lib/time";

export type Theme = "system" | "light" | "dark";

/** Remembered UI state. Widths are null until the person resizes; callers apply defaults. */
export interface UiState {
  sidebarOpen: boolean;
  sidebarWidth: number | null;
  threadWidth: number | null;
  channelsOpen: boolean;
  theme: Theme;
  /** The browser's time zone as of its last visit; null on a first visit. */
  tz: string | null;
}

export interface Session {
  /** Whether the request carries a valid Better Auth session. */
  signedIn: boolean;
  /** The namespace of this deployment's live update channels (data/live-updates.tsx). */
  realtimeNamespace: string;
  ui: UiState;
}

/** The cookie behind each UI value. */
export const UI_COOKIES = {
  sidebarOpen: "factory_sidebar_open",
  sidebarWidth: "factory_sidebar_width",
  threadWidth: "factory_thread_width",
  channelsOpen: "factory_channels_open",
  theme: "factory_theme",
  tz: "factory_tz",
} as const satisfies Record<keyof UiState, string>;

export type UiCookie = (typeof UI_COOKIES)[keyof UiState];

export const DEFAULT_UI: UiState = {
  sidebarOpen: true,
  sidebarWidth: null,
  threadWidth: null,
  channelsOpen: true,
  theme: "system",
  tz: null,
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
    theme: parseTheme(read("theme")),
    tz: validTimeZone(read("tz")),
  };
}

/** Reads the session and the UI cookies of the current request. */
export const getSession = createServerFn({ method: "GET" }).handler(async (): Promise<Session> => {
  // Server code, loaded only here, so the browser bundle never holds it.
  const [{ sessionFromHeaders }, { realtimeNamespace }] = await Promise.all([
    import("@birdwatch/factory-backend/auth"),
    import("@birdwatch/factory-backend/realtime"),
  ]);
  const { identity, setCookies } = await sessionFromHeaders(getRequest().headers);
  // Each page load extends a session that is due, and sends the cookie with the new expiry.
  if (setCookies.length > 0) setResponseHeader("set-cookie", setCookies);
  return {
    signedIn: identity !== null,
    realtimeNamespace: realtimeNamespace(),
    ui: parseUi(getCookies()),
  };
});

// Browser only. Never touched on the server, where module state is shared by every request.
let clientSession: Session | undefined;
let liveUi: UiState | undefined;
const uiListeners = new Set<() => void>();

const inBrowser = () => typeof window !== "undefined";

/**
 * The session for root beforeLoad. The server asks every time; the browser asks once and then
 * answers from memory, with the UI values as the person last set them.
 */
export async function loadSession(): Promise<Session> {
  if (!inBrowser()) return await getSession();
  const session = clientSession ?? (await getSession());
  rememberSession(session);
  return { ...session, ui: liveUi ?? session.ui };
}

/** Seeds the browser's memory with the session the server rendered with. Idempotent. */
export function rememberSession(session: Session): void {
  if (!inBrowser()) return;
  clientSession ??= session;
  liveUi ??= session.ui;
}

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

const getLiveUi = () => liveUi ?? null;
const getNoUi = () => null;

/**
 * The remembered UI state. The server and hydration use the values the request carried; after
 * that, changes made with setUiCookie show at once.
 */
export function useUi(): UiState {
  const fromRequest = useRouteContext({ from: rootRouteId, select: (context) => context.ui });
  const live = useSyncExternalStore(subscribeUi, getLiveUi, getNoUi);
  return live ?? fromRequest;
}
