import { createFileRoute } from "@tanstack/react-router";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { start } from "workflow/api";

import type {
  ApiErrorBody,
  ApiErrorCode,
  CreateSessionResponse,
  EventsResponse,
  SendMessageResponse,
} from "~/harness/api-types";
import {
  type ChatRoute,
  TEXT_MAX,
  isCrossSite,
  matchRoute,
  messageText,
  parseAfter,
  sessionTitle,
} from "~/harness/chat-request";
import {
  appendEvents,
  finishTurn,
  lockTurn,
  readEvents,
  requestStop,
  runningTurn,
  turnFacts,
} from "~/harness/redis";
import { api } from "~/lib/api";
import { getToken } from "~/lib/auth-server";
import { chatTurn } from "~/workflows/chat-turn";

// The chat API behind /chat (D119–D122). Convex keeps each session's record and checks who owns
// it; Redis keeps its events and its turn lock; each turn runs as a chatTurn workflow
// (src/workflows/chat-turn.ts). Request and response shapes: src/harness/api-types.ts.

type Session = NonNullable<FunctionReturnType<typeof api.harnessSessions.get>>;

/** The largest request body read, in characters: a message of TEXT_MAX with room for escapes. */
const BODY_MAX = TEXT_MAX * 8;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** An error response. sessionId names a chat that was created although the request failed. */
function problem(
  status: number,
  code: ApiErrorCode,
  message: string,
  sessionId?: string,
): Response {
  const body: ApiErrorBody = sessionId
    ? { error: { code, message }, sessionId }
    : { error: { code, message } };
  return json(body, status);
}

/** Why a turn did not start: the error response's status, code and message. */
interface Refusal {
  status: number;
  code: ApiErrorCode;
  message: string;
}

const NOT_SENT: Refusal = {
  status: 500,
  code: "internal",
  message: "The message could not be sent. Try again.",
};

/** Logs an error's message only: no stack, no request data. */
function logError(where: string, error: unknown): void {
  console.error(`chat api, ${where}: ${error instanceof Error ? error.message : String(error)}`);
}

/** A Convex client that calls functions as the signed-in person. */
function convexAs(token: string): ConvexHttpClient {
  const url = process.env.VITE_CONVEX_URL;
  if (!url) throw new Error("VITE_CONVEX_URL is not set.");
  const client = new ConvexHttpClient(url);
  client.setAuth(token);
  return client;
}

/** The message text of a JSON { text } body, or null when the body or the text is not valid. */
async function readText(request: Request): Promise<string | null> {
  const raw = await request.text();
  if (raw.length > BODY_MAX) return null;
  try {
    return messageText(JSON.parse(raw));
  } catch {
    return null;
  }
}

function notFound(): Response {
  return problem(404, "not_found", "No such chat session.");
}

function invalidText(): Response {
  return problem(400, "invalid", `A message is 1 to ${TEXT_MAX} characters of text.`);
}

/**
 * Starts a turn: takes the session's turn lock, records the person's message and starts the
 * chatTurn workflow. Returns the turnId, or why the turn did not start. When the workflow cannot
 * be started, the turn is ended as failed, which frees the lock.
 */
async function startTurn(
  convex: ConvexHttpClient,
  session: Session,
  text: string,
): Promise<string | Refusal> {
  const { sessionId } = session;
  const turnId = crypto.randomUUID();
  if (!(await lockTurn(sessionId, turnId))) {
    return {
      status: 409,
      code: "busy",
      message: "Claude is still working on the last message. Wait or stop it.",
    };
  }
  try {
    await appendEvents(sessionId, [{ type: "turn.requested", turnId, text, by: session.owner }]);
    await start(chatTurn, [{ sessionId, turnId, text, conversationId: session.conversationId }]);
  } catch (error) {
    logError("start turn", error);
    await finishTurn(sessionId, turnId, "failed", {
      code: "startup",
      message: "The turn could not be started.",
    }).catch((finishError: unknown) => logError("end turn", finishError));
    return NOT_SENT;
  }
  // The turn runs either way; a missed lastTurnAt only moves the chat in the list.
  await convex
    .mutation(api.harnessSessions.touch, { sessionId })
    .catch((error: unknown) => logError("touch", error));
  return turnId;
}

async function dispatch(
  route: ChatRoute,
  request: Request,
  url: URL,
  convex: ConvexHttpClient,
): Promise<Response> {
  if (route.kind === "create") {
    const text = await readText(request);
    if (text === null) return invalidText();
    const sessionId = await convex.mutation(api.harnessSessions.create, {
      title: sessionTitle(text),
    });
    // The chat exists from here on, so every failure names it: the page opens it instead of
    // creating another one when the person tries again.
    let started: string | Refusal;
    try {
      const session = await convex.query(api.harnessSessions.get, { sessionId });
      if (!session) throw new Error("The new session could not be read back.");
      started = await startTurn(convex, session, text);
    } catch (error) {
      logError("create", error);
      started = NOT_SENT;
    }
    if (typeof started !== "string") {
      return problem(started.status, started.code, started.message, sessionId);
    }
    const body: CreateSessionResponse = { sessionId, turnId: started };
    return json(body);
  }

  if (route.kind === "send") {
    const text = await readText(request);
    if (text === null) return invalidText();
    const session = await convex.query(api.harnessSessions.get, { sessionId: route.sessionId });
    if (!session) return notFound();
    const started = await startTurn(convex, session, text);
    if (typeof started !== "string") return problem(started.status, started.code, started.message);
    const body: SendMessageResponse = { turnId: started };
    return json(body);
  }

  const session = await convex.query(api.harnessSessions.get, { sessionId: route.sessionId });
  if (!session) return notFound();
  if (route.kind === "stop") {
    const running = await runningTurn(session.sessionId);
    if (!running) return problem(409, "not_running", "Nothing is running in this chat.");
    const { beat } = await turnFacts(session.sessionId, running);
    if (!beat?.startsWith(`${running}:`)) {
      // No runner of this turn beats, so none may be left to read a stop request, and the
      // workflow run may be gone too. End the turn here. The stop request below still reaches a
      // runner that is only now starting, at its first beat.
      await finishTurn(session.sessionId, running, "interrupted");
    }
    await requestStop(session.sessionId, running);
    return json({ ok: true });
  }
  const after = parseAfter(url.searchParams.get("after"));
  if (after === null) return problem(400, "invalid", "after is a whole number of 0 or more.");
  const body: EventsResponse = await readEvents(session.sessionId, after);
  return json(body);
}

/** The board's error code a Convex function failed with (packages/backend/convex/lib/errors.ts). */
function convexErrorCode(error: unknown): unknown {
  if (typeof error !== "object" || error === null || !("data" in error)) return undefined;
  const data: unknown = error.data;
  return typeof data === "object" && data !== null && "code" in data ? data.code : undefined;
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const route = matchRoute(request.method, url.pathname);
  if (!route) return problem(404, "not_found", "No such endpoint.");
  if (request.method === "POST" && isCrossSite(request.headers)) {
    return problem(401, "unauthorized", "Requests from other sites are not allowed.");
  }
  const token = await getToken();
  if (!token) return problem(401, "unauthorized", "Sign in first.");
  try {
    return await dispatch(route, request, url, convexAs(token));
  } catch (error) {
    const code = convexErrorCode(error);
    if (code === "unauthorized") return problem(401, "unauthorized", "Sign in again.");
    if (code === "not_found") return notFound();
    logError(route.kind, error);
    return problem(500, "internal", "Something went wrong. Try again.");
  }
}

export const Route = createFileRoute("/api/chat/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
