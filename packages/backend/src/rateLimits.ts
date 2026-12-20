// Who is charged for a request, and the 429 answer over a limit (docs/board/api.md#rate-limits).
// The counts live in the runtime's Limiter (src/lib/limiter.ts, with the numbers in LIMITS).
//
// - The HTTP API (src/http.ts) charges each request once, before it routes: the token, keyed by
//   its SHA-256 and never the raw token, and the token's principal across all its tokens. GET is
//   a read; POST and DELETE are writes; a long poll counts once. GET .../search also counts as a
//   search. Claim renewals count only toward their own limit.
// - The MCP server (apps/factory/src/lib/mcp.ts) charges each tool call once, when the tool
//   starts, and marks its calls to the HTTP API as preCharged.
// - The web app's /api/rpc (apps/factory/src/server/rpc.ts) charges the signed-in person, or the
//   client IP without a session. Limits on signed-in people run in shadow mode for now: what they
//   would refuse is logged, never refused (Proposed).
//
// When the counts cannot be read (Redis down or slow), the request goes through and the failure
// is logged at most once a minute.
import type { Identity } from "./functions";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import type { Bucket, Limiter, Taken } from "./lib/limiter";
import type { Token } from "./db/rows";
import { sql } from "./db/sql";
import { getRuntime } from "./runtime";

/** What a request counts as. A search also counts as a read; a renewal counts only as itself. */
export type Charge = "read" | "write" | "search" | "renew";

/** Signed-in people are counted and logged but never refused, until targeted live updates land. */
export const PEOPLE_IN_SHADOW_MODE = true;

/** Web app functions that also count toward the search limit. */
const SEARCH_FUNCTIONS = new Set(["board.search"]);

const TOKEN_BUCKET = {
  read: "tokenRead",
  write: "tokenWrite",
  search: "tokenSearch",
  renew: "tokenRenew",
} as const satisfies Record<Charge, Bucket>;
const PRINCIPAL_BUCKET = {
  read: "principalRead",
  write: "principalWrite",
  search: "principalSearch",
  renew: null,
} as const satisfies Record<Charge, Bucket | null>;
const PERSON_BUCKET = {
  read: "personRead",
  write: "personWrite",
  search: "personSearch",
  renew: "personWrite",
} as const satisfies Record<Charge, Bucket>;
const NOUN: Record<Charge, string> = {
  read: "reads",
  write: "writes",
  search: "searches",
  renew: "claim renewals",
};

const MINUTE_MS = 60_000;
/** How long a token's principal is remembered. Revoking a token shows within this time. */
const PRINCIPAL_TTL_MS = MINUTE_MS;
const PRINCIPAL_CACHE_MAX = 5000;

/** A 429 rate_limited error that says what was over and when to try again. */
export function rateLimitedError(retryAfter: number, message: string): BoardError {
  return new BoardError({ code: "rate_limited", message, status: 429, retryAfter });
}

const lastFailureLog = new WeakMap<Limiter, number>();

/** Counts one request, or lets it through (logged once a minute) when the counts are out of reach. */
async function take(limiter: Limiter, bucket: Bucket, key: string): Promise<Taken> {
  try {
    return await limiter.take(bucket, key);
  } catch (error) {
    const now = Date.now();
    if (now - (lastFailureLog.get(limiter) ?? -Infinity) >= MINUTE_MS) {
      lastFailureLog.set(limiter, now);
      console.error("Rate limits let requests through: the counts could not be read.", error);
    }
    return { ok: true };
  }
}

type Remembered = { principal: string | null; at: number };
const principals = new WeakMap<object, Map<string, Remembered>>();

/** The principal of a live token by its hash, or null for an unknown or revoked token. */
async function principalOf(hash: string): Promise<string | null> {
  const { database } = getRuntime();
  let cache = principals.get(database);
  if (!cache) principals.set(database, (cache = new Map()));
  const now = Date.now();
  const remembered = cache.get(hash);
  if (remembered && now - remembered.at < PRINCIPAL_TTL_MS) return remembered.principal;
  const row = await database.read((db) =>
    db.maybe<Pick<Token, "principal" | "revokedAt">>(
      sql`select principal, revoked_at from tokens where hash = ${hash}`,
    ),
  );
  const principal = row && row.revokedAt === null ? row.principal : null;
  cache.delete(hash);
  // Made-up tokens are not remembered, so they never push real ones out.
  if (principal) {
    if (cache.size >= PRINCIPAL_CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(hash, { principal, at: now });
  }
  return principal;
}

/** One count to take: the bucket, its key, and who and what the refusal message names. */
type Check = { bucket: Bucket; key: string; who: string; what: string };

/** Takes every check at once. The refusal with the longest wait, or null when all passed. */
async function takeAll(limiter: Limiter, checks: Check[]): Promise<BoardError | null> {
  const results = await Promise.all(checks.map((c) => take(limiter, c.bucket, c.key)));
  let worst: { check: Check; retryAfter: number } | null = null;
  for (const [i, result] of results.entries()) {
    if (!result.ok && (!worst || result.retryAfter > worst.retryAfter)) {
      worst = { check: checks[i]!, retryAfter: result.retryAfter };
    }
  }
  if (!worst) return null;
  const { check, retryAfter } = worst;
  return rateLimitedError(
    retryAfter,
    `Too many requests for ${check.who}: ${limiter.limits[check.bucket]} ${check.what} a minute. ` +
      `Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`,
  );
}

/**
 * Charges one request made with an API token (HTTP API or MCP) to the token and its principal.
 * The 429 error when a limit is over, or null. An unknown token is charged on its hash alone.
 */
export async function chargeToken(token: string, ...charges: Charge[]): Promise<BoardError | null> {
  const { limiter } = getRuntime();
  const hash = sha256Hex(token);
  const principal = await principalOf(hash);
  const checks: Check[] = [];
  for (const charge of charges) {
    const what = NOUN[charge];
    checks.push({ bucket: TOKEN_BUCKET[charge], key: hash, who: "this token", what });
    const bucket = PRINCIPAL_BUCKET[charge];
    if (principal && bucket) {
      checks.push({ bucket, key: principal, who: `${principal} across its tokens`, what });
    }
  }
  return await takeAll(limiter, checks);
}

const lastShadowLog = new WeakMap<Limiter, Map<string, number>>();

/**
 * Charges one /api/rpc call: to the signed-in person, or to the client IP without a session.
 * kind is read for a query and write for a mutation or action; name is the function's name.
 * Returns the 429 error when a limit is over, or null. Signed-in people are never refused while
 * PEOPLE_IN_SHADOW_MODE is on: their refusals are logged, at most once a minute per person.
 */
export async function chargeViewer(input: {
  identity: Identity;
  ip: string | null;
  kind: "read" | "write";
  name: string;
}): Promise<BoardError | null> {
  const { limiter } = getRuntime();
  if (!input.identity) {
    return await takeAll(limiter, [
      { bucket: "anonymous", key: input.ip ?? "unknown", who: "this address", what: "requests" },
    ]);
  }
  const key = input.identity.subject;
  const charges: Charge[] = SEARCH_FUNCTIONS.has(input.name)
    ? [input.kind, "search"]
    : [input.kind];
  const refused = await takeAll(
    limiter,
    charges.map((charge) => ({
      bucket: PERSON_BUCKET[charge],
      key,
      who: "you",
      what: NOUN[charge],
    })),
  );
  if (!refused || !PEOPLE_IN_SHADOW_MODE) return refused;
  let logged = lastShadowLog.get(limiter);
  if (!logged) lastShadowLog.set(limiter, (logged = new Map()));
  const now = Date.now();
  if (now - (logged.get(key) ?? -Infinity) >= MINUTE_MS) {
    if (logged.size >= PRINCIPAL_CACHE_MAX) logged.clear();
    logged.set(key, now);
    console.warn(
      `Rate limit (shadow mode, not refused): ${input.name} for ${key}.`,
      refused.message,
    );
  }
  return null;
}
