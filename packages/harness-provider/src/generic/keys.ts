/**
 * The Redis layout of a chat session, shared by the app and the runner. All keys of a session
 * share the hash tag `{<sessionId>}`, so the scripts below can touch several keys at once.
 *
 * - events: a stream. Entry ID `<seq>-0`, one field `e` holding the event JSON without seq.
 * - turn: the running turn's turnId. The app sets it with NX when a message is sent.
 * - beat: `<turnId>:<attempt>`, set by the runner every BEAT_EVERY_MS.
 * - stop: the turnId a person asked to stop.
 * - done:<turnId>: the turn's outcome, set once when the turn ends.
 *
 * This file imports nothing at runtime: the runner runs it as is with Node's type stripping.
 */
import type { HarnessEvent } from "./types.ts";

export const chatKeys = {
  events: (sessionId: string) => `chat:{${sessionId}}:events`,
  turn: (sessionId: string) => `chat:{${sessionId}}:turn`,
  beat: (sessionId: string) => `chat:{${sessionId}}:beat`,
  stop: (sessionId: string) => `chat:{${sessionId}}:stop`,
  done: (sessionId: string, turnId: string) => `chat:{${sessionId}}:done:${turnId}`,
};

export const BEAT_EVERY_MS = 5_000;
export const BEAT_TTL_SECONDS = 30;
export const TURN_LOCK_TTL_SECONDS = 21_600; // 6 h, also the longest a turn may run
export const STOP_TTL_SECONDS = 3_600;
export const DONE_TTL_SECONDS = 86_400;

/** EVAL APPEND_SCRIPT 1 <events key> <event json>... : appends each with ID <last seq + 1>-0, returns the last seq. */
export const APPEND_SCRIPT = `
local last = redis.call('XREVRANGE', KEYS[1], '+', '-', 'COUNT', 1)
local seq = 0
if last[1] then seq = tonumber(string.match(last[1][1], '^(%d+)')) end
for i = 1, #ARGV do
  seq = seq + 1
  redis.call('XADD', KEYS[1], seq .. '-0', 'e', ARGV[i])
end
return seq
`;

/**
 * EVAL FINISH_SCRIPT 4 <events> <done> <turn> <stop> <turn.ended json> <turnId> <outcome>:
 * if <done> exists returns 0 and does nothing; else appends the event, SET <done> <outcome> EX DONE_TTL_SECONDS,
 * DEL <turn> if it equals turnId, DEL <stop> if it equals turnId, returns the seq.
 */
export const FINISH_SCRIPT = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local last = redis.call('XREVRANGE', KEYS[1], '+', '-', 'COUNT', 1)
local seq = 0
if last[1] then seq = tonumber(string.match(last[1][1], '^(%d+)')) end
seq = seq + 1
redis.call('XADD', KEYS[1], seq .. '-0', 'e', ARGV[1])
redis.call('SET', KEYS[2], ARGV[3], 'EX', ${DONE_TTL_SECONDS})
if redis.call('GET', KEYS[3]) == ARGV[2] then redis.call('DEL', KEYS[3]) end
if redis.call('GET', KEYS[4]) == ARGV[2] then redis.call('DEL', KEYS[4]) end
return seq
`;

/**
 * Parses XRANGE/XREVRANGE entries into events, oldest first, setting seq from each entry ID.
 * Accepts the raw form ([[id, [field, value, ...]], ...]) and the form @upstash/redis returns
 * ({ [id]: { e: value } }). A value may be a JSON string or an object that is already parsed.
 * Entries that are not events are skipped.
 */
export function eventsFromEntries(entries: unknown): HarnessEvent[] {
  const pairs: [id: unknown, value: unknown][] = [];
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!Array.isArray(entry) || !Array.isArray(entry[1])) continue;
      const fields: unknown[] = entry[1];
      for (let i = 0; i + 1 < fields.length; i += 2) {
        if (fields[i] === "e") pairs.push([entry[0], fields[i + 1]]);
      }
    }
  } else if (isRecord(entries)) {
    for (const [id, fields] of Object.entries(entries)) {
      if (isRecord(fields) && "e" in fields) pairs.push([id, fields.e]);
    }
  }
  const events: HarnessEvent[] = [];
  for (const [id, value] of pairs) {
    const seq = typeof id === "string" ? seqFromId(id) : undefined;
    const body = parseValue(value);
    if (seq === undefined || !body || typeof body.type !== "string") continue;
    events.push({ ...body, seq } as unknown as HarnessEvent);
  }
  return events.sort((a, b) => a.seq - b.seq);
}

function seqFromId(id: string): number | undefined {
  const match = /^(\d+)-\d+$/.exec(id);
  if (!match) return undefined;
  const seq = Number(match[1]);
  return Number.isSafeInteger(seq) && seq > 0 ? seq : undefined;
}

function parseValue(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return isRecord(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return isRecord(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
