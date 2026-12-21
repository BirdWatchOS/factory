// The machine checks the task run routes and the reply hook make before a run starts (D150, design
// 2.3 and 2.4), so nothing fails only after the run started: the machine's subscription login and
// its supervisor's version (machineReadiness, machineRefusal), and the last run's session still
// running a chat turn (STILL_STOPPING).
import { api } from "@birdwatch/factory-backend/api";
import { runQuery } from "@birdwatch/factory-backend/functions";
import { SUPERVISOR_VERSION } from "@birdwatch/factory-harness-provider/supervisor-files";

import type { ApiErrorCode, TaskRunMachine } from "~/harness/api-types";
import { isFreshBeat, machineFacts, readLogins } from "~/harness/machines/machine-redis";

/** The refusal when the last run's session still runs a chat turn. */
export const STILL_STOPPING = "The last run on this task is still stopping. Try again in a moment.";

/** A refusal before anything started: the response's status, code and message. */
export interface Refusal {
  status: number;
  code: ApiErrorCode;
  message: string;
}

type Machine = NonNullable<Awaited<ReturnType<typeof forHost>>>;

export async function forHost(machineId: string) {
  return await runQuery(api.machines.forHost, { machineId });
}

/** A machine's live facts for task runs: signed in to the subscription, and a current supervisor. */
export async function machineReadiness(
  machine: Machine,
): Promise<Pick<TaskRunMachine, "upToDate" | "signedIn" | "ready" | "apiKeySession">> {
  let signedIn = false;
  let upToDate = true;
  let apiKeySession = false;
  try {
    signedIn = (await readLogins(machine))["claude-code"]?.loggedIn === true;
    const { beat } = await machineFacts(machine);
    // A machine that is not running reports no version: its next boot installs this one.
    if (isFreshBeat(beat, Date.now())) {
      upToDate = beat.supervisorVersion === SUPERVISOR_VERSION;
      apiKeySession = await runQuery(api.taskRuns.usesApiKey, {
        sessionIds: beat.runners.map((r) => r.sessionId),
      });
    }
  } catch (error) {
    console.error(
      `task runs, machine facts: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { signedIn, upToDate, ready: signedIn && upToDate, apiKeySession };
}

/** Why a run cannot start on this machine, or null when it may (design 2.4). */
export function machineRefusal(
  name: string,
  facts: Pick<TaskRunMachine, "upToDate" | "signedIn">,
): Refusal | null {
  if (!facts.signedIn) {
    return {
      status: 409,
      code: "signed_out",
      message: `Sign in to your Claude subscription on ${name} in Settings → Machines.`,
    };
  }
  if (!facts.upToDate) {
    return {
      status: 409,
      code: "supervisor_outdated",
      message: `Restart ${name} to run tasks on it.`,
    };
  }
  return null;
}
