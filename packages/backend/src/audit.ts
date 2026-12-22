// The audit log's daily cleanup (lib/audit.ts writes the rows). Rows are kept 365 days.
import * as z from "zod";

import { sql } from "./db/sql";
import { internalMutation, runMutation } from "./functions";

/** How long an audit log row is kept. */
export const AUDIT_KEEP_MS = 365 * 24 * 60 * 60 * 1000;
const FORGET_BATCH = 1000;

/** Deletes up to FORGET_BATCH audit log rows older than 365 days. Returns how many it deleted. */
export const forgetAuditBatch = internalMutation({
  args: {},
  returns: z.number(),
  handler: async (ctx): Promise<number> => {
    const cutoff = Date.now() - AUDIT_KEEP_MS;
    return await ctx.db.exec(
      sql`delete from audit_log where id in (
            select id from audit_log where at < ${cutoff}
            order by at, id limit ${FORGET_BATCH})`,
    );
  },
});

/** Deletes every audit log row older than 365 days, one batch per transaction. Runs daily. */
export async function forgetAuditLog(): Promise<number> {
  let forgotten = 0;
  for (;;) {
    const deleted = await runMutation(forgetAuditBatch, {});
    forgotten += deleted;
    // More left: continue in a fresh transaction.
    if (deleted < FORGET_BATCH) return forgotten;
  }
}
