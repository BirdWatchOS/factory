// The decisions for starting a chat turn's runner on a machine (D133, D137), kept pure for unit
// tests. Each pass of startOnMachine (machine-start.ts) reads the chat turn, brings the machine up
// and reads the supervisor's launch report in a step, then asks decideMachineStart whether the
// runner started, the start failed, or to wait and look again. stopOnMachine asks stopSettled
// whether its stop order still needs waiting for.
// Design: docs/design/17-harness-machines.md.
import type { LaunchReport } from "@birdwatch/factory-harness-provider/machine";

import type { BringUpReason, BringUpResult } from "../harness/machines/bring-up";

/**
 * The longest one runner start on a machine may take, bring-up and the runner's install included.
 * Provisional until a machine's boot time is measured.
 */
export const MACHINE_START_LIMIT_MS = 10 * 60_000;
/** The wait between looks while the supervisor installs the runner. */
export const INSTALL_WAIT_MS = 5_000;
/** The wait between looks while the supervisor has not reported on the run order yet. */
export const REPORT_WAIT_MS = 3_000;

/** The notices a runner start on a machine posts in the chat, once each per start. */
export type MachineNote = "machine_starting" | "runner_installing";

export interface MachineStartFacts {
  /** The chat turn's done key exists. */
  done: boolean;
  /** The machine was deleted, or its record is gone. */
  deleted: boolean;
  /** This pass's bring-up of the machine. */
  bringUp: BringUpResult;
  /** The supervisor's launch report on this attempt's run order, or null. */
  report: LaunchReport | null;
  /** How long this runner start has been going (ms). */
  waitedMs: number;
  /** The machine provider's latest error during this runner start, or null. */
  lastReason: string | null;
  /** This attempt's run order is in the machine's Redis keys. */
  orderPlaced: boolean;
}

/**
 * launched: the supervisor started the runner. ended: the chat turn has ended, or the supervisor
 * skipped the run order; the heartbeat check then finds the chat turn done. failed: end the chat
 * turn with this error. wait: look again after ms, and post the note when it is set.
 */
export type MachineStartDecision =
  | { kind: "launched" }
  | { kind: "ended" }
  | { kind: "failed"; code: "startup" | "auth"; message: string }
  | { kind: "wait"; ms: number; note?: MachineNote };

/** The chat turn's error when its machine was deleted. */
export const MACHINE_DELETED_MESSAGE = "This chat's machine was deleted.";

/** What the machine was still doing, for a start that ran out of time without an error. */
const STILL_DOING: Partial<Record<BringUpReason, string>> = {
  creating: "it was still being created.",
  updating_boot: "its boot settings were still being updated.",
  starting: "it was still starting.",
  stopping: "it was still stopping.",
};

/** What a runner start on a machine does next. The rules apply in this order. */
export function decideMachineStart(facts: MachineStartFacts): MachineStartDecision {
  const { bringUp, report } = facts;
  if (facts.done) return { kind: "ended" };
  if (facts.deleted) return failed("startup", MACHINE_DELETED_MESSAGE);
  if (report?.state === "started") return { kind: "launched" };
  if (report?.state === "skipped") return { kind: "ended" };
  if (report?.state === "failed") {
    return failed(
      report.error?.code ?? "startup",
      report.error?.message ?? "The machine's supervisor could not start the runner.",
    );
  }
  if (bringUp.result === "failed") {
    return failed(
      "startup",
      bringUp.reason === "deleted"
        ? MACHINE_DELETED_MESSAGE
        : (bringUp.lastError ?? "The machine is in a state the server cannot act on."),
    );
  }
  if (facts.waitedMs > MACHINE_START_LIMIT_MS) return failed("startup", limitMessage(facts));
  if (report?.state === "installing") {
    return { kind: "wait", ms: INSTALL_WAIT_MS, note: "runner_installing" };
  }
  if (bringUp.result === "waiting") {
    return { kind: "wait", ms: bringUp.waitMs, note: "machine_starting" };
  }
  return { kind: "wait", ms: REPORT_WAIT_MS };
}

/** Why a runner start ran out of time, naming how far it got. */
function limitMessage(facts: MachineStartFacts): string {
  if (facts.orderPlaced) return "The machine's supervisor did not start the runner.";
  const reason = facts.bringUp.reason;
  if (reason === "waiting_for_supervisor" || reason === "ready") {
    return "The machine is on but its supervisor did not answer.";
  }
  const why = facts.lastReason ?? STILL_DOING[reason] ?? "no reason was given.";
  return `Google Cloud did not start the machine: ${why}`;
}

export interface StopFacts {
  /** The supervisor's launch report on the session's latest order it handled, or null. */
  report: LaunchReport | null;
  /** The orderKey of the session's current order, or null. */
  orderKey: string | null;
  /** A verified heartbeat from the machine's supervisor is fresh. */
  beatFresh: boolean;
}

/**
 * Whether a stop order (stopKey, `<turnId>:stop`) needs no more waiting: the supervisor reported
 * it stopped; a newer order replaced it (a run order's supervisor kills the session's old runner
 * before it starts one, and a chat turn whose runner ended is forgotten); or no supervisor beats
 * that could act on it now.
 */
export function stopSettled(facts: StopFacts, stopKey: string): boolean {
  if (facts.report?.orderKey === stopKey && facts.report.state === "stopped") return true;
  if (facts.orderKey !== stopKey) return true;
  return !facts.beatFresh;
}

function failed(code: "startup" | "auth", message: string): MachineStartDecision {
  return { kind: "failed", code, message };
}
