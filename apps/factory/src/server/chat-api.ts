import { api } from "@birdwatch/factory-backend/api";
import { identityFromHeaders } from "@birdwatch/factory-backend/auth";
import {
  type Identity,
  type ResultOf,
  runMutation,
  runQuery,
} from "@birdwatch/factory-backend/functions";
import { isBoardError } from "@birdwatch/factory-backend/lib/errors";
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
  TEXT_RULE,
  isCrossSite,
  matchRoute,
  messageText,
  parseAfter,
  parseCreateBody,
  sessionHost,
  sessionTitle,
} from "~/harness/chat-request";
import { taskRunOpenRefusal } from "~/harness/key-separation";
import { missingMachineConfig } from "~/harness/machines/config";
import { readLogins } from "~/harness/machines/machine-redis";
import {
  appendEvents,
  finishTurn,
  lockTurn,
  readEvents,
  releaseTurn,
  requestStop,
  runningTurn,
  turnFacts,
} from "~/harness/redis";
import {
  BUILD_HEADER,
  BUILD_ID,
  STALE_CLIENT,
  STALE_CLIENT_MESSAGE,
  isStaleBuild,
} from "~/lib/build";
import { chatTurn } from "~/workflows/chat-turn";
import { MACHINE_DELETED_MESSAGE } from "~/workflows/machine-check";

import { keyUseOn } from "./key-use";

// The chat API behind /chat (D119–D122, D131). The database keeps each session's record, with its
// host (a sandbox or the person's own machine), model and auth method, and checks who owns it
// (packages/backend/src/harnessSessions.ts), called as the signed-in person; Redis keeps its
// events and its turn lock; each chat turn runs as a chatTurn workflow run on the session's host
// (src/workflows/chat-turn.ts). Request and response shapes: src/harness/api-types.ts.
// A request from a tab of another build (its X-Factory-Build header, lib/build.ts) answers
// 409 stale_client, with this server's build, before anything runs; one with no header is
// allowed.

type Session = NonNullable<ResultOf<typeof api.harnessSessions.get>>;
type Machine = NonNullable<ResultOf<typeof api.machines.forHost>>;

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

/** Why a chat turn did not start: the error response's status, code and message. */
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

const MACHINE_DELETED: Refusal = {
  status: 409,
  code: "machine_deleted",
  message: MACHINE_DELETED_MESSAGE,
};

const SIGNED_OUT: Refusal = {
  status: 409,
  code: "signed_out",
  message: "Sign in on your machine in Settings → Machines first.",
};

/** Logs an error's message only: no stack, no request data. */
function logError(where: string, error: unknown): void {
  console.error(`chat api, ${where}: ${error instanceof Error ? error.message : String(error)}`);
}

/** The JSON body, or undefined when it is too large or not JSON. Never logged. */
async function readBody(request: Request): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > BODY_MAX) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function notFound(): Response {
  return problem(404, "not_found", "No such chat session.");
}

function invalidText(): Response {
  return problem(400, "invalid", TEXT_RULE);
}

/**
 * The machine's verified subscription login status for the session's harness, or null when it is
 * unknown: none written yet, a signature that fails, or Redis or the machine's keys could not be
 * read. The supervisor checks the login again before it starts the runner.
 */
async function loginStatus(
  session: Session,
  machine: Machine,
): Promise<{ loggedIn: boolean } | null> {
  try {
    return (await readLogins(machine))[session.harness];
  } catch (error) {
    logError("login status", error);
    return null;
  }
}

/**
 * Why a chat turn cannot start on the session's machine, or the machine when it may: the machine
 * was deleted, or a subscription session's subscription login is known to be signed out.
 */
async function machineRefusal(session: Session, machineId: string): Promise<Refusal | Machine> {
  const machine = await runQuery(api.machines.forHost, { machineId });
  if (!machine || machine.deletedAt !== null) return MACHINE_DELETED;
  if (session.authMethod !== "subscription") return machine;
  const status = await loginStatus(session, machine);
  return status !== null && !status.loggedIn ? SIGNED_OUT : machine;
}

/**
 * Why an API key chat turn cannot start on this machine: a task run is open or still running
 * there (design 2.9, server/key-use.ts), or that could not be checked. Asked after the chat
 * turn's lock is taken and the session's lastTurnAt is set, so a task run starting at the same
 * moment lists this chat (taskRuns.keyUse) and sees its lock.
 */
async function taskRunBeside(
  identity: Identity,
  sessionId: string,
  machine: Machine,
): Promise<Refusal | null> {
  try {
    await runMutation(api.harnessSessions.touch, { sessionId }, { identity });
    const use = await keyUseOn(machine);
    if (!use.taskRun) return null;
    return {
      status: 409,
      code: "task_run_open",
      message: taskRunOpenRefusal(machine.name, use.openRun),
    };
  } catch (error) {
    logError("task runs on the machine", error);
    return NOT_SENT;
  }
}

/**
 * Starts a chat turn: on a machine, first checks that the chat turn can run there; then takes the
 * session's turn lock, records the person's message and starts the chatTurn workflow on the
 * session's host, with its model and auth method. Returns the turnId, or why the chat turn did not
 * start. When the workflow cannot be started, the chat turn is ended as failed, which frees the
 * lock.
 */
async function startTurn(
  identity: Identity,
  session: Session,
  text: string,
): Promise<string | Refusal> {
  const { sessionId } = session;
  const host = sessionHost(session);
  let machine: Machine | null = null;
  if (host.kind === "machine") {
    const checked = await machineRefusal(session, host.machineId);
    if ("status" in checked) return checked;
    machine = checked;
  }
  const turnId = crypto.randomUUID();
  if (!(await lockTurn(sessionId, turnId))) {
    return {
      status: 409,
      code: "busy",
      message: "Still working on the last message. Wait or stop it.",
    };
  }
  // The company's API key never runs beside a task run on one machine (design 2.9).
  if (machine && session.authMethod === "api_key") {
    const beside = await taskRunBeside(identity, sessionId, machine);
    if (beside) {
      await releaseTurn(sessionId, turnId).catch((error: unknown) => logError("release", error));
      return beside;
    }
  }
  try {
    await appendEvents(sessionId, [{ type: "turn.requested", turnId, text, by: session.owner }]);
    await start(chatTurn, [
      {
        sessionId,
        turnId,
        text,
        conversationId: session.conversationId,
        continues: 0,
        host,
        model: session.model,
        authMethod: session.authMethod,
      },
    ]);
  } catch (error) {
    logError("start chat turn", error);
    await finishTurn(sessionId, turnId, "failed", {
      code: "startup",
      message: "The chat turn could not be started.",
    }).catch((finishError: unknown) => logError("end chat turn", finishError));
    return NOT_SENT;
  }
  // The chat turn runs either way; a missed lastTurnAt only moves the chat in the list.
  await runMutation(api.harnessSessions.touch, { sessionId }, { identity }).catch(
    (error: unknown) => logError("touch", error),
  );
  return turnId;
}

async function dispatch(
  route: Exclude<ChatRoute, TaskRunRoute>,
  request: Request,
  url: URL,
  identity: Identity,
): Promise<Response> {
  if (route.kind === "create") {
    const parsed = parseCreateBody(await readBody(request));
    if ("error" in parsed) return problem(400, "invalid", parsed.error);
    const { text, host, model, authMethod } = parsed;
    if (host.kind === "machine" && missingMachineConfig().length > 0) {
      return problem(400, "invalid", "Machines are not set up on this server.");
    }
    let sessionId: string;
    try {
      // The backend checks that the machine is live and the person's own.
      sessionId = await runMutation(
        api.harnessSessions.create,
        {
          title: sessionTitle(text),
          host: host.kind,
          machineId: host.kind === "machine" ? host.machineId : null,
          model,
          authMethod,
        },
        { identity },
      );
    } catch (error) {
      if (host.kind === "machine" && boardErrorCode(error) === "not_found") {
        return problem(404, "not_found", "No such machine.");
      }
      throw error;
    }
    // The chat exists from here on, so every failure names it: the page opens it instead of
    // creating another one when the person tries again.
    let started: string | Refusal;
    try {
      const session = await runQuery(api.harnessSessions.get, { sessionId }, { identity });
      if (!session) throw new Error("The new session could not be read back.");
      started = await startTurn(identity, session, text);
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
    const text = messageText(await readBody(request));
    if (text === null) return invalidText();
    const session = await runQuery(
      api.harnessSessions.get,
      { sessionId: route.sessionId },
      { identity },
    );
    if (!session) return notFound();
    const started = await startTurn(identity, session, text);
    if (typeof started !== "string") return problem(started.status, started.code, started.message);
    const body: SendMessageResponse = { turnId: started };
    return json(body);
  }

  const session = await runQuery(
    api.harnessSessions.get,
    { sessionId: route.sessionId },
    { identity },
  );
  if (!session) return notFound();
  if (route.kind === "stop") {
    const running = await runningTurn(session.sessionId);
    if (!running) return problem(409, "not_running", "Nothing is running in this chat.");
    const { beat } = await turnFacts(session.sessionId, running);
    if (!beat?.startsWith(`${running}:`)) {
      // No runner of this chat turn beats, so none may be left to read a stop request, and
      // the workflow run may be gone too. End the chat turn here. The stop request below still
      // reaches a runner that is only now starting, at its first beat.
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

/** The board's error code a backend function failed with (packages/backend/src/lib/errors.ts). */
function boardErrorCode(error: unknown): string | undefined {
  return isBoardError(error) ? error.data.code : undefined;
}

type TaskRunRoute = Extract<
  ChatRoute,
  {
    kind: "taskRun" | "taskRunOptions" | "taskRunAvailability" | "taskRunStop" | "taskRunEvents";
  }
>;

function isTaskRunRoute(route: ChatRoute): route is TaskRunRoute {
  return route.kind.startsWith("taskRun");
}

/**
 * The task run routes (server/task-runs-api.ts), after the same checks. A refusal from the
 * backend keeps its own status and code (runs_disabled, no_machine, task_finished, run_active...),
 * so the browser can show its toast.
 */
async function answerTaskRun(
  route: TaskRunRoute,
  request: Request,
  url: URL,
  identity: Identity,
): Promise<Response> {
  try {
    // Loaded on first use: the board's task run code stays out of the /chat routes' start-up.
    const { dispatchTaskRun } = await import("./task-runs-api");
    const answer = await dispatchTaskRun(route, url, () => readBody(request), identity);
    return json(answer.body, answer.status);
  } catch (error) {
    if (isBoardError(error)) {
      const { status, code, message } = error.data;
      if (status >= 500) logError(route.kind, error);
      return problem(status, code as ApiErrorCode, message);
    }
    logError(route.kind, error);
    return problem(500, "internal", "Something went wrong. Try again.");
  }
}

/** Serves one request to /api/chat/* (app/api/chat/[[...path]]/route.ts). */
export async function handleChatApi(request: Request): Promise<Response> {
  if (isStaleBuild(request.headers.get(BUILD_HEADER))) {
    const body: ApiErrorBody = {
      error: { code: STALE_CLIENT, message: STALE_CLIENT_MESSAGE },
      build: BUILD_ID,
    };
    return json(body, 409);
  }
  const url = new URL(request.url);
  const route = matchRoute(request.method, url.pathname);
  if (!route) return problem(404, "not_found", "No such endpoint.");
  if (request.method === "POST" && isCrossSite(request.headers)) {
    return problem(401, "unauthorized", "Requests from other sites are not allowed.");
  }
  const identity = await identityFromHeaders(request.headers);
  if (!identity) return problem(401, "unauthorized", "Sign in first.");
  if (isTaskRunRoute(route)) return await answerTaskRun(route, request, url, identity);
  try {
    return await dispatch(route, request, url, identity);
  } catch (error) {
    const code = boardErrorCode(error);
    if (code === "unauthorized") return problem(401, "unauthorized", "Sign in again.");
    if (code === "not_found") return notFound();
    logError(route.kind, error);
    return problem(500, "internal", "Something went wrong. Try again.");
  }
}
