// The counters behind the board's rate limits (src/rateLimits.ts says who is charged and when):
// a sliding window of 60 seconds per bucket and key, kept in Upstash Redis so every server
// instance sees the same counts. The runtime holds one Limiter per server process
// (src/runtime.ts), so the package's in-memory block list turns a flooding key away without
// asking Redis. Tests use an exact in-memory limiter (src/test/setup.ts).
import { Ratelimit } from "@upstash/ratelimit";
import type { Redis } from "@upstash/redis";

/**
 * Requests a minute per bucket. Constants in code, the same on every deployment (Proposed). The
 * token numbers are the plan's (docs/plans/board/12-completeness.md); the others are proposed.
 */
export const LIMITS = {
  /** Per API token, keyed by the token's SHA-256. */
  tokenRead: 600,
  tokenWrite: 120,
  tokenSearch: 60,
  /** Claim renewals per token: their own limit, so a busy writer never loses a claim. */
  tokenRenew: 600,
  /** Per principal (user:<handle> or service:<name>), across all its tokens. */
  principalRead: 1200,
  principalWrite: 240,
  principalSearch: 120,
  /** Per signed-in person in the web app (/api/rpc), keyed by their sign-in account. */
  personRead: 3000,
  personWrite: 600,
  personSearch: 240,
  /** Per client IP, for /api/rpc calls without a session. */
  anonymous: 300,
} as const;

export type Bucket = keyof typeof LIMITS;
export type Limits = Record<Bucket, number>;

/** The answer to one request: let it through, or refuse it for retryAfter seconds. */
export type Taken = { ok: true } | { ok: false; retryAfter: number };

export interface Limiter {
  /** Requests a minute per bucket. */
  readonly limits: Limits;
  /** Counts one request for key in bucket. Throws when the counts cannot be read in time. */
  take(bucket: Bucket, key: string): Promise<Taken>;
}

/** How long the Redis check may take before the request goes through unchecked. */
const TIMEOUT_MS = 500;

/** The Redis key prefix for one bucket. The namespace is the host of SITE_URL. */
export function rateLimitPrefix(namespace: string, bucket: Bucket): string {
  return `factory:rl:${namespace}:${bucket}`;
}

/** Whole seconds until reset (ms since 1970), at least 1 and at most 60. */
export function secondsUntil(reset: number, now: number): number {
  return Math.min(60, Math.max(1, Math.ceil((reset - now) / 1000)));
}

/** What the limiter needs from @upstash/ratelimit, so tests can stand in for it. */
export interface RatelimitLike {
  limit(key: string): Promise<{
    success: boolean;
    reset: number;
    pending: Promise<unknown>;
    reason?: string;
  }>;
}

/**
 * A Limiter over one ratelimiter per bucket. A check that timed out throws, so the caller lets
 * the request through and logs it. Background work the package hands back goes to waitUntil.
 */
export function ratelimitLimiter(
  limits: Limits,
  forBucket: (bucket: Bucket) => RatelimitLike,
  waitUntil: (work: Promise<unknown>) => void,
): Limiter {
  return {
    limits,
    take: async (bucket, key) => {
      const result = await forBucket(bucket).limit(key);
      waitUntil(result.pending);
      if (result.reason === "timeout") {
        throw new Error(`The rate limit check for ${bucket} took over ${TIMEOUT_MS} ms.`);
      }
      return result.success
        ? { ok: true }
        : { ok: false, retryAfter: secondsUntil(result.reset, Date.now()) };
    },
  };
}

/** Limits counted in Upstash Redis, one ratelimiter per bucket, made on first use. */
export function upstashLimiter(
  redis: Redis,
  namespace: string,
  waitUntil: (work: Promise<unknown>) => void,
): Limiter {
  const made = new Map<Bucket, Ratelimit>();
  const forBucket = (bucket: Bucket): Ratelimit => {
    let limiter = made.get(bucket);
    if (!limiter) {
      limiter = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(LIMITS[bucket], "60 s"),
        prefix: rateLimitPrefix(namespace, bucket),
        ephemeralCache: new Map(),
        timeout: TIMEOUT_MS,
        analytics: false,
        enableTelemetry: false,
      });
      made.set(bucket, limiter);
    }
    return limiter;
  };
  return ratelimitLimiter(LIMITS, forBucket, waitUntil);
}

/** Lets every request through: for a server without Redis (a local run). */
export function openLimiter(): Limiter {
  return { limits: LIMITS, take: async () => ({ ok: true }) };
}
