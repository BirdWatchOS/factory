// Starting a task run's chat turn (D150): the run's first turn (the start route), a turn a reply
// started (the reply hook) and the next turn the end step was told to start. Each takes the
// session's turn lock, records the turn's message and starts the chatTurn workflow on the run's
// machine, as /chat's startTurn does (server/chat-api.ts). No turn starts while one of the
// owner's API key chats runs on the machine (design 2.9, server/key-use.ts): the check comes after
// the run's row exists, so an API key chat starting at the same moment sees the run. When a turn
// cannot start, the run ends failed with the reason, so nothing is left waiting.
import { api } from "@birdwatch/factory-backend/api";
import { runMutation, runQuery } from "@birdwatch/factory-backend/functions";
import * as harnessSessions from "@birdwatch/factory-backend/harnessSessions";
import * as taskRuns from "@birdwatch/factory-backend/taskRuns";
import { start } from "workflow/api";

import { apiKeyChatRefusal } from "~/harness/key-separation";
import { appendEvents, finishTurn, lockTurn, releaseTurn } from "~/harness/redis";
import { chatTurn } from "~/workflows/chat-turn";

import { keyUseOn } from "./key-use";

/** A chat turn of a task run, as the backend answers it (taskRuns.start, afterReply, turnEnded). */
export type RunTurn = taskRuns.RunTurn;

/**
 * Why a chat turn of a task run did not start: an API key chat runs on the machine, another chat
 * turn of the session still runs, or something failed. The start route answers each as the
 * matching refusal.
 */
export type NotStarted = { error: string; code: "api_key_chat" | "busy" | "internal" };

const NOT_STARTED = "The chat turn could not be started.";
const BUSY = "Another chat turn of this run is still running.";

function logError(where: string, error: unknown): void {
  console.error(`task runs, ${where}: ${error instanceof Error ? error.message : String(error)}`);
}

/** Ends the run failed with this reason; errors are logged (the backstop ends it otherwise). */
async function failRun(run: string, error: string): Promise<void> {
  await runMutation(taskRuns.finish, { run, outcome: "failed", error }).catch((e: unknown) =>
    logError("end the run", e),
  );
}

/**
 * Why no turn of a task run may start on this machine now: one of the owner's API key chats runs
 * there, or the machine could not be checked. Null when it may.
 */
async function apiKeyChatBeside(machineId: string): Promise<NotStarted | null> {
  try {
    const machine = await runQuery(api.machines.forHost, { machineId });
    if (!machine) return { error: NOT_STARTED, code: "internal" };
    if (!(await keyUseOn(machine)).apiKeyChat) return null;
    return { error: apiKeyChatRefusal(machine.name), code: "api_key_chat" };
  } catch (error) {
    logError("check the machine's API key chats", error);
    return { error: NOT_STARTED, code: "internal" };
  }
}

/**
 * Starts the chat turn. Returns its turnId, or the reason it did not start (and the run ended
 * failed with it, which moves the task back if the run had moved it).
 */
export async function startTaskTurn(turn: RunTurn): Promise<{ turnId: string } | NotStarted> {
  // The backend made the chat turn's ID with the run's turn (task_runs.turn_id).
  const { sessionId, turnId } = turn;
  try {
    if (!(await lockTurn(sessionId, turnId))) {
      await failRun(turn.run, BUSY);
      return { error: BUSY, code: "busy" };
    }
  } catch (error) {
    logError("lock the turn", error);
    await failRun(turn.run, NOT_STARTED);
    return { error: NOT_STARTED, code: "internal" };
  }
  const beside = await apiKeyChatBeside(turn.machineId);
  if (beside !== null) {
    await releaseTurn(sessionId, turnId).catch((error: unknown) => logError("release", error));
    await failRun(turn.run, beside.error);
    return beside;
  }
  try {
    await appendEvents(sessionId, [
      { type: "turn.requested", turnId, text: turn.text, by: turn.owner },
    ]);
    await start(chatTurn, [
      {
        sessionId,
        turnId,
        text: turn.text,
        conversationId: turn.conversationId,
        continues: 0,
        host: { kind: "machine", machineId: turn.machineId },
        model: turn.model,
        authMethod: turn.authMethod,
        taskRun: { run: turn.run },
      },
    ]);
  } catch (error) {
    logError("start the chat turn", error);
    await finishTurn(sessionId, turnId, "failed", { code: "startup", message: NOT_STARTED }).catch(
      (finishError: unknown) => logError("end the chat turn", finishError),
    );
    await failRun(turn.run, NOT_STARTED);
    return { error: NOT_STARTED, code: "internal" };
  }
  await runMutation(harnessSessions.touchFromWorkflow, { sessionId }).catch((error: unknown) =>
    logError("touch", error),
  );
  return { turnId };
}
