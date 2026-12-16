// What Settings shows about a machine right now (D138): its power state from the machine
// provider, its supervisor's signed heartbeat, the stop fence and, for its owner, the
// subscription login. Live facts only: Postgres holds none of them.
import { MACHINE_IDLE_STOP_MS } from "@birdwatch/factory-harness-provider/machine";
import type { LoginStatus, SupervisorBeat } from "@birdwatch/factory-harness-provider/machine";
import { SUPERVISOR_VERSION } from "@birdwatch/factory-harness-provider/supervisor-files";

import { followOperation } from "./bring-up";
import { machineProvider } from "./index";
import { isFreshBeat, machineFacts, readLogins, replacePendingOp } from "./machine-redis";
import {
  type MachinePower,
  type MachineRecord,
  type MachineStatus,
  errorMessage,
} from "./provider";
import { currentBoot } from "./startup-script";

export interface SupervisorView {
  version: string;
  /** The supervisor runs this build's version. */
  upToDate: boolean;
  /** Runners (chat turns) running on the machine now. */
  runners: number;
  /** Since when nothing has run, or null while something does. */
  idleSince: number | null;
  /** When the supervisor's idle stop will stop the machine, or null. */
  idleStopAt: number | null;
  signingIn: boolean;
  /** The metadata guard is in place. */
  guard: boolean;
  lastError: string | null;
}

export interface MachineLiveView {
  power: MachinePower;
  /** The machine provider's own word for the state, or why it could not be read. */
  detail: string | null;
  lastStartAt: number | null;
  /** From a fresh, verified heartbeat while the machine runs; otherwise null. */
  supervisor: SupervisorView | null;
  /** Someone holds the stop fence: the machine is about to stop. */
  stopping: boolean;
  /** A newer supervisor waits for the next start. */
  updateWaiting: boolean;
  /** The subscription login of Claude Code, when asked for and its signature holds. */
  login: LoginStatus | null;
}

/** Builds the view from what was read. Pure. */
export function buildLiveView(facts: {
  status: MachineStatus;
  beat: SupervisorBeat | null;
  fence: string | null;
  login: LoginStatus | null;
  now: number;
  supervisorVersion: string;
  bootHash: string;
}): MachineLiveView {
  const { status, fence, login, now, supervisorVersion, bootHash } = facts;
  const beat = status.power === "running" && isFreshBeat(facts.beat, now) ? facts.beat : null;
  const supervisor: SupervisorView | null = beat && {
    version: beat.supervisorVersion,
    upToDate: beat.supervisorVersion === supervisorVersion,
    runners: beat.runners.length,
    idleSince: beat.idleSince,
    idleStopAt: beat.idleSince === null ? null : beat.idleSince + MACHINE_IDLE_STOP_MS,
    signingIn: beat.signingIn,
    guard: beat.guard,
    lastError: beat.lastError ?? null,
  };
  const updateWaiting =
    (supervisor !== null && !supervisor.upToDate) ||
    (status.power === "stopped" && status.bootHash !== bootHash);
  return {
    power: status.power,
    detail: status.detail ?? null,
    lastStartAt: status.lastStartAt,
    supervisor,
    stopping: fence !== null,
    updateWaiting,
    login,
  };
}

/**
 * Reads a machine's live state. A machine provider that cannot answer shows as power "other" with
 * the reason in detail, so one machine never breaks a list. A machine the machine provider has not
 * made shows in detail why, when it accepted the create and then failed it (a full zone).
 */
export async function liveView(
  machine: MachineRecord,
  { includeLogin }: { includeLogin: boolean },
): Promise<MachineLiveView> {
  const provider = machineProvider();
  const ref = { instance: machine.instance, zone: machine.zone };
  const [status, facts, logins] = await Promise.all([
    provider.status(ref).catch((error: unknown): MachineStatus => ({
      power: "other",
      lastStartAt: null,
      bootHash: null,
      hasBootstrap: false,
      fingerprint: null,
      detail: errorMessage(error),
    })),
    machineFacts(machine),
    includeLogin ? readLogins(machine) : null,
  ]);
  let shown = status;
  if (status.power === "absent" && facts.pendingOp) {
    const followed = await followOperation(
      provider,
      ref,
      facts.pendingOp,
      Date.now(),
      (expected, op) => replacePendingOp(machine, expected, op),
    );
    if (followed.error) shown = { ...status, detail: followed.error };
  }
  return buildLiveView({
    status: shown,
    beat: facts.beat,
    fence: facts.fence,
    login: logins?.["claude-code"] ?? null,
    now: Date.now(),
    supervisorVersion: SUPERVISOR_VERSION,
    bootHash: currentBoot().bootHash,
  });
}
