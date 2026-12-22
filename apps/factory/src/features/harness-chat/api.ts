// Browser calls to /api/chat and to /api/machines for the new chat's host menu. The JSON shapes
// are shared with the server in ~/harness/api-types and ~/harness/machine-api-types. Each call
// carries the tab's build (lib/build.ts); a stale_client answer marks the tab out of date, so it
// reloads when that loses nothing (lib/new-version.ts). From then on its writes (creating a chat,
// sending, stopping) are refused here at once without a request, as the server would refuse them,
// so a send's text goes back to its box. Reads still go out.
import type { AuthMethod } from "@birdwatch/factory-harness-provider";

import type {
  ApiErrorBody,
  ApiErrorCode,
  CreateSessionRequest,
  CreateSessionResponse,
  EventsResponse,
  SendMessageResponse,
} from "~/harness/api-types";
import type { HostRef } from "~/harness/hosts";
import type { MachinesResponse } from "~/harness/machine-api-types";
import { BUILD_HEADER, BUILD_ID, STALE_CLIENT, STALE_CLIENT_MESSAGE } from "~/lib/build";
import { newVersion } from "~/lib/new-version";

/** The longest message the server takes. */
export const MAX_MESSAGE_LENGTH = 20_000;

/** A failed call: the server's error code and message, or "network" when it was not reached. */
export class ChatApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "network";
  /** The session made before the call failed: a new chat whose first chat turn did not start. */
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

/**
 * A JSON call to the web app's own API (/api/chat, /api/machines): the build header, the
 * stale-tab check and ChatApiError on failure. Send to agent's calls use it too.
 */
export async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (init.method !== undefined && init.method !== "GET" && newVersion.isReady()) {
    throw new ChatApiError(409, STALE_CLIENT, STALE_CLIENT_MESSAGE);
  }
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        [BUILD_HEADER]: BUILD_ID,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ChatApiError(0, "network", "Can't reach the server. Check your connection.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = isErrorBody(body) ? body.error.code : codeForStatus(response.status);
    if (code === STALE_CLIENT) {
      newVersion.note(isErrorBody(body) && typeof body.build === "string" ? body.build : null);
    }
    const message = isErrorBody(body)
      ? body.error.message
      : `The server answered ${response.status}.`;
    const sessionId =
      isErrorBody(body) && typeof body.sessionId === "string" ? body.sessionId : null;
    throw new ChatApiError(response.status, code, message, sessionId);
  }
  return body as T;
}

/** A call to the chat API: `path` is after /api/chat. */
function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  return request<T>(`/api/chat${path}`, init);
}

/** What a new chat runs with. They stay the same for the session's whole life (D131). */
export interface NewChatSettings {
  host: HostRef;
  /** One of the harness's model ids, such as "opus". */
  model: string;
  /** Always "api_key" on a sandbox. */
  authMethod: AuthMethod;
}

const sessionPath = (sessionId: string) => `/sessions/${encodeURIComponent(sessionId)}`;

export const chatApi = {
  /** Creates a session on the picked host, with the picked model and auth method, and starts its first chat turn. */
  createSession: (text: string, settings: NewChatSettings) => {
    const body: CreateSessionRequest = { text, ...settings };
    return call<CreateSessionResponse>("/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  /** Starts a chat turn. Fails with "busy" while one runs. */
  sendMessage: (sessionId: string, text: string) =>
    call<SendMessageResponse>(`${sessionPath(sessionId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  /** Asks the running chat turn to stop. Fails with "not_running" when none runs. */
  stop: (sessionId: string) =>
    call<{ ok: true }>(`${sessionPath(sessionId)}/stop`, { method: "POST" }),
  /** Events after `after`, oldest first, at most EVENTS_PAGE. */
  events: (sessionId: string, after: number, signal?: AbortSignal) =>
    call<EventsResponse>(
      `${sessionPath(sessionId)}/events?after=${after}`,
      signal ? { signal } : {},
    ),
  /**
   * The machines the caller may see and what the server allows (GET /api/machines). A role
   * owner sees every live machine, so pick the caller's own by owner.
   */
  machines: (signal?: AbortSignal) =>
    request<MachinesResponse>("/api/machines", signal ? { signal } : {}),
};

/** The most events one events call returns. */
export const EVENTS_PAGE = 500;

/** What the new chat's composer says when creating the chat fails. */
export function createErrorText(error: unknown): string {
  // Before the session exists, not_found can only mean the picked machine: it was deleted, or
  // it is not the caller's.
  if (error instanceof ChatApiError && error.code === "not_found") {
    return "That machine no longer exists. Pick Sandbox or another machine.";
  }
  return sendErrorText(error);
}

/** What the composer says when a send fails. */
export function sendErrorText(error: unknown): string {
  if (!(error instanceof ChatApiError)) return "Couldn't send the message. Try again.";
  switch (error.code) {
    case "busy":
      return "Still working on the last message. Wait for it to finish, or stop it.";
    case "unauthorized":
      return "You are signed out. Reload the page and sign in again.";
    case "not_found":
      return "This chat no longer exists.";
    case "machine_deleted":
      return "This chat's machine was deleted.";
    case "network":
    case "invalid":
    case "signed_out":
    case "stale_client":
    case "task_run_open":
      return error.message;
    default:
      return `Couldn't start the chat turn: ${error.message}`;
  }
}
