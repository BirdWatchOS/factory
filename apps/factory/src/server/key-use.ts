// The web app server's half of keeping the company's API key away from task runs (design 2.9,
// harness/key-separation.ts): the machine's sessions from the database (taskRuns.keyUse), then
// their turn locks and the machine's runners from Redis. Both directions check after their own
// write (the task run's row, the chat's turn lock), so two starts at once always see each other.
import { api } from "@birdwatch/factory-backend/api";
import { runQuery } from "@birdwatch/factory-backend/functions";

import { keySeparation, type OpenRun } from "~/harness/key-separation";
import { isFreshBeat, machineFacts, type MachineKeyRef } from "~/harness/machines/machine-redis";
import { lockedSessions } from "~/harness/redis";

/**
 * Whether an API key chat runs on the machine now, whether a task run is open or still running
 * there, and the open run, if any. `runners` are the sessions of a fresh heartbeat already read; without them the heartbeat
 * is read here. Throws when the database or Redis cannot be read: callers refuse then.
 */
export async function keyUseOn(
  machine: MachineKeyRef,
  runners?: readonly string[],
): Promise<{ apiKeyChat: boolean; taskRun: boolean; openRun: OpenRun | null }> {
  const use = await runQuery(api.taskRuns.keyUse, { machineId: machine.machineId });
  const locked = await lockedSessions([...use.apiKeyChats, ...use.taskSessions]);
  let live = runners;
  if (live === undefined) {
    const { beat } = await machineFacts(machine);
    live = isFreshBeat(beat, Date.now()) ? beat.runners.map((r) => r.sessionId) : [];
  }
  return keySeparation(use, { locked, runners: new Set(live) });
}
