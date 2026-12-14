// The browser's side of the chat API (src/routes/api/chat/$.ts). The JSON shapes are shared
// with the server in ~/harness/api-types.
import type {
  ApiErrorBody,
  ApiErrorCode,
  CreateSessionResponse,
  EventsResponse,
  SendMessageResponse,
} from "~/harness/api-types";

/** The longest message the server takes. */
export const MAX_MESSAGE_LENGTH = 20_000;

/** A failed call: the server's error code and message, or "network" when it was not reached. */
export class ChatApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "network";
  /** The session the call made before it failed: a new chat whose first turn did not start. */
  readonly sessionId: string | null;
  constructor(
    status: number,
    code: ApiErrorCode | "network",
    message: string,
    sessionId: string | null = null,
  ) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
    this.code = code;
    this.sessionId = sessionId;
  }
}

function isErrorBody(body: unknown): body is ApiErrorBody {
  if (body === null || typeof body !== "object" || !("error" in body)) return false;
  const error = (body as { error: unknown }).error;
  return (
    error !== null &&
    typeof error === "object" &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}

function codeForStatus(status: number): ApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 409) return "busy";
  if (status === 400) return "invalid";
  return "internal";
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/chat${path}`, {
      ...init,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ChatApiError(0, "network", "Can't reach Factory. Check your connection.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = isErrorBody(body) ? body.error.code : codeForStatus(response.status);
    const message = isErrorBody(body)
      ? body.error.message
      : `The server answered ${response.status}.`;
    const sessionId =
      isErrorBody(body) && typeof body.sessionId === "string" ? body.sessionId : null;
    throw new ChatApiError(response.status, code, message, sessionId);
  }
  return body as T;
}

const sessionPath = (sessionId: string) => `/sessions/${encodeURIComponent(sessionId)}`;

export const chatApi = {
  /** Creates a session and starts its first turn. */
  createSession: (text: string) =>
    call<CreateSessionResponse>("/sessions", { method: "POST", body: JSON.stringify({ text }) }),
  /** Starts a turn. Fails with "busy" while one runs. */
  sendMessage: (sessionId: string, text: string) =>
    call<SendMessageResponse>(`${sessionPath(sessionId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  /** Asks the running turn to stop. Fails with "not_running" when none runs. */
  stop: (sessionId: string) =>
    call<{ ok: true }>(`${sessionPath(sessionId)}/stop`, { method: "POST" }),
  /** Events after `after`, oldest first, at most EVENTS_PAGE. */
  events: (sessionId: string, after: number, signal?: AbortSignal) =>
    call<EventsResponse>(
      `${sessionPath(sessionId)}/events?after=${after}`,
      signal ? { signal } : {},
    ),
};

/** The most events one events call returns. */
export const EVENTS_PAGE = 500;

/** What the composer says when a send fails. */
export function sendErrorText(error: unknown): string {
  if (!(error instanceof ChatApiError)) return "Couldn't send the message. Try again.";
  switch (error.code) {
    case "busy":
      return "Claude is still working on the last message. Wait for it to finish, or stop it.";
    case "unauthorized":
      return "You are signed out. Reload the page and sign in again.";
    case "not_found":
      return "This chat no longer exists.";
    case "network":
    case "invalid":
      return error.message;
    default:
      return `Couldn't start Claude: ${error.message}`;
  }
}
