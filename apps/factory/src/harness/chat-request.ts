// Parses chat API requests for src/server/chat-api.ts. The helpers are pure for unit tests.
import { type AuthMethod, CLAUDE_CODE, isKnownModel } from "@birdwatch/factory-harness-provider";

import type { HostRef } from "./hosts";

/** The longest message, in characters, after trimming. */
export const TEXT_MAX = 20_000;
/** The longest session title made from a first message. */
export const TITLE_MAX = 80;
/** Why a message was refused. */
export const TEXT_RULE = `A message is 1 to ${TEXT_MAX} characters of text.`;

/** Session and machine IDs are lowercase UUIDs. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
  if (!ID.test(sessionId) || extra.length > 0) return null;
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

/** A new session as POST /api/chat/sessions asks for it, checked. */
export interface CreateBody {
  /** The first message, trimmed. */
  text: string;
  host: HostRef;
  /** One of Claude Code's model ids, or null for the harness's default. */
  model: string | null;
  authMethod: AuthMethod;
}

/**
 * Reads the body of POST /api/chat/sessions: { text, host?, model?, authMethod? }. The host is a
 * sandbox unless the body names a machine by its machineId. The model is null (the harness's
 * default) unless the body names one of Claude Code's models. The auth method is the API key
 * unless the body asks for a subscription, which only a machine may use (D131). Whether the machine
 * exists and is the person's own is the backend's check. Returns the error to show when the body
 * breaks a rule.
 */
export function parseCreateBody(body: unknown): CreateBody | { error: string } {
  const text = messageText(body);
  if (text === null) return { error: TEXT_RULE };
  const fields = body as { host?: unknown; model?: unknown; authMethod?: unknown };

  const host = parseHost(fields.host);
  if (typeof host === "string") return { error: host };

  const model = fields.model ?? null;
  if (model !== null && (typeof model !== "string" || !isKnownModel(CLAUDE_CODE.id, model))) {
    const ids = CLAUDE_CODE.models.map((entry) => entry.id).join(" or ");
    return { error: `Pick a model ${CLAUDE_CODE.label} offers: ${ids}.` };
  }

  const authMethod = fields.authMethod ?? "api_key";
  if (authMethod !== "api_key" && authMethod !== "subscription") {
    return { error: 'The auth method is "api_key" or "subscription".' };
  }
  if (authMethod === "subscription" && host.kind === "sandbox") {
    return { error: "A chat on a sandbox uses the API key auth method." };
  }
  return { text, host, model, authMethod };
}

/** The host a create body names: a sandbox when it names none. A string says what is wrong. */
function parseHost(value: unknown): HostRef | string {
  if (value === undefined || value === null) return { kind: "sandbox" };
  const kind = typeof value === "object" ? (value as { kind?: unknown }).kind : undefined;
  if (kind === "sandbox") return { kind: "sandbox" };
  if (kind !== "machine") return "The host is a sandbox or a machine.";
  const machineId = (value as { machineId?: unknown }).machineId;
  if (typeof machineId !== "string" || !ID.test(machineId)) return "That is not a machine ID.";
  return { kind: "machine", machineId };
}

/**
 * A session record's host, as a chat turn's input names it. The database gives every machine
 * session a machineId; one without is a broken record and throws.
 */
export function sessionHost(session: {
  host: "sandbox" | "machine";
  machineId: string | null;
}): HostRef {
  if (session.host === "sandbox") return { kind: "sandbox" };
  if (!session.machineId) throw new Error("A machine session has no machineId.");
  return { kind: "machine", machineId: session.machineId };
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
