// Timed jobs, run by src/jobs.ts. forgetIdempotencyKeys runs daily and deletes idempotency keys
// older than 7 days.
import * as z from "zod";

import { sql } from "./db/sql";
import { internalMutation, runMutation } from "./functions";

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
