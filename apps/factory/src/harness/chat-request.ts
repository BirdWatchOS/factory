// Reading requests to the chat API (src/routes/api/chat/$.ts), kept pure for unit tests.

/** The longest message, in characters, after trimming. */
export const TEXT_MAX = 20_000;
/** The longest session title made from a first message. */
export const TITLE_MAX = 80;

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ChatRoute =
  | { kind: "create" }
  | { kind: "send"; sessionId: string }
  | { kind: "stop"; sessionId: string }
  | { kind: "events"; sessionId: string };

/** The endpoint a request is for, or null when there is none. Session IDs are lowercase UUIDs. */
export function matchRoute(method: string, pathname: string): ChatRoute | null {
  const parts = pathname.replace(/\/+$/, "").split("/");
  if (parts[1] !== "api" || parts[2] !== "chat" || parts[3] !== "sessions") return null;
  const [sessionId, action, ...extra] = parts.slice(4);
  if (sessionId === undefined) return method === "POST" ? { kind: "create" } : null;
  if (!SESSION_ID.test(sessionId) || extra.length > 0) return null;
  if (method === "POST" && action === "messages") return { kind: "send", sessionId };
  if (method === "POST" && action === "stop") return { kind: "stop", sessionId };
  if (method === "GET" && action === "events") return { kind: "events", sessionId };
  return null;
}

/** The message text of a { text } body, trimmed, or null when it is missing, empty or too long. */
export function messageText(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const text = (body as { text?: unknown }).text;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= TEXT_MAX ? trimmed : null;
}

/** The `after` query value: a whole number of 0 or more, 0 when absent, null when malformed. */
export function parseAfter(value: string | null): number | null {
  if (value === null || value === "") return 0;
  if (!/^\d{1,15}$/.test(value)) return null;
  return Number(value);
}

/** A new session's title: the first line of its first message, cut to TITLE_MAX characters. */
export function sessionTitle(text: string): string {
  const line = text.trim().split(/\r?\n/, 1)[0] ?? "";
  const chars = Array.from(line.trim());
  return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX).join("").trimEnd() : chars.join("");
}

/**
 * True for a browser request another site started. Browsers send Sec-Fetch-Site; the chat page's
 * own requests are same-origin. Without the header (not a browser) the request is allowed: it
 * still needs the session cookie.
 */
export function isCrossSite(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}
