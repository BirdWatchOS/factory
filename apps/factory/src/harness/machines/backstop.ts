// The backstop job (docs/design/17-harness-machines.md, D134): each minute, stops a running
// machine whose supervisor went quiet, or whose supervisor's own idle stop is overdue. Then it
// deletes again a machine deleted in the last 3 days that the machine provider still has. It acts
// only on the machines in this deployment's database, by their instance names, never on a label
// search. /api/cron/minute runs it after the board's minute jobs.
import type { SupervisorBeat } from "@birdwatch/factory-harness-provider/machine";

import { machineProvider, missingMachineConfig } from "./index";
import {
  clearQuietSince,
  isFreshBeat,
  machineFacts,
  markQuietSince,
  releaseFence,
  takeFence,
} from "./machine-redis";
import {
  type MachinePower,
  type MachineProvider,
  type MachineRecord,
  errorMessage,
} from "./provider";

/** Provisional until boot time is measured: a machine may boot this long without a heartbeat. */
export const BOOT_GRACE_MS = 10 * 60_000;
/** Provisional: a running machine quiet this long, after its boot grace, is stopped. */
export const SILENCE_MS = 5 * 60_000;
/**
 * Provisional: a supervisor with no runner, idle this long, should have stopped the machine 15
 * minutes in (MACHINE_IDLE_STOP_MS); its own stop failed.
 */
export const IDLE_OVERDUE_MS = 25 * 60_000;
/** The fence holder the backstop job uses. */
export const BACKSTOP_HOLDER = "backstop";
/**
 * How long after a machine was deleted the backstop job checks that the machine provider no
 * longer has it. A delete the machine provider accepted can still fail, and nothing else would
 * stop a machine whose record is deleted.
 */
export const DELETE_CHECK_MS = 3 * 24 * 60 * 60_000; // 3 days

export interface BackstopFacts {
  power: MachinePower;
  lastStartAt: number | null;
  /** The supervisor's verified, fresh heartbeat, or null. */
  beat: SupervisorBeat | null;
  /** When the job first saw the machine running without a fresh heartbeat, or null. */
  quietSince: number | null;
  now: number;
}

export interface BackstopDecision {
  /** stop_forced takes the fence even while orders are unhandled; stop does not. */
  action: "none" | "stop_forced" | "stop";
  /** Forget the quiet note: the machine is not running, or its supervisor beats. */
  clearQuiet: boolean;
}

export function decideBackstop({
  power,
  lastStartAt,
  beat,
  quietSince,
  now,
}: BackstopFacts): BackstopDecision {
  if (power !== "running") return { action: "none", clearQuiet: true };
  if (beat) {
    const overdue =
      beat.runners.length === 0 &&
      !beat.signingIn &&
      beat.idleSince !== null &&
      now - beat.idleSince > IDLE_OVERDUE_MS;
    return { action: overdue ? "stop" : "none", clearQuiet: true };
  }
  const since = quietSince ?? now;
  // An unknown start time counts the boot grace from when the job first saw it quiet.
  const booted = now - (lastStartAt ?? since) > BOOT_GRACE_MS;
  const silent = now - since > SILENCE_MS;
  return { action: booted && silent ? "stop_forced" : "none", clearQuiet: false };
}

/**
 * Checks every live machine once, then every machine deleted in the last DELETE_CHECK_MS. Returns
 * at once when machines are not set up. Errors are logged for each machine, so one never stops the
 * others.
 */
export async function stopQuietMachines(): Promise<void> {
  if (missingMachineConfig().length > 0) return;
  // Loaded here, like the workflow steps do, so importing this file loads no backend.
  const [{ runQuery }, machines] = await Promise.all([
    import("@birdwatch/factory-backend/functions"),
    import("@birdwatch/factory-backend/machines"),
  ]);
  const live = await runQuery(machines.live, {});
  for (const machine of live) {
    try {
      await checkMachine(machine);
    } catch (error) {
      console.error(
        `The backstop job could not check machine ${machine.machineId}: ${errorMessage(error)}`,
      );
    }
  }
  const deleted = await runQuery(machines.recentlyDeleted, {
    sinceMs: Date.now() - DELETE_CHECK_MS,
  });
  await deleteLeftoverMachines(deleted, machineProvider());
}

/** What deleteLeftoverMachines needs of the machine provider. */
export type LeftoverProvider = Pick<MachineProvider, "status" | "delete">;

/**
 * Asks the machine provider to delete again each deleted machine it still has (its status is not
 * absent), with a new requestId. Errors are logged for each machine and never thrown.
 */
export async function deleteLeftoverMachines(
  deleted: readonly MachineRecord[],
  provider: LeftoverProvider,
): Promise<void> {
  for (const machine of deleted) {
    try {
      await deleteAgain(machine, provider);
    } catch (error) {
      console.error(
        `The backstop job could not check deleted machine ${machine.machineId}: ${errorMessage(error)}`,
      );
    }
  }
}

async function deleteAgain(machine: MachineRecord, provider: LeftoverProvider): Promise<void> {
  const ref = { instance: machine.instance, zone: machine.zone };
  const status = await provider.status(ref);
  if (status.power === "absent") return;
  const result = await provider.delete(ref, crypto.randomUUID());
  if (result.ok) {
    console.info(
      `The backstop job deleted machine ${machine.machineId} again: the machine provider still had it (${status.power}).`,
    );
    return;
  }
  console.error(
    `The backstop job could not delete machine ${machine.machineId} again: ${result.code}: ${result.message}`,
  );
}

async function checkMachine(machine: MachineRecord): Promise<void> {
  const provider = machineProvider();
  const ref = { instance: machine.instance, zone: machine.zone };
  const status = await provider.status(ref);
  const facts = await machineFacts(machine);
  const now = Date.now();
  const beat = isFreshBeat(facts.beat, now) ? facts.beat : null;
  const quietSince =
    status.power === "running" && !beat ? await markQuietSince(machine, now) : null;
  const decision = decideBackstop({
    power: status.power,
    lastStartAt: status.lastStartAt,
    beat,
    quietSince,
    now,
  });
  if (decision.clearQuiet) await clearQuietSince(machine);
  if (decision.action === "none") return;

  const forced = decision.action === "stop_forced";
  if (!(await takeFence(machine, BACKSTOP_HOLDER, forced))) return;
  const result = await provider.stop(ref, crypto.randomUUID());
  if (result.ok) {
    console.info(
      `The backstop job stopped machine ${machine.machineId}: ${forced ? "its supervisor went quiet" : "its idle stop was overdue"}.`,
    );
    return;
  }
  await releaseFence(machine, BACKSTOP_HOLDER);
  console.error(
    `The backstop job could not stop machine ${machine.machineId}: ${result.code}: ${result.message}`,
  );
}
