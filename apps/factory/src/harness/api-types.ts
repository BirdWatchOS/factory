// The JSON shapes of the chat API (src/routes/api/chat/$.ts), shared by the server route and the /chat page.
import type { HarnessEvent } from "@birdwatch/factory-harness-provider";

/** POST /api/chat/sessions { text }: creates a session and starts its first turn. */
export interface CreateSessionResponse {
  sessionId: string;
  turnId: string;
}

/** POST /api/chat/sessions/<sessionId>/messages { text }: starts a turn. */
export interface SendMessageResponse {
  turnId: string;
}

/** GET /api/chat/sessions/<sessionId>/events?after=<seq>: events after that seq, oldest first, at most 500. */
export interface EventsResponse {
  events: HarnessEvent[];
  /** The turnId of the turn that is running, or null. */
  running: string | null;
}

export type ApiErrorCode =
  | "unauthorized"
  | "not_found"
  | "busy"
  | "invalid"
  | "not_running"
  | "internal";

/** Every error response. */
export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
  /**
   * Set when POST /api/chat/sessions created the chat but could not start its first turn. Open
   * that chat instead of creating another one.
   */
  sessionId?: string;
}
