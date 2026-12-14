// The heartbeat check's decisions (D121) and the idle stop's (D124), kept pure for unit tests. The
// chat-turn workflow (chat-turn.ts) reads Redis in a step and asks decideCheck what the turn is
// doing, and decideIdleStop whether to stop the sandbox after the turn.
import { TURN_LOCK_TTL_SECONDS } from "@birdwatch/factory-harness-provider";

/**
 * done: the turn has ended. alive: its runner beats. starting: its runner has not beaten yet but
 * may still be starting. stop_requested: no runner, and the person asked to stop. too_long: the
 * turn ran past MAX_TURN_MS. lost: no runner, and none is starting. unknown: the check could not
 * read Redis; the workflow's check step returns it, never decideCheck.
 */
export type CheckState =
  | "done"
  | "alive"
  | "starting"
  | "stop_requested"
  | "too_long"
  | "lost"
  | "unknown";

export interface CheckFacts {
  turnId: string;
  /** The runner start being checked: 1, 2 or 3. */
  attempt: number;
  /** An earlier check saw this attempt's runner beat. */
  seenAlive: boolean;
  /** The turn's done key exists. */
  done: boolean;
  /** The beat key: `<turnId>:<attempt>` of the runner that beat last, or null. */
  beat: string | null;
  /** The stop key: the turnId someone asked to stop, or null. */
  stop: string | null;
  /** Milliseconds since the epoch, now. */
  now: number;
  /** When this attempt's runner was started. */
  launchedAt: number;
  /** When the turn's first runner start began. */
  startedAt: number;
}

/** How long a new runner has to send its first beat. It no longer applies once the runner beat. */
export const STARTUP_GRACE_MS = 120_000;
/**
 * The longest a turn runs: the turn lock's life less 10 minutes, so the check ends the turn and
 * frees the lock before the lock could expire under it and let another turn in.
 */
export const MAX_TURN_MS = (TURN_LOCK_TTL_SECONDS - 600) * 1000;
/** Runner starts per turn, the first included. */
export const MAX_ATTEMPTS = 3;
/** How often the check extends a working sandbox's session (keepAwake). */
export const KEEP_AWAKE_EVERY_MS = 5 * 60_000;
/** Checks in a row that could not read Redis before the turn is stopped and ends as failed. */
export const MAX_UNKNOWN_CHECKS = 30;
/** Checks that wait FAST_CHECK_MS before them; later ones wait SLOW_CHECK_MS. */
const FAST_CHECKS = 30;
const FAST_CHECK_MS = 10_000;
const SLOW_CHECK_MS = 30_000;

export function decideCheck(facts: CheckFacts): CheckState {
  if (facts.done) return "done";
  if (facts.now - facts.startedAt > MAX_TURN_MS) return "too_long";
  if (facts.beat === `${facts.turnId}:${facts.attempt}`) return "alive";
  if (!facts.seenAlive && facts.now - facts.launchedAt < STARTUP_GRACE_MS) return "starting";
  if (facts.stop === facts.turnId) return "stop_requested";
  return "lost";
}

/**
 * How long the sandbox stays up after the chat's latest turn event, so a quick next message finds
 * it awake (D124). Every turn's run waits this long after its turn, then asks decideIdleStop.
 */
export const IDLE_STOP_MS = 10 * 60_000;
/** Idle checks one run makes at most before it leaves the sandbox to its own timeout. */
export const MAX_IDLE_CHECKS = 100;

export interface IdleFacts {
  /** The turn whose run is asking. */
  turnId: string;
  /** The session's running turn (its turn lock), or null. */
  running: string | null;
  /** The newest event in the session's stream, or null when it has none. */
  latest: { turnId?: string; at: string } | null;
  /** Milliseconds since the epoch, now. */
  now: number;
}

/**
 * stop: stop the sandbox now. leave: a turn is running, and its own run stops the sandbox after
 * it. wait: a newer turn wrote less than IDLE_STOP_MS ago; check again after ms.
 */
export type IdleDecision = { kind: "stop" } | { kind: "leave" } | { kind: "wait"; ms: number };

/**
 * What a turn's run does after its idle wait (D124). The stop follows the chat's latest turn
 * event, so every new turn pushes it back. An older turn's run that finds a newer turn's event
 * waits until that event is IDLE_STOP_MS old and asks again, so the sandbox stops on time even
 * when the newer turn has no run of its own (its start failed).
 */
export function decideIdleStop(facts: IdleFacts): IdleDecision {
  if (facts.running) return { kind: "leave" };
  if (!facts.latest || facts.latest.turnId === facts.turnId) return { kind: "stop" };
  const at = Date.parse(facts.latest.at);
  if (Number.isNaN(at)) return { kind: "stop" };
  const left = at + IDLE_STOP_MS - facts.now;
  return left > 0 ? { kind: "wait", ms: left } : { kind: "stop" };
}

/**
 * The wait before check number `index` (0 first): 10 s for the first 5 minutes, then 30 s.
 * A long turn then writes fewer workflow events, and a lost runner is still found within a
 * minute of its last beat.
 */
export function checkDelayMs(index: number): number {
  return index < FAST_CHECKS ? FAST_CHECK_MS : SLOW_CHECK_MS;
}
