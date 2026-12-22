// The machine checks the task run routes and the reply hook make before a run starts (D150, design
// 2.3 and 2.4), so nothing fails only after the run started: the machine's subscription login,
// its supervisor's version and no API key chat running there (machineReadiness, machineRefusal,
// design 2.9), and the last run's session still running a chat turn (STILL_STOPPING).
import { api } from "@birdwatch/factory-backend/api";
import { runQuery } from "@birdwatch/factory-backend/functions";
import { SUPERVISOR_VERSION } from "@birdwatch/factory-harness-provider/supervisor-files";

import type { ApiErrorCode, TaskRunMachine } from "~/harness/api-types";
import { apiKeyChatRefusal } from "~/harness/key-separation";
import { isFreshBeat, machineFacts, readLogins } from "~/harness/machines/machine-redis";

import { keyUseOn } from "./key-use";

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

/**
 * A machine's live facts for task runs: signed in to the subscription, a current supervisor, and
 * no API key chat of its owner's running there (design 2.9). When they cannot be read, the
 * machine is not ready.
 */
export async function machineReadiness(
  machine: Machine,
): Promise<Pick<TaskRunMachine, "upToDate" | "signedIn" | "ready" | "apiKeySession">> {
  let signedIn = false;
  let upToDate = true;
  let apiKeySession = false;
  let checked = false;
  try {
    signedIn = (await readLogins(machine))["claude-code"]?.loggedIn === true;
    const { beat } = await machineFacts(machine);
    // A machine that is not running reports no version: its next boot installs this one.
    const fresh = isFreshBeat(beat, Date.now());
    if (fresh) upToDate = beat.supervisorVersion === SUPERVISOR_VERSION;
    const runners = fresh ? beat.runners.map((r) => r.sessionId) : [];
    apiKeySession = (await keyUseOn(machine, runners)).apiKeyChat;
    checked = true;
  } catch (error) {
    console.error(
      `task runs, machine facts: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return {
    signedIn,
    upToDate,
    ready: checked && signedIn && upToDate && !apiKeySession,
    apiKeySession,
  };
}

/** Why a run cannot start on this machine, or null when it may (design 2.4 and 2.9). */
export function machineRefusal(
  name: string,
  facts: Pick<TaskRunMachine, "upToDate" | "signedIn" | "apiKeySession" | "ready">,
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
  if (facts.apiKeySession) {
    return { status: 409, code: "api_key_chat", message: apiKeyChatRefusal(name) };
  }
  // The facts could not all be read: nothing starts unchecked.
  if (!facts.ready) {
    return {
      status: 503,
      code: "internal",
      message: `Couldn't check ${name}. Try again in a moment.`,
    };
  }
  return null;
}
