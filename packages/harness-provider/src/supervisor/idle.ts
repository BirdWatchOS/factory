/**
 * The machine's idle stop (D134): the supervisor stops the machine when it has had nothing to do
 * for MACHINE_IDLE_STOP_MS.
 */
import { MACHINE_IDLE_STOP_MS } from "../machine/keys.ts";

export interface IdleFacts {
  /** Whether this machine stops itself (bootstrap.json). */
  idleStop: boolean;
  /** Runner units that are active, plus orders being handled. */
  activeRunners: number;
  signingIn: boolean;
  /** The latest of: the boot, a unit ending, a handled order, a sign-in ending (ms). */
  lastBusyAt: number;
  now: number;
}

export function decideIdle(facts: IdleFacts): "stop" | "wait" {
  if (!facts.idleStop || facts.activeRunners > 0 || facts.signingIn) return "wait";
  return facts.now - facts.lastBusyAt >= MACHINE_IDLE_STOP_MS ? "stop" : "wait";
}

/** The heartbeat's idleSince: since when nothing has run, or null while something does. */
export function idleSince(facts: Omit<IdleFacts, "idleStop" | "now">): number | null {
  return facts.activeRunners > 0 || facts.signingIn ? null : facts.lastBusyAt;
}
