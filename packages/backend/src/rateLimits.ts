// Who is charged for a request, and the 429 answer over a limit (docs/board/api.md#rate-limits).
// The counts live in the runtime's Limiter (src/lib/limiter.ts, with the numbers in LIMITS).
//
// - The HTTP API (src/http.ts) charges each request once, before it routes: the token, keyed by
//   its SHA-256 and never the raw token, and the token's principal across all its tokens. GET is
//   a read; POST and DELETE are writes; a long poll counts once. GET .../search also counts as a
//   search, and POST .../files (an upload start) as an upload, even when the MCP server already
//   charged the tool call. A task batch, and a change to many tasks at once, weighs one write per
//   10 tasks.
// - The MCP server (apps/factory/src/lib/mcp.ts) charges each tool call once, when the tool
//   starts, and marks its calls to the HTTP API as preCharged.
// - The web app's /api/rpc (apps/factory/src/server/rpc.ts) charges the signed-in person, or the
//   client IP without a session. A search and an upload start (UPLOAD_FUNCTIONS) count toward
//   their own limits too. Limits on signed-in people run in shadow mode for now: what they
//   would refuse is logged in the background, never refused or waited for (Proposed).
//
// A refused request counts toward no limit: the token's limits are checked first, its
// principal's only when they pass, and a refusal gives back what the other checks counted. So a
// token over its own limit never uses up its principal's, and the package's in-memory block list
// answers it without Redis or the database.
//
// When the counts cannot be read (Redis down or slow), the request goes through and the failure
// is logged at most once a minute.
import type { Identity } from "./functions";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import type { Bucket, Limiter } from "./lib/limiter";
import type { Token } from "./db/rows";
import { sql } from "./db/sql";
import { getRuntime } from "./runtime";

/** What a request counts as. A search also counts as a read, an upload start also as a write. */
export type Charge = "read" | "write" | "search" | "upload";

/** Signed-in people are counted and logged but never refused, until targeted live updates land. */
export const PEOPLE_IN_SHADOW_MODE = true;

/** Web app functions that also count toward the search limit. */
const SEARCH_FUNCTIONS = new Set(["board.search", "board.searchWithTotal"]);
/** Web app functions that also count toward the upload limit: the upload starts. */
const UPLOAD_FUNCTIONS = new Set(["files.startUpload", "people.startPhoto"]);

const TOKEN_BUCKET = {
  read: "tokenRead",
  write: "tokenWrite",
  search: "tokenSearch",
  upload: "tokenUpload",
} as const satisfies Record<Charge, Bucket>;
const PRINCIPAL_BUCKET = {
  read: "principalRead",
  write: "principalWrite",
  search: "principalSearch",
  upload: "principalUpload",
} as const satisfies Record<Charge, Bucket>;
const PERSON_BUCKET = {
  read: "personRead",
  write: "personWrite",
  search: "personSearch",
  upload: "personUpload",
} as const satisfies Record<Charge, Bucket>;
const NOUN: Record<Charge, string> = {
  read: "reads",
  write: "writes",
  search: "searches",
  upload: "uploads",
};

const MINUTE_MS = 60_000;
/**
 * How long a token's principal, or that a token is unknown or revoked, is remembered. Revoking a
 * token shows within this time; a revoked token never comes back, and a new token's hash was
 * never asked about before it existed.
 */
const PRINCIPAL_TTL_MS = MINUTE_MS;
const PRINCIPAL_CACHE_MAX = 5000;
/** A task batch weighs one write per this many tasks. */
export const TASKS_PER_WRITE = 10;

/** How many writes a batch of count tasks weighs: one per TASKS_PER_WRITE, at least one. */
export function batchWrites(count: number): number {
  return Math.max(1, Math.ceil(count / TASKS_PER_WRITE));
}

/** A 429 rate_limited error that says what was over and when to try again. */
export function rateLimitedError(retryAfter: number, message: string): BoardError {
  return new BoardError({ code: "rate_limited", message, status: 429, retryAfter });
}

const lastFailureLog = new WeakMap<Limiter, number>();

/** Logs that the counts could not be read, at most once a minute. */
function logFailure(limiter: Limiter, error: unknown): void {
  const now = Date.now();
  if (now - (lastFailureLog.get(limiter) ?? -Infinity) >= MINUTE_MS) {
    lastFailureLog.set(limiter, now);
    console.error("Rate limits let requests through: the counts could not be read.", error);
  }
}

/** What one take did: counted and let through, let through uncounted (Redis failed), or refused. */
type Outcome = { ok: true; counted: boolean } | { ok: false; retryAfter: number };

/** Counts one request, or lets it through uncounted when the counts are out of reach. */
async function take(limiter: Limiter, bucket: Bucket, key: string, cost: number): Promise<Outcome> {
  try {
    const taken = await limiter.take(bucket, key, cost);
    return taken.ok ? { ok: true, counted: true } : taken;
  } catch (error) {
    logFailure(limiter, error);
    return { ok: true, counted: false };
  }
}

/** One count to take: the bucket, its key, and who and what the refusal message names. */
type Check = { bucket: Bucket; key: string; who: string; what: string };

/** Gives back, in the background, what these checks counted for a request that was refused. */
function refundAll(limiter: Limiter, checks: Check[], cost: number): void {
  const { waitUntil } = getRuntime();
  for (const check of checks) {
    waitUntil(
      limiter.refund(check.bucket, check.key, cost).catch((error: unknown) => {
        logFailure(limiter, error);
      }),
    );
  }
}

/**
 * Takes every check at once. When one refuses, gives back what the others counted and returns
 * the refusal with the longest wait; otherwise returns the checks that counted, to give back if
 * a later step refuses.
 */
async function takeAll(
  limiter: Limiter,
  checks: Check[],
  cost = 1,
): Promise<{ refused: BoardError } | { counted: Check[] }> {
  const outcomes = await Promise.all(checks.map((c) => take(limiter, c.bucket, c.key, cost)));
  const counted: Check[] = [];
  let worst: { check: Check; retryAfter: number } | null = null;
  for (const [i, outcome] of outcomes.entries()) {
    const check = checks[i]!;
    if (outcome.ok) {
      if (outcome.counted) counted.push(check);
    } else if (!worst || outcome.retryAfter > worst.retryAfter) {
      worst = { check, retryAfter: outcome.retryAfter };
    }
  }
  if (!worst) return { counted };
  refundAll(limiter, counted, cost);
  const { check, retryAfter } = worst;
  return {
    refused: rateLimitedError(
      retryAfter,
      `Too many requests for ${check.who}: ${limiter.limits[check.bucket]} ${check.what} a minute. ` +
        `Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`,
    ),
  };
}

type Remembered = { principal: string | null; at: number };
/** Per database: live tokens, and unknown or revoked ones apart, so made-up tokens never push real ones out. */
const principals = new WeakMap<
  object,
  { live: Map<string, Remembered>; dead: Map<string, Remembered> }
>();

function remember(cache: Map<string, Remembered>, hash: string, entry: Remembered): void {
  cache.delete(hash);
  if (cache.size >= PRINCIPAL_CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(hash, entry);
}

/**
 * The principal bucket's key of a live token by its hash (its principal, or task:<run> for a
 * task run's token), or null for an unknown or revoked token.
 */
async function principalOf(hash: string): Promise<string | null> {
  const { database } = getRuntime();
  let caches = principals.get(database);
  if (!caches) principals.set(database, (caches = { live: new Map(), dead: new Map() }));
  const now = Date.now();
  for (const cache of [caches.live, caches.dead]) {
    const remembered = cache.get(hash);
    if (remembered && now - remembered.at < PRINCIPAL_TTL_MS) return remembered.principal;
  }
  const row = await database.read((db) =>
    db.maybe<Pick<Token, "principal" | "revokedAt" | "kind" | "runId">>(
      sql`select principal, revoked_at, kind, run_id from tokens where hash = ${hash}`,
    ),
  );
  // A task run's token has a bucket of its own, so a busy run never uses up its sender's
  // allowance (D150).
  const principal =
    row && row.revokedAt === null
      ? row.kind === "task" && row.runId
        ? `task:${row.runId}`
        : row.principal
      : null;
  remember(principal ? caches.live : caches.dead, hash, { principal, at: now });
  (principal ? caches.dead : caches.live).delete(hash);
  return principal;
}

/**
 * Charges one request made with an API token (HTTP API or MCP) to the token, then, when the
 * token's limits pass, to its principal. cost is how many requests it weighs (a task batch
 * weighs more than one). The 429 error when a limit is over, or null. An unknown or revoked
 * token is charged on its hash alone.
 */
export async function chargeToken(
  token: string,
  charges: Charge[],
  cost = 1,
): Promise<BoardError | null> {
  const { limiter } = getRuntime();
  const hash = sha256Hex(token);
  const byToken = await takeAll(
    limiter,
    charges.map((charge) => ({
      bucket: TOKEN_BUCKET[charge],
      key: hash,
      who: "this token",
      what: NOUN[charge],
    })),
    cost,
  );
  if ("refused" in byToken) return byToken.refused;
  const principal = await principalOf(hash);
  if (!principal) return null;
  const byPrincipal = await takeAll(
    limiter,
    charges.map((charge) => ({
      bucket: PRINCIPAL_BUCKET[charge],
      key: principal,
      who: `${principal} across its tokens`,
      what: NOUN[charge],
    })),
    cost,
  );
  if (!("refused" in byPrincipal)) return null;
  refundAll(limiter, byToken.counted, cost);
  return byPrincipal.refused;
}

const lastShadowLog = new WeakMap<Limiter, Map<string, number>>();

/** Charges a signed-in person in shadow mode, and logs what would be refused once a minute. */
async function chargeInShadow(limiter: Limiter, key: string, name: string, checks: Check[]) {
  const taken = await takeAll(limiter, checks);
  if (!("refused" in taken)) return;
  let logged = lastShadowLog.get(limiter);
  if (!logged) lastShadowLog.set(limiter, (logged = new Map()));
  const now = Date.now();
  if (now - (logged.get(key) ?? -Infinity) >= MINUTE_MS) {
    if (logged.size >= PRINCIPAL_CACHE_MAX) logged.clear();
    logged.set(key, now);
    console.warn(
      `Rate limit (shadow mode, not refused): ${name} for ${key}.`,
      taken.refused.message,
    );
  }
}

/**
 * Charges one /api/rpc call: to the signed-in person, or to the client IP without a session.
 * kind is read for a query and write for a mutation or action; name is the function's name.
 * Returns the 429 error when a limit is over, or null. While PEOPLE_IN_SHADOW_MODE is on, a
 * signed-in person's charge runs in the background (waitUntil), so the call never waits for it,
 * and what it would refuse is logged at most once a minute per person.
 */
export async function chargeViewer(input: {
  identity: Identity;
  ip: string | null;
  kind: "read" | "write";
  name: string;
}): Promise<BoardError | null> {
  const { limiter, waitUntil } = getRuntime();
  if (!input.identity) {
    const taken = await takeAll(limiter, [
      { bucket: "anonymous", key: input.ip ?? "unknown", who: "this address", what: "requests" },
    ]);
    return "refused" in taken ? taken.refused : null;
  }
  const key = input.identity.subject;
  const charges: Charge[] = [input.kind];
  if (SEARCH_FUNCTIONS.has(input.name)) charges.push("search");
  if (UPLOAD_FUNCTIONS.has(input.name)) charges.push("upload");
  const checks = charges.map((charge) => ({
    bucket: PERSON_BUCKET[charge],
    key,
    who: "you",
    what: NOUN[charge],
  }));
  if (PEOPLE_IN_SHADOW_MODE) {
    waitUntil(chargeInShadow(limiter, key, input.name, checks));
    return null;
  }
  const taken = await takeAll(limiter, checks);
  return "refused" in taken ? taken.refused : null;
}
