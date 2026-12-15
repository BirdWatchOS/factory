// Timed jobs, run by src/jobs.ts. expireLapsedClaims runs every minute and expires every claim
// whose lease has ended; readers already show a lapsed claim as ready (taskView), so a late sweep
// changes nothing they see. forgetIdempotencyKeys runs daily and deletes idempotency keys older
// than 7 days.
import * as z from "zod";

import { sql } from "./db/sql";
import { internalMutation, internalQuery, runMutation, runQuery } from "./functions";
import { lockBoardById, SystemWrite } from "./lib/board";
import { expireIfLapsed } from "./lib/tasks";

const lapsedClaimV = z.object({ boardId: z.string(), n: z.number(), epoch: z.number() });

/** Every claimed task whose lease ended at or before now, oldest lease first. */
export const lapsedClaims = internalQuery({
  args: { now: z.number() },
  returns: z.array(lapsedClaimV),
  handler: async (ctx, args): Promise<Array<z.infer<typeof lapsedClaimV>>> =>
    await ctx.db.many<z.infer<typeof lapsedClaimV>>(
      sql`select board_id, n, epoch from tasks
          where state = 'claimed' and (claim ->> 'until')::bigint <= ${args.now}
          order by (claim ->> 'until')::bigint, board_id, n`,
    ),
});

/** Expires lapsed claims on one board in one write. Returns how many it expired. */
export const expireClaims = internalMutation({
  // A board write (lib/functions.ts boardMutation): read committed behind the board's lock.
  isolation: "read committed",
  args: {
    boardId: z.string(),
    claims: z.array(z.object({ n: z.number(), epoch: z.number() })),
  },
  returns: z.number(),
  handler: async (ctx, args): Promise<number> => {
    const board = await lockBoardById(ctx.db, args.boardId);
    if (!board) return 0;
    const w = new SystemWrite(ctx, board);
    let expired = 0;
    for (const { n, epoch } of args.claims) {
      // An expiry appends one task.expired event; a claim renewed or ended since is left alone.
      const seq = w.peekSeq();
      await expireIfLapsed(w, n, epoch);
      if (w.peekSeq() !== seq) expired++;
    }
    await w.commit();
    return expired;
  },
});

/**
 * Expires every lapsed claim on every board: one write per board, so a board that fails does
 * not hold back the others. Returns how many claims it expired.
 */
export async function expireLapsedClaims(): Promise<number> {
  const lapsed = await runQuery(lapsedClaims, { now: Date.now() });
  const byBoard = new Map<string, Array<{ n: number; epoch: number }>>();
  for (const { boardId, n, epoch } of lapsed) {
    const claims = byBoard.get(boardId) ?? [];
    claims.push({ n, epoch });
    byBoard.set(boardId, claims);
  }
  let expired = 0;
  const errors: unknown[] = [];
  for (const [boardId, claims] of byBoard) {
    try {
      expired += await runMutation(expireClaims, { boardId, claims });
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `Expiring claims failed on ${errors.length} board(s).`);
  }
  return expired;
}

const IDEMPOTENCY_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const FORGET_BATCH = 500;

/** Deletes up to FORGET_BATCH idempotency keys older than 7 days. Returns how many it deleted. */
export const forgetIdempotencyBatch = internalMutation({
  args: {},
  returns: z.number(),
  handler: async (ctx): Promise<number> => {
    const cutoff = Date.now() - IDEMPOTENCY_KEEP_MS;
    return await ctx.db.exec(
      sql`delete from idempotency where id in (
            select id from idempotency where created_at < ${cutoff}
            order by created_at, id limit ${FORGET_BATCH})`,
    );
  },
});

/** Deletes every idempotency key older than 7 days, one batch per transaction. */
export async function forgetIdempotencyKeys(): Promise<number> {
  let forgotten = 0;
  for (;;) {
    const deleted = await runMutation(forgetIdempotencyBatch, {});
    forgotten += deleted;
    // More left: continue in a fresh transaction.
    if (deleted < FORGET_BATCH) return forgotten;
  }
}
