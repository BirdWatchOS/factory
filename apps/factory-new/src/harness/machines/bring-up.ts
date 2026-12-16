// Bring-up: getting a machine to the point where its supervisor answers (docs/design/17-harness-
// machines.md, machine provider). Each call reads the machine's power state and its supervisor's
// heartbeat, decides, and makes at most one changing call to the machine provider; the caller
// sleeps and calls again. The chat turn's workflow run, the Start button and the sign-in polling
// all use it. It also follows the operation of its last accepted call to create, start or update
// the machine, because the machine provider may fail it after accepting it (a full zone), and
// makes no new such call while that operation still runs.
import type { SupervisorBeat } from "@birdwatch/factory-harness-provider/machine";

import { machineProvider } from "./index";
import {
  type PendingOp,
  type StoredOp,
  clearFence,
  isFreshBeat,
  machineFacts,
  replacePendingOp,
  savePendingOp,
} from "./machine-redis";
import {
  type BootMetadata,
  type MachineProvider,
  type MachineRecord,
  type MachineRef,
  type MachineStatus,
  type OpResult,
  errorMessage,
} from "./provider";
import { bootFor, currentBoot } from "./startup-script";

/** The one changing call a bring-up makes, if any. */
export type BringUpAction = "none" | "create" | "set_boot" | "start" | "remove_bootstrap";

/**
 * Why a bring-up is waiting, ready or failed:
 * - creating: the machine provider is creating the machine;
 * - updating_boot: the machine's boot metadata was rewritten before it starts;
 * - starting: the machine was asked to start, or is starting;
 * - stopping: the machine is stopping, or its stop fence is held;
 * - waiting_for_supervisor: the machine runs, but no fresh signed heartbeat came yet;
 * - ready: the supervisor answers;
 * - unavailable: the machine provider reports a state the server cannot act on (failed);
 * - deleted: the machine was deleted (failed);
 * - provider_error: the machine provider could not be read (waiting; see lastError).
 */
export type BringUpReason =
  | "creating"
  | "updating_boot"
  | "starting"
  | "stopping"
  | "waiting_for_supervisor"
  | "ready"
  | "unavailable"
  | "deleted"
  | "provider_error";

export type BringUpOutcome = "ready" | "waiting" | "failed";

export interface BringUpFacts {
  status: MachineStatus;
  /** A verified heartbeat from the machine's supervisor is fresh. */
  beatFresh: boolean;
  /** Who holds the stop fence, or null. */
  fence: string | null;
  /** This build's boot hash. */
  bootHash: string;
  /** The machine sent its first signed heartbeat and its bootstrap was removed. */
  enrolled: boolean;
}

export interface BringUpDecision {
  action: BringUpAction;
  result: BringUpOutcome;
  reason: BringUpReason;
  /** How long to wait before the next bring-up; 0 when ready or failed. */
  waitMs: number;
}

export interface BringUpResult {
  result: BringUpOutcome;
  reason: BringUpReason;
  waitMs: number;
  /** The machine provider's last error, safe to show, or null. */
  lastError: string | null;
  /**
   * The machine provider accepted a call to create, start or update the machine and is still
   * working on it. Absent when it is not.
   */
  pending?: boolean;
}

/** How long bring-up holds back new calls while the operation of an accepted call still runs. */
export const OPERATION_WAIT_MS = 2 * 60_000;

/**
 * What to do next (the plan's bring-up table, in order). Two cases beyond it: a stopped machine
 * that is not enrolled and lost its bootstrap gets its boot metadata rewritten too, and a running
 * one whose bootstrap is somehow still there has it removed, so the secret never stays in
 * metadata.
 */
export function decideBringUp({
  status,
  beatFresh,
  fence,
  bootHash,
  enrolled,
}: BringUpFacts): BringUpDecision {
  const wait = (action: BringUpAction, reason: BringUpReason, waitMs: number): BringUpDecision => ({
    action,
    result: "waiting",
    reason,
    waitMs,
  });
  switch (status.power) {
    case "absent":
      return wait("create", "creating", 15_000);
    case "stopped":
      if (status.bootHash !== bootHash || (!enrolled && !status.hasBootstrap)) {
        return wait("set_boot", "updating_boot", 3_000);
      }
      return wait("start", "starting", 10_000);
    case "starting":
      return wait("none", "starting", 10_000);
    case "stopping":
      return wait("none", "stopping", 10_000);
    case "running":
      if (!beatFresh) return wait("none", "waiting_for_supervisor", 5_000);
      if (fence !== null) return wait("none", "stopping", 10_000);
      if (!enrolled || status.hasBootstrap) {
        return { action: "remove_bootstrap", result: "ready", reason: "ready", waitMs: 0 };
      }
      return { action: "none", result: "ready", reason: "ready", waitMs: 0 };
    case "other":
      return { action: "none", result: "failed", reason: "unavailable", waitMs: 0 };
  }
}

/** What bringUp reaches out to. Tests pass fakes. */
export interface BringUpDeps {
  provider(): MachineProvider;
  /**
   * The supervisor's verified heartbeat (fresh or not), the stop fence and the operation bring-up
   * follows.
   */
  facts(machine: MachineRecord): Promise<{
    beat: SupervisorBeat | null;
    fence: string | null;
    pendingOp?: StoredOp | null;
  }>;
  /** Remembers the operation of a call the machine provider has just accepted. */
  savePendingOp(machine: MachineRecord, op: PendingOp): Promise<void>;
  /** Replaces the operation bring-up follows while it is still `expected`. */
  replacePendingOp(
    machine: MachineRecord,
    expected: StoredOp,
    op: PendingOp | null,
  ): Promise<boolean>;
  /** The machine's record as it is now, or null when it is gone. */
  reload(machineId: string): Promise<MachineRecord | null>;
  clearFence(machine: MachineRecord): Promise<void>;
  markEnrolled(machineId: string): Promise<void>;
  boot(machine: MachineRecord, withBootstrap: boolean): BootMetadata;
  bootHash(): string;
  now(): number;
}

const defaultDeps: BringUpDeps = {
  provider: machineProvider,
  facts: (machine) => machineFacts(machine),
  savePendingOp,
  replacePendingOp,
  async reload(machineId) {
    // Loaded here, so a workflow bundle that imports this file never loads the backend.
    const [{ runQuery }, machines] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/machines"),
    ]);
    return await runQuery(machines.forHost, { machineId });
  },
  clearFence,
  async markEnrolled(machineId) {
    const [{ runMutation }, machines] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/machines"),
    ]);
    await runMutation(machines.markEnrolled, { machineId });
  },
  boot: (machine, withBootstrap) => bootFor(machine, { withBootstrap }),
  bootHash: () => currentBoot().bootHash,
  now: () => Date.now(),
};

/** The labels a new machine gets. Only the instance names in the database are ever acted on. */
export function machineLabels(machine: Pick<MachineRecord, "machineId">): Record<string, string> {
  return { app: "factory", "factory-machine": machine.machineId };
}

/** What became of the operation bring-up follows, read once. */
export interface FollowedOp {
  /** It still runs, and is young enough to wait for (OPERATION_WAIT_MS). */
  running: boolean;
  /** "<code>: <message>" when this read found that it failed. */
  failed: string | null;
  /** "<code>: <message>" when it failed, found by this read or an earlier one. */
  error: string | null;
}

const NOTHING_FOLLOWED: FollowedOp = { running: false, failed: null, error: null };

/**
 * Reads the operation of the last accepted call to create, start or update the machine again.
 * One that failed keeps its error, so Settings and the next bring-up can show it; one that is done
 * is forgotten. Each change applies only while no other call replaced the operation meanwhile. An
 * operation that cannot be read counts as nothing to wait for.
 */
export async function followOperation(
  provider: MachineProvider,
  ref: MachineRef,
  stored: StoredOp | null,
  now: number,
  replace: (expected: StoredOp, op: PendingOp | null) => Promise<boolean>,
): Promise<FollowedOp> {
  if (!stored) return NOTHING_FOLLOWED;
  const { op } = stored;
  if (op.error !== undefined) return { running: false, failed: null, error: op.error };
  let state: Awaited<ReturnType<MachineProvider["operation"]>>;
  try {
    state = await provider.operation(ref, op.operation);
  } catch {
    return NOTHING_FOLLOWED;
  }
  if (state.state === "running") {
    return { running: now - op.at <= OPERATION_WAIT_MS, failed: null, error: null };
  }
  if (state.state === "done") {
    await replace(stored, null);
    return NOTHING_FOLLOWED;
  }
  const error = `${state.code}: ${state.message}`;
  await replace(stored, { ...op, error });
  return { running: false, failed: error, error };
}

const DELETED: BringUpResult = { result: "failed", reason: "deleted", waitMs: 0, lastError: null };

/**
 * One bring-up step: reads the machine's status and its heartbeat, decides with decideBringUp, and
 * makes at most one changing call, with requestId (a UUID the caller keeps the same when it
 * retries this step). A machine provider's error answer leaves the bring-up waiting, with the
 * error in lastError; the caller's own time limit ends the wait. So does an accepted call whose
 * operation failed: the step that finds the failure reports it and makes no call, and the next
 * step tries again. While such an operation still runs, no new call to create, start or update the
 * machine is made. The machine's record is read again right before it is created or started, so a
 * machine deleted meanwhile is not brought back.
 */
export async function bringUp(
  machine: MachineRecord,
  requestId: string,
  deps: BringUpDeps = defaultDeps,
): Promise<BringUpResult> {
  if (machine.deletedAt !== null) return { ...DELETED };
  const provider = deps.provider();
  const ref = { instance: machine.instance, zone: machine.zone };
  let status: MachineStatus;
  try {
    status = await provider.status(ref);
  } catch (error) {
    return {
      result: "waiting",
      reason: "provider_error",
      waitMs: 10_000,
      lastError: errorMessage(error),
    };
  }
  const facts = await deps.facts(machine);
  const now = deps.now();
  const followed = await followOperation(
    provider,
    ref,
    facts.pendingOp ?? null,
    now,
    (expected, op) => deps.replacePendingOp(machine, expected, op),
  );
  const enrolled = machine.enrolledAt !== null;
  const decision = decideBringUp({
    status,
    beatFresh: isFreshBeat(facts.beat, now),
    fence: facts.fence,
    bootHash: deps.bootHash(),
    enrolled,
  });
  const answer = (lastError: string | null, pending = followed.running): BringUpResult => ({
    result: decision.result,
    reason: decision.reason,
    waitMs: decision.waitMs,
    lastError,
    ...(pending ? { pending: true } : {}),
  });

  switch (decision.action) {
    case "none":
      if (decision.result === "failed") {
        return answer(`The machine is ${status.detail ?? "in an unknown state"}.`);
      }
      return answer(decision.result === "waiting" ? followed.failed : null);
    case "create":
    case "set_boot":
    case "start": {
      // The machine provider is still working on the last call, or this step found that it failed.
      if (followed.running) return answer(null);
      if (followed.failed !== null) return answer(followed.failed);
      if (decision.action !== "set_boot") {
        const current = await deps.reload(machine.machineId);
        if (!current || current.deletedAt !== null) return { ...DELETED };
      }
      const result = await changeMachine(
        decision.action,
        provider,
        machine,
        status,
        requestId,
        deps,
      );
      const operation = result.ok ? result.operation : undefined;
      if (operation !== undefined) {
        await deps.savePendingOp(machine, { action: decision.action, operation, at: now });
      }
      // A fingerprint mismatch only means the boot metadata changed: the next step reads it again.
      const shown = !result.ok && result.code === "fingerprint" ? null : opError(result);
      return answer(shown, operation !== undefined);
    }
    case "remove_bootstrap": {
      if (status.hasBootstrap) {
        const removed = await provider.setBoot(
          ref,
          deps.boot(machine, false),
          status.fingerprint ?? "",
          requestId,
        );
        // Still ready: the supervisor answers. The next bring-up tries the removal again.
        if (!removed.ok) return answer(opError(removed));
      }
      if (!enrolled) await deps.markEnrolled(machine.machineId);
      return answer(null);
    }
  }
}

/** The changing call that creates, updates or starts the machine. */
async function changeMachine(
  action: "create" | "set_boot" | "start",
  provider: MachineProvider,
  machine: MachineRecord,
  status: MachineStatus,
  requestId: string,
  deps: Pick<BringUpDeps, "boot" | "clearFence">,
): Promise<OpResult> {
  const ref = { instance: machine.instance, zone: machine.zone };
  switch (action) {
    case "create":
      return await provider.create(
        ref,
        deps.boot(machine, true),
        machineLabels(machine),
        requestId,
      );
    case "set_boot":
      return await provider.setBoot(
        ref,
        deps.boot(machine, machine.enrolledAt === null),
        status.fingerprint ?? "",
        requestId,
      );
    case "start":
      // The fence of the boot that stopped it; the next boot's supervisor deletes it too.
      await deps.clearFence(machine);
      return await provider.start(ref, requestId);
  }
}

function opError(result: OpResult): string | null {
  return result.ok ? null : `${result.code}: ${result.message}`;
}
