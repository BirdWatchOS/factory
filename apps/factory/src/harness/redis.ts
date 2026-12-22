// The chat's Redis side in the web app (D120): a session's event stream, its turn lock, its stop
// request and what the heartbeat check reads. Key names and the Lua scripts come from the harness
// package (packages/harness-provider/src/generic/keys.ts), which the runner in the sandbox shares.
import {
  APPEND_SCRIPT,
  FINISH_SCRIPT,
  STOP_TTL_SECONDS,
  TURN_LOCK_TTL_SECONDS,
  chatKeys,
  eventsFromEntries,
  type HarnessError,
  type HarnessEvent,
  type HarnessEventBody,
  type TurnOutcome,
} from "@birdwatch/factory-harness-provider";
import { Redis } from "@upstash/redis";

import {
  currentToolIn,
  TURN_OUTCOMES,
  type TurnEndedFacts,
  turnEndIn,
} from "../workflows/turn-check";

/** The most events one read returns. */
export const READ_LIMIT = 500;

/** The Upstash REST URL and token, under Upstash's names or the ones Vercel's integration sets. */
export function redisCredentials(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

let client: Redis | undefined;

/** One client per server process. Replies stay as Redis sent them: no JSON parsing. */
export function redisClient(): Redis {
  if (!client) {
    const credentials = redisCredentials();
    if (!credentials) throw new Error("Redis is not configured: set UPSTASH_REDIS_REST_URL.");
    client = new Redis({ ...credentials, automaticDeserialization: false });
  }
  return client;
}

/** The JSON stored for an event: the event without seq, which its stream entry ID carries. */
function stored(sessionId: string, body: HarnessEventBody): string {
  return JSON.stringify({ v: 1, at: new Date().toISOString(), sessionId, ...body });
}

/** Appends events to the session's stream, in order. Returns the seq of the last one. */
export async function appendEvents(sessionId: string, bodies: HarnessEventBody[]): Promise<number> {
  const seq = await redisClient().eval(
    APPEND_SCRIPT,
    [chatKeys.events(sessionId)],
    bodies.map((body) => stored(sessionId, body)),
  );
  return Number(seq);
}

/**
 * Ends a chat turn, once: appends turn.ended, records the outcome, and frees the turn lock and the
 * stop request when they belong to this chat turn. Returns the seq of turn.ended, or 0 when the
 * chat turn had already ended (the runner, or another caller, got there first).
 */
export async function finishTurn(
  sessionId: string,
  turnId: string,
  outcome: TurnOutcome,
  error?: HarnessError,
): Promise<number> {
  const body: HarnessEventBody = error
    ? { type: "turn.ended", turnId, outcome, error }
    : { type: "turn.ended", turnId, outcome };
  const seq = await redisClient().eval(
    FINISH_SCRIPT,
    [
      chatKeys.events(sessionId),
      chatKeys.done(sessionId, turnId),
      chatKeys.turn(sessionId),
      chatKeys.stop(sessionId),
    ],
    [stored(sessionId, body), turnId, outcome],
  );
  return Number(seq);
}

/** Takes the session's turn lock for this chat turn. False when another chat turn holds it. */
export async function lockTurn(sessionId: string, turnId: string): Promise<boolean> {
  const result = await redisClient().set(chatKeys.turn(sessionId), turnId, {
    nx: true,
    ex: TURN_LOCK_TTL_SECONDS,
  });
  return result === "OK";
}

/** Deletes the turn lock when this chat turn holds it, the same check FINISH_SCRIPT makes. */
const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

/**
 * Frees the session's turn lock when this chat turn holds it, without ending the chat turn. For a
 * lock taken again for a chat turn that has already ended, which finishTurn no longer frees.
 */
export async function releaseTurn(sessionId: string, turnId: string): Promise<void> {
  await redisClient().eval(RELEASE_SCRIPT, [chatKeys.turn(sessionId)], [turnId]);
}

/** The turnId of the session's running chat turn, or null. */
export async function runningTurn(sessionId: string): Promise<string | null> {
  return (await redisClient().get<string>(chatKeys.turn(sessionId))) ?? null;
}

/** Which of these sessions hold a turn lock (a chat turn of theirs runs or starts), in one read. */
export async function lockedSessions(sessionIds: readonly string[]): Promise<Set<string>> {
  if (sessionIds.length === 0) return new Set();
  const turns = await redisClient().mget<Array<string | null>>(
    ...sessionIds.map((id) => chatKeys.turn(id)),
  );
  return new Set(sessionIds.filter((_, i) => turns[i] !== null && turns[i] !== undefined));
}

/** Asks the runner of this chat turn to stop. It reads the stop key with every beat. */
export async function requestStop(sessionId: string, turnId: string): Promise<void> {
  await redisClient().set(chatKeys.stop(sessionId), turnId, { ex: STOP_TTL_SECONDS });
}

/**
 * Events after seq `after`, oldest first, at most READ_LIMIT, and the running chat turn's turnId.
 */
export async function readEvents(
  sessionId: string,
  after: number,
): Promise<{ events: HarnessEvent[]; running: string | null }> {
  const [entries, running] = await redisClient()
    .multi()
    .xrange(chatKeys.events(sessionId), `${after + 1}-0`, "+", READ_LIMIT)
    .get<string>(chatKeys.turn(sessionId))
    .exec();
  return { events: eventsFromEntries(entries), running: running ?? null };
}

/**
 * What the idle stop reads: the running chat turn's turnId, and the newest event in the session's
 * stream.
 */
export async function idleFacts(
  sessionId: string,
): Promise<{ running: string | null; latest: HarnessEvent | null }> {
  const [entries, running] = await redisClient()
    .multi()
    .xrevrange(chatKeys.events(sessionId), "+", "-", 1)
    .get<string>(chatKeys.turn(sessionId))
    .exec();
  return { running: running ?? null, latest: eventsFromEntries(entries).at(-1) ?? null };
}

/**
 * What the heartbeat check reads about a chat turn: its done key, the beat and the stop request.
 */
export async function turnFacts(
  sessionId: string,
  turnId: string,
): Promise<{ done: boolean; beat: string | null; stop: string | null }> {
  const [done, beat, stop] = await redisClient()
    .multi()
    .exists(chatKeys.done(sessionId, turnId))
    .get<string>(chatKeys.beat(sessionId))
    .get<string>(chatKeys.stop(sessionId))
    .exec();
  return { done: Number(done) > 0, beat: beat ?? null, stop: stop ?? null };
}

/** How many of the newest events currentTool reads. */
const TOOL_PAGE = 50;

/** A task run's current tool, from the session's newest events (turn-check.ts currentToolIn). */
export async function currentTool(sessionId: string, turnId: string): Promise<string | null> {
  const entries = await redisClient().xrevrange(chatKeys.events(sessionId), "+", "-", TOOL_PAGE);
  return currentToolIn(eventsFromEntries(entries), turnId);
}

/** How many events each read of turnEnding takes, newest first. */
const ENDING_PAGE = 200;
/** Most reads turnEnding makes: a chat turn has far fewer events than this between its ends. */
const ENDING_PAGES = 100;

/** The seq of the oldest entry in a stream read, or null when it read nothing. */
function oldestSeq(entries: unknown): number | null {
  const ids = Array.isArray(entries)
    ? entries.map((entry: unknown) => (Array.isArray(entry) ? entry[0] : null))
    : entries && typeof entries === "object"
      ? Object.keys(entries)
      : [];
  let oldest: number | null = null;
  for (const id of ids) {
    const match = typeof id === "string" ? /^(\d+)-\d+$/.exec(id) : null;
    const seq = match ? Number(match[1]) : NaN;
    if (Number.isSafeInteger(seq) && (oldest === null || seq < oldest)) oldest = seq;
  }
  return oldest;
}

/**
 * How this chat turn ended: its outcome, its error's message and the cost it reported. Reads its
 * done key, then looks back through the session's stream, a page at a time, for its turn.ended,
 * and stops at its turn.requested, so newer chat turns' events never hide it (turnEndIn). With a
 * done key but no turn.ended found, the outcome alone. Null when the chat turn has not ended.
 */
export async function turnEnding(
  sessionId: string,
  turnId: string,
): Promise<TurnEndedFacts | null> {
  const redis = redisClient();
  const done = await redis.get<string>(chatKeys.done(sessionId, turnId));
  const outcome = TURN_OUTCOMES.find((o) => o === done) ?? null;
  let end = "+";
  for (let page = 0; page < ENDING_PAGES; page += 1) {
    const entries = await redis.xrevrange(chatKeys.events(sessionId), end, "-", ENDING_PAGE);
    const found = turnEndIn(eventsFromEntries(entries), turnId);
    if (found.kind === "ended") return found.ending;
    if (found.kind === "requested") break;
    const oldest = oldestSeq(entries);
    if (oldest === null || oldest <= 1) break;
    end = `${oldest - 1}-0`;
  }
  return outcome ? { outcome } : null;
}
