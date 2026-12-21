// The web app's server side of task runs (D150) that the backend cannot do itself, because it needs
// the chat's Redis or the workflow: stopping a run's chat turn, acting on a reply in a task that
// has a run, and the minute job's backstop. The backend calls the first two as hooks after a
// write commits (lib/taskRuns.ts setTaskRunHooks); registerTaskRunHooks runs once per process,
// from every route that can write to the board (rpc, the HTTP API, the MCP server, the chat API and
// the minute job).
import { runMutation, runQuery } from "@birdwatch/factory-backend/functions";
import { setTaskRunHooks } from "@birdwatch/factory-backend/lib/taskRuns";
import * as taskRuns from "@birdwatch/factory-backend/taskRuns";

import {
  finishTurn,
  idleFacts,
  requestStop,
  runningTurn,
  turnEnding,
  turnFacts,
} from "~/harness/redis";
import { QUIET_MS, turnEndOf } from "~/workflows/turn-check";

import { startTaskTurn } from "./task-run-turns";
import { forHost, machineReadiness, machineRefusal, STILL_STOPPING } from "./task-run-checks";

function logError(where: string, error: unknown): void {
  console.error(`task runs, ${where}: ${error instanceof Error ? error.message : String(error)}`);
}

/**
 * Stops the session's running chat turn, as the /chat stop route does: asks its runner to stop,
 * and ends the chat turn at once when no runner of it beats. Never throws.
 */
export async function stopSessionTurn(sessionId: string): Promise<void> {
  try {
    const running = await runningTurn(sessionId);
    if (!running) return;
    const { beat } = await turnFacts(sessionId, running);
    if (!beat?.startsWith(`${running}:`)) await finishTurn(sessionId, running, "interrupted");
    await requestStop(sessionId, running);
  } catch (error) {
    logError("stop the chat turn", error);
  }
}

/**
 * A reply in a task with a run: the backend decides (taskRuns.afterReply); a turn starts here.
 * A reply that would start a new run on the machine (after a completed run) is checked first as
 * Send is: the machine's subscription login and supervisor version, and the session's turn lock,
 * so nothing fails only after the run started. A refusal starts nothing.
 */
export async function afterTaskReply(reply: { board: string; task: number; n: number }) {
  const restart = await runQuery(taskRuns.replyRestart, reply);
  if (restart) {
    const refused = await restartRefusal(restart);
    if (refused) return { action: "refused" as const, message: refused };
  }
  const action = await runMutation(taskRuns.afterReply, reply);
  if (action.action === "turn") await startTaskTurn(action.turn);
  return action;
}

/** Why a reply may not start a new run on this machine and session, or null. */
async function restartRefusal(restart: {
  machineId: string;
  name: string;
  sessionId: string;
}): Promise<string | null> {
  const machine = await forHost(restart.machineId);
  if (!machine || machine.deletedAt !== null) {
    return "The run's machine was deleted. Use Send to agent to start again.";
  }
  const refusal = machineRefusal(restart.name, await machineReadiness(machine));
  if (refusal) return refusal.message;
  if ((await runningTurn(restart.sessionId)) !== null) return STILL_STOPPING;
  return null;
}

let registered = false;

/** Registers the hooks once per process (lib/taskRuns.ts setTaskRunHooks). */
export function registerTaskRunHooks(): void {
  if (registered) return;
  registered = true;
  setTaskRunHooks({
    stopSession: stopSessionTurn,
    replied: async (reply) => {
      await afterTaskReply(reply);
    },
  });
}

/**
 * The task runs' backstop in the minute job (design 2.12): the backend ends runs that waited 7
 * days and revokes expired tokens, then lists the open runs whose sessions went quiet. A quiet
 * session with no turn lock and no event for QUIET_MS gets the end of its run's current chat turn
 * applied (or ends lost when that chat turn never ended), as its end step would have. Errors are
 * logged per run.
 */
export async function runTaskRunBackstop(): Promise<void> {
  registerTaskRunHooks();
  const { quiet } = await runMutation(taskRuns.backstop, {});
  for (const { run, sessionId, turnId } of quiet) {
    try {
      const { running, latest } = await idleFacts(sessionId);
      if (running) continue;
      const at = latest ? Date.parse(latest.at) : 0;
      if (Date.now() - at < QUIET_MS) continue;
      // Only the run's current chat turn: an older turn's end is never applied again.
      const ended = turnId ? await turnEnding(sessionId, turnId) : null;
      if (!turnId || !ended) {
        await runMutation(taskRuns.finish, {
          run,
          outcome: "lost",
          error: "The run's chat turn stopped without an end.",
        });
        continue;
      }
      const { next } = await runMutation(taskRuns.turnEnded, {
        run,
        turnId,
        turn: turnEndOf(ended, false),
      });
      if (next) await startTaskTurn(next);
    } catch (error) {
      logError(`backstop ${run}`, error);
    }
  }
}
