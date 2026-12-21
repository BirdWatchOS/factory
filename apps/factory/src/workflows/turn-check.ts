// The heartbeat check's decisions (D121), auto-continue's and the idle stop's (D124), kept pure
// for unit tests. Each chat turn's workflow run (chat-turn.ts) reads Redis in a step and asks
// decideCheck what the chat turn is doing, decideContinue whether to start the next chat turn
// itself after one that reached the chat turn time limit, and decideIdleStop whether to stop the
// sandbox after the chat turn.
import {
  type HarnessEvent,
  TURN_LOCK_TTL_SECONDS,
  type TurnOutcome,
} from "@birdwatch/factory-harness-provider";

/**
 * done: the chat turn has ended. alive: its runner beats. starting: its runner has not beaten yet
 * but may still be starting. stop_requested: no runner, and the person asked to stop. too_long:
 * the chat turn ran past MAX_TURN_MS. lost: no runner, and none is starting. unknown: the check
 * could not read Redis; the workflow's check step returns it, never decideCheck.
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
  /** The chat turn's done key exists. */
  done: boolean;
  /** The beat key: `<turnId>:<attempt>` of the runner that beat last, or null. */
  beat: string | null;
  /** The stop key: the turnId someone asked to stop, or null. */
  stop: string | null;
  /** Milliseconds since the epoch, now. */
  now: number;
  /** When this attempt's runner was started. */
  launchedAt: number;
  /** When the chat turn's first runner start began. */
  startedAt: number;
}

/** How long a new runner has to send its first beat. It no longer applies once the runner beat. */
export const STARTUP_GRACE_MS = 120_000;
/**
 * The chat turn time limit: the longest a chat turn runs. It is the turn lock's life less 10
 * minutes, so the heartbeat check ends the chat turn and frees the lock before the lock could
 * expire under it and let another chat turn in.
 */
export const MAX_TURN_MS = (TURN_LOCK_TTL_SECONDS - 600) * 1000;
/** MAX_TURN_MS as people read it: "5 h 50 min". */
const MAX_TURN_HOURS = Math.floor(MAX_TURN_MS / 3_600_000);
const MAX_TURN_MINUTES = Math.round((MAX_TURN_MS % 3_600_000) / 60_000);
const MAX_TURN_TEXT = `${MAX_TURN_HOURS} h ${MAX_TURN_MINUTES} min`;
/** How a chat turn that reached the chat turn time limit ended, as the chat shows it. */
export const TIME_LIMIT_MESSAGE = `The chat turn reached its time limit of ${MAX_TURN_TEXT} and was stopped.`;
/** Runner starts per chat turn, the first included. */
export const MAX_ATTEMPTS = 3;
/** How often the heartbeat check extends a working sandbox's Vercel run (keepAwake). */
export const KEEP_AWAKE_EVERY_MS = 5 * 60_000;
/** Checks in a row that could not read Redis before the chat turn is stopped and ends as failed. */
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
 * How a chat turn's workflow run ended it: the check state it ended in, or start_failed when a
 * runner start failed. Only too_long, reached when this run ended the chat turn at the chat turn
 * time limit and the person had not asked to stop it, can be followed by auto-continue.
 */
export type TurnEnding = Exclude<CheckState, "alive" | "starting"> | "start_failed";

/**
 * Auto-continue's message: after a chat turn reached the chat turn time limit, its workflow run
 * starts the next chat turn with this text.
 */
export const CONTINUE_TEXT = "Continue where you left off.";

export interface ContinueFacts {
  /** How the chat turn before ended. */
  ending: TurnEnding;
  /** Automatic continues in a row up to that chat turn: 0 for a message the person sent. */
  continues: number;
  /** The session's continue limit (0 is off), read now; null when the session is gone. */
  limit: number | null;
}

/**
 * continue: send CONTINUE_TEXT as automatic continue number n, of at most `of` in a row.
 * none: leave the chat as it is.
 */
export type ContinueDecision = { kind: "continue"; n: number; of: number } | { kind: "none" };

/**
 * Auto-continue: after a chat turn reached the chat turn time limit, its workflow run starts the
 * next chat turn itself, while fewer automatic continues than the session's continue limit came
 * in a row. Every other ending, a person's Stop included, ends the chain; the person's next
 * message starts the count over.
 */
export function decideContinue(facts: ContinueFacts): ContinueDecision {
  if (facts.ending !== "too_long" || facts.limit === null) return { kind: "none" };
  if (facts.continues >= facts.limit) return { kind: "none" };
  return { kind: "continue", n: facts.continues + 1, of: facts.limit };
}

/**
 * How long the sandbox stays up after the session's latest chat turn event, so a quick next
 * message finds it awake (D124). Every chat turn's workflow run waits this long after its chat
 * turn, then asks decideIdleStop.
 */
export const IDLE_STOP_MS = 10 * 60_000;
/** Idle checks one run makes at most before it leaves the sandbox to its own timeout. */
export const MAX_IDLE_CHECKS = 100;

export interface IdleFacts {
  /** The chat turn whose workflow run is asking. */
  turnId: string;
  /** The session's running chat turn (its turn lock), or null. */
  running: string | null;
  /** The newest event in the session's stream, or null when it has none. */
  latest: { turnId?: string; at: string } | null;
  /** Milliseconds since the epoch, now. */
  now: number;
}

/**
 * stop: stop the sandbox now. leave: a chat turn is running, and its own workflow run stops the
 * sandbox after it. wait: a newer chat turn wrote less than IDLE_STOP_MS ago; check again after
 * ms.
 */
export type IdleDecision = { kind: "stop" } | { kind: "leave" } | { kind: "wait"; ms: number };

/**
 * What a chat turn's workflow run does after its idle wait (D124). The stop follows the session's
 * latest chat turn event, so every new chat turn pushes it back. An older chat turn's run that
 * finds a newer chat turn's event waits until that event is IDLE_STOP_MS old and asks again, so
 * the sandbox stops on time even when the newer chat turn has no run of its own (its start
 * failed).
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
 * A long chat turn then writes fewer workflow events, and a lost runner is still found within a
 * minute of its last beat.
 */
export function checkDelayMs(index: number): number {
  return index < FAST_CHECKS ? FAST_CHECK_MS : SLOW_CHECK_MS;
}

/** A chat turn's end, as a task run's end step reads it (harness/redis.ts turnEnding). */
export interface TurnEndedFacts {
  outcome: TurnOutcome;
  message?: string;
  costUsd?: number;
}

/** Every chat turn outcome, as a done key holds it. */
export const TURN_OUTCOMES: readonly TurnOutcome[] = ["completed", "interrupted", "failed", "lost"];

/**
 * Looks for this chat turn's turn.ended among a page of the session's events (any order): ended
 * when found; requested when the page reaches the chat turn's own turn.requested first, so older
 * events hold no end of it; otherwise more, read the page before.
 */
export function turnEndIn(
  events: readonly HarnessEvent[],
  turnId: string,
): { kind: "ended"; ending: TurnEndedFacts } | { kind: "requested" } | { kind: "more" } {
  const newestFirst = [...events].sort((a, b) => b.seq - a.seq);
  for (const event of newestFirst) {
    if (event.type === "turn.ended" && event.turnId === turnId) {
      return {
        kind: "ended",
        ending: {
          outcome: event.outcome,
          ...(event.error ? { message: event.error.message } : {}),
          ...(event.usage?.costUsd !== undefined ? { costUsd: event.usage.costUsd } : {}),
        },
      };
    }
    if (event.type === "turn.requested" && event.turnId === turnId) return { kind: "requested" };
  }
  return { kind: "more" };
}

/**
 * A task run's current tool, for its run card (design 2.10): among a page of the session's
 * events (any order), the newest tool call of this chat turn that has not finished, by the
 * harness's own name. Null when none runs, or when the page reaches the chat turn's own
 * turn.requested first.
 */
export function currentToolIn(events: readonly HarnessEvent[], turnId: string): string | null {
  const newestFirst = [...events].sort((a, b) => b.seq - a.seq);
  const finished = new Set<string>();
  for (const event of newestFirst) {
    if (event.type === "turn.requested" && event.turnId === turnId) return null;
    if (event.type !== "item.started" && event.type !== "item.completed") continue;
    if (event.turnId !== turnId || event.item.kind !== "tool") continue;
    if (event.type === "item.completed") finished.add(event.item.id);
    else if (!finished.has(event.item.id)) return event.item.name;
  }
  return null;
}

/**
 * What a task run's end step tells the backend (taskRuns.turnEnded) about the chat turn's end:
 * its outcome, its error message, its cost, and whether it reached the chat turn time limit and
 * an automatic continue carries the run on. No turn.ended at all: none.
 */
export function turnEndOf(
  ended: TurnEndedFacts | null,
  continued: boolean,
): {
  outcome: TurnEndedFacts["outcome"] | "none";
  message?: string;
  costUsd?: number;
  continued?: boolean;
  timeLimit?: boolean;
} {
  if (!ended) return { outcome: "none" };
  const timeLimit = ended.outcome === "failed" && ended.message === TIME_LIMIT_MESSAGE;
  return {
    outcome: ended.outcome,
    ...(ended.message !== undefined ? { message: ended.message } : {}),
    ...(ended.costUsd !== undefined ? { costUsd: ended.costUsd } : {}),
    ...(timeLimit ? { timeLimit, continued } : {}),
  };
}

/** A task run's session counts as quiet after this long with no turn lock and no event. */
export const QUIET_MS = 15 * 60_000;
