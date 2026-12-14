/**
 * The runner's event writer: one ordered queue that appends events to the session's Redis
 * stream with APPEND_SCRIPT. Events queued while a write is in flight go out together in the
 * next write, in order. A failed write is tried again 3 times with backoff; a batch that still
 * fails is logged with its size, never dropped silently. Secrets are redacted from every event.
 */
import { APPEND_SCRIPT, chatKeys } from "../generic/keys.ts";
import type { HarnessEventBody } from "../generic/types.ts";
import type { RedisClient } from "./redis.ts";

/** Waits before each retry. */
export const RETRY_DELAYS_MS = [500, 1_500, 4_000];
const MAX_BATCH_EVENTS = 100;
const MAX_BATCH_CHARS = 256_000;

export interface EventWriter {
  /** Queues an event. It is stamped with v, at and sessionId now. */
  append(body: HarnessEventBody): void;
  /** Resolves once every queued event is written or logged as lost. */
  flush(): Promise<void>;
}

export interface EventWriterOptions {
  redis: RedisClient;
  sessionId: string;
  log(line: string): void;
  /** Values replaced with "[redacted]" in every event, see redact(). */
  secrets?: readonly string[];
  retryDelaysMs?: readonly number[];
  now?: () => Date;
}

/** The JSON stored for an event: the event without seq, with each secret in its strings redacted. */
export function eventJson(
  sessionId: string,
  body: HarnessEventBody,
  at: Date,
  secrets: readonly string[] = [],
): string {
  // Redacting each string before it is escaped also catches a secret that JSON would escape.
  return JSON.stringify({ v: 1, at: at.toISOString(), sessionId, ...body }, (_key, value) =>
    typeof value === "string" ? redact(value, secrets) : value,
  );
}

const REDACTED = "[redacted]";
/** The shortest start of a secret that redact() hides at the end of a text. */
const MIN_SECRET_PREFIX = 8;

/**
 * Replaces each secret in text with "[redacted]", longest first. A text that ends with the first
 * MIN_SECRET_PREFIX or more characters of a secret has that end replaced too, because previews
 * are cut at a size limit and the cut can fall inside a secret.
 */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    if (!secret) continue;
    out = out.split(secret).join(REDACTED);
    for (let size = secret.length - 1; size >= MIN_SECRET_PREFIX; size -= 1) {
      if (out.endsWith(secret.slice(0, size))) {
        out = out.slice(0, out.length - size) + REDACTED;
        break;
      }
    }
  }
  return out;
}

export function createEventWriter(options: EventWriterOptions): EventWriter {
  const { redis, sessionId, log } = options;
  const secrets = options.secrets ?? [];
  const key = chatKeys.events(sessionId);
  const now = options.now ?? (() => new Date());
  const delays = options.retryDelaysMs ?? RETRY_DELAYS_MS;
  const queue: string[] = [];
  let draining: Promise<void> | undefined;

  async function drain(): Promise<void> {
    while (queue.length > 0) {
      const batch = takeBatch(queue);
      try {
        await withRetry(
          () => redis.command(["EVAL", APPEND_SCRIPT, 1, key, ...batch]),
          delays,
          (error, attempt) => log(`event write failed (try ${attempt}): ${describe(error)}`),
        );
      } catch (error) {
        log(`lost ${batch.length} event(s) after ${delays.length + 1} tries: ${describe(error)}`);
      }
    }
  }

  function start(): void {
    if (draining) return;
    draining = drain().finally(() => {
      draining = undefined;
      // An event queued after the drain loop ended and before this ran starts the next drain.
      if (queue.length > 0) start();
    });
  }

  return {
    append(body) {
      queue.push(eventJson(sessionId, body, now(), secrets));
      start();
    },
    async flush() {
      // One drain can hand over to the next, so wait until none is running.
      for (let current = draining; current; current = draining) await current;
    },
  };
}

function takeBatch(queue: string[]): string[] {
  let count = 0;
  let chars = 0;
  while (count < queue.length && count < MAX_BATCH_EVENTS) {
    const size = queue[count]!.length;
    if (count > 0 && chars + size > MAX_BATCH_CHARS) break;
    chars += size;
    count += 1;
  }
  return queue.splice(0, count);
}

/** Runs fn, and runs it again after each delay while it throws. Throws the last error. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  delaysMs: readonly number[],
  onError?: (error: unknown, attempt: number) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      onError?.(error, attempt);
      const delay = delaysMs[attempt - 1];
      if (delay === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : "unknown error";
}
