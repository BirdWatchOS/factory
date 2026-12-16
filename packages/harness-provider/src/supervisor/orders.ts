/**
 * What the supervisor does with orders. Pure: the loop gathers the facts and acts on the answer.
 *
 * A session has one current order. The supervisor handles a session when its order-key differs
 * from its report-key, and reports on the orderKey it handled, so a retried order, a crash or a
 * restart never starts a runner twice. A run order it used once (used-orders.ts) is never acted on
 * again, so an old signed order written back into Redis cannot start a runner either.
 */
import { ORDER_MAX_AGE_MS, type RunOrder } from "../machine/protocol.ts";

/** The sessions with an unhandled order that no handler is busy with, sorted. */
export function sessionsToHandle(
  orderKeys: Readonly<Record<string, string>>,
  reportKeys: Readonly<Record<string, string>>,
  busy: ReadonlySet<string>,
): string[] {
  return Object.keys(orderKeys)
    .filter((sessionId) => orderKeys[sessionId] !== reportKeys[sessionId] && !busy.has(sessionId))
    .sort();
}

export interface RunOrderFacts {
  order: RunOrder;
  /** chat:{s}:turn: the chat turn that holds the session's turn lock, or null. */
  lockTurnId: string | null;
  /** Whether chat:{s}:done:<turnId> exists: the chat turn has ended. */
  doneExists: boolean;
  /** Whether the supervisor's record says it used this run order before (used-orders.ts). */
  used: boolean;
  /** The chat turn and attempt of the session's runner unit, from its state file, or null. */
  unitTurn: { turnId: string; attempt: number } | null;
  unitActive: boolean;
  /** The highest attempt this supervisor started for the order's chat turn, or null. */
  lastAttemptForTurn: number | null;
  now: number;
}

/**
 * already_started: the session's unit runs this attempt; report started again.
 * skip: the order was used before, or is stale (another chat turn holds the lock, the chat turn
 * ended, the order is older than ORDER_MAX_AGE_MS, or a later attempt already ran); report
 * skipped. The turn lock and the done key alone do not stop a replay: anyone with the main Redis
 * token can write them.
 * start: start the runner.
 */
export function planRunOrder(facts: RunOrderFacts): "already_started" | "skip" | "start" {
  const { order, unitTurn } = facts;
  if (facts.unitActive && unitTurn?.turnId === order.turnId && unitTurn.attempt === order.attempt) {
    return "already_started";
  }
  if (facts.used) return "skip";
  if (facts.lockTurnId !== order.turnId || facts.doneExists) return "skip";
  if (facts.now - order.issuedAt > ORDER_MAX_AGE_MS) return "skip";
  if (facts.lastAttemptForTurn !== null && order.attempt < facts.lastAttemptForTurn) return "skip";
  return "start";
}

/** A stop order kills the session's unit only while it runs the order's chat turn. */
export function planStopOrder(facts: {
  turnId: string;
  unitTurnId: string | null;
  unitActive: boolean;
}): "kill" | "nothing" {
  return facts.unitActive && facts.unitTurnId === facts.turnId ? "kill" : "nothing";
}
