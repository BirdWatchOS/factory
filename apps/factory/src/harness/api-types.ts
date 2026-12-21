// JSON shapes for /api/chat, shared by the handler in src/server/chat-api.ts and the chat UI.
import type { AuthMethod, HarnessEvent } from "@birdwatch/factory-harness-provider";

import type { HostRef } from "./hosts";

/**
 * POST /api/chat/sessions: creates a session and starts its first chat turn. The host, model and
 * auth method stay the same for the session's whole life (D131).
 */
export interface CreateSessionRequest {
  /** The first message. */
  text: string;
  /** Where the session's runner runs: its own sandbox (the default) or the person's own machine. */
  host?: HostRef;
  /** One of Claude Code's model ids, such as "opus"; null or absent: the harness's default. */
  model?: string | null;
  /**
   * How the harness signs in to its model provider: "api_key" (the default) or "subscription".
   * A subscription needs a machine host.
   */
  authMethod?: AuthMethod;
}

/** The answer to POST /api/chat/sessions. */
export interface CreateSessionResponse {
  sessionId: string;
  turnId: string;
}

/** POST /api/chat/sessions/<sessionId>/messages { text }: starts a chat turn. */
export interface SendMessageResponse {
  turnId: string;
}

/** GET /api/chat/sessions/<sessionId>/events?after=<seq>: events after that seq, oldest first, at most 500. */
export interface EventsResponse {
  events: HarnessEvent[];
  /** The turnId of the chat turn that is running, or null. */
  running: string | null;
}

export type ApiErrorCode =
  | "unauthorized"
  | "not_found"
  | "busy"
  | "invalid"
  | "not_running"
  /** The session's machine was deleted, so the session can no longer run. */
  | "machine_deleted"
  /** A subscription session cannot run: the machine's subscription login is signed out. */
  | "signed_out"
  /** The request came from a browser tab of an older build: the tab reloads (lib/build.ts). */
  | "stale_client"
  | "internal";

/** Every error response. */
export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
  /**
   * Set when POST /api/chat/sessions created the chat but could not start its first chat turn.
   * Open that chat instead of creating another one.
   */
  sessionId?: string;
  /** Set with stale_client: the build the server runs (lib/build.ts). */
  build?: string;
}
