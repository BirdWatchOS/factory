// Limits on signing in and password resets that hold across server instances, kept in the
// auth_limits table (docs/plans/board/05-identity-access.md#rate-limits). Better Auth's own
// per-IP limits (auth.ts) cannot be trusted alone: one caller can send requests from many
// addresses. These limits are per email, so they hold whatever the IP says.
import * as z from "zod";

import type { AuthLimit, Person } from "./db/rows";
import { sql } from "./db/sql";
import { internalMutation, internalQuery, runMutation } from "./functions";

/** Failed password sign-ins an email gets per window before sign-in waits for the window. */
export const SIGN_IN_FAILURES = 10;
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** At most one password reset email per person in this time. */
export const RESET_GAP_MS = 15 * 60 * 1000;
/** Rows untouched this long are deleted by the daily cleanup. */
const KEEP_MS = 24 * 60 * 60 * 1000;

function cleanEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, 254);
}

/** Is password sign-in for this email paused after too many failures? */
export const signInBlocked = internalQuery({
  args: { email: z.string() },
  returns: z.boolean(),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<AuthLimit>(
      sql`select * from auth_limits where key = ${`sign-in:${cleanEmail(a.email)}`}`,
    );
    if (!row) return false;
    return row.count >= SIGN_IN_FAILURES && Date.now() - row.windowStart < SIGN_IN_WINDOW_MS;
  },
});

/** Counts a failed sign-in for an email, or clears the count after a good one. */
export const recordSignIn = internalMutation({
  args: { email: z.string(), ok: z.boolean() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const key = `sign-in:${cleanEmail(a.email)}`;
    const row = await ctx.db.maybe<AuthLimit>(sql`select * from auth_limits where key = ${key}`);
    const now = Date.now();
    if (a.ok) {
      if (row) await ctx.db.delete("auth_limits", row.id);
      return null;
    }
    if (!row) {
      await ctx.db.insert("auth_limits", { key, count: 1, windowStart: now, updatedAt: now });
    } else if (now - row.windowStart >= SIGN_IN_WINDOW_MS) {
      await ctx.db.patch("auth_limits", row.id, { count: 1, windowStart: now, updatedAt: now });
    } else {
      await ctx.db.patch("auth_limits", row.id, { count: row.count + 1, updatedAt: now });
    }
    return null;
  },
});

/**
 * Before a password reset email: the person's name when they may sign in and had no reset
 * email in the last 15 minutes (and starts that wait), or null to send nothing.
 */
export const startPasswordReset = internalMutation({
  args: { email: z.string() },
  returns: z.union([z.null(), z.strictObject({ name: z.string() })]),
  handler: async (ctx, a) => {
    const email = cleanEmail(a.email);
    const person = await ctx.db.maybe<Person>(sql`select * from people where email = ${email}`);
    if (!person || person.disabledAt !== null) return null;
    const key = `reset:${email}`;
    const row = await ctx.db.maybe<AuthLimit>(sql`select * from auth_limits where key = ${key}`);
    const now = Date.now();
    if (row && now - row.windowStart < RESET_GAP_MS) return null;
    if (row) {
      await ctx.db.patch("auth_limits", row.id, { count: 1, windowStart: now, updatedAt: now });
    } else {
      await ctx.db.insert("auth_limits", { key, count: 1, windowStart: now, updatedAt: now });
    }
    return { name: person.name };
  },
});

/** Undoes startPasswordReset's wait when the email could not be sent, so a retry works. */
export const cancelPasswordReset = internalMutation({
  args: { email: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    await ctx.db.exec(sql`delete from auth_limits where key = ${`reset:${cleanEmail(a.email)}`}`);
    return null;
  },
});

/** May this Better Auth user start a session? Not when their person is disabled. */
export const sessionAllowed = internalQuery({
  args: { authUserId: z.string() },
  returns: z.boolean(),
  handler: async (ctx, a) => {
    const person = await ctx.db.maybe<Pick<Person, "disabledAt">>(
      sql`select disabled_at from people where auth_user_id = ${a.authUserId}`,
    );
    return person === null || person.disabledAt === null;
  },
});

const FORGET_BATCH = 500;

/** Deletes up to FORGET_BATCH limit rows untouched for a day. Returns how many it deleted. */
export const forgetAuthLimitBatch = internalMutation({
  args: {},
  returns: z.number(),
  handler: async (ctx): Promise<number> => {
    const cutoff = Date.now() - KEEP_MS;
    return await ctx.db.exec(
      sql`delete from auth_limits where id in (
            select id from auth_limits where updated_at < ${cutoff}
            order by updated_at, id limit ${FORGET_BATCH})`,
    );
  },
});

/** Deletes limit rows untouched for a day, one batch per transaction. Runs daily (jobs.ts). */
export async function forgetAuthLimits(): Promise<number> {
  let forgotten = 0;
  for (;;) {
    const deleted = await runMutation(forgetAuthLimitBatch, {});
    forgotten += deleted;
    // More left: continue in a fresh transaction.
    if (deleted < FORGET_BATCH) return forgotten;
  }
}
