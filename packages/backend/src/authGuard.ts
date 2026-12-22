// Limits on signing in and password resets that hold across server instances, kept in the
// auth_limits table (docs/plans/board/05-identity-access.md#rate-limits). Better Auth's own
// per-IP limits (auth.ts) cannot be trusted alone: one caller can send requests from many
// addresses. These limits are per email, so they hold whatever the IP says.
// Sign-ins, failed sign-ins of known people and password resets go in the audit log too
// (lib/audit.ts).
import * as z from "zod";

import type { AuthLimit, Person } from "./db/rows";
import { type Db, sql } from "./db/sql";
import { internalMutation, internalQuery, runMutation } from "./functions";
import { audit } from "./lib/audit";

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

async function handleByEmail(db: Db, email: string): Promise<string | null> {
  const person = await db.maybe<Pick<Person, "handle">>(
    sql`select handle from people where email = ${email}`,
  );
  return person?.handle ?? null;
}

/**
 * Counts a failed sign-in for an email, or clears the count after a good one. With audit, it
 * also records the sign-in in the audit log: auth.signed_in, or auth.sign_in_failed with its
 * reason (a wrong password, or a disabled person) and whether this failure paused sign-in for
 * the email. An email that belongs to no person is never recorded.
 */
export const recordSignIn = internalMutation({
  args: {
    email: z.string(),
    ok: z.boolean(),
    reason: z.enum(["wrong_password", "disabled"]).optional(),
    audit: z.boolean().optional(),
  },
  returns: z.null(),
  handler: async (ctx, a) => {
    const email = cleanEmail(a.email);
    const key = `sign-in:${email}`;
    const row = await ctx.db.maybe<AuthLimit>(sql`select * from auth_limits where key = ${key}`);
    const now = Date.now();
    const handle = a.audit ? await handleByEmail(ctx.db, email) : null;
    if (a.ok) {
      if (row) await ctx.db.delete("auth_limits", row.id);
      if (handle) {
        await audit(ctx, {
          actor: `user:${handle}`,
          action: "auth.signed_in",
          target: `user:${handle}`,
          details: { method: "password" },
        });
      }
      return null;
    }
    let count = 1;
    if (!row) {
      await ctx.db.insert("auth_limits", { key, count, windowStart: now, updatedAt: now });
    } else if (now - row.windowStart >= SIGN_IN_WINDOW_MS) {
      await ctx.db.patch("auth_limits", row.id, { count, windowStart: now, updatedAt: now });
    } else {
      count = row.count + 1;
      await ctx.db.patch("auth_limits", row.id, { count, updatedAt: now });
    }
    if (handle) {
      await audit(ctx, {
        actor: "anonymous",
        action: "auth.sign_in_failed",
        target: `user:${handle}`,
        details: { reason: a.reason ?? "wrong_password", locked: count === SIGN_IN_FAILURES },
      });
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
    await audit(ctx, {
      actor: "anonymous",
      action: "auth.password_reset_requested",
      target: `user:${person.handle}`,
    });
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

/**
 * Records a password change or reset in the audit log, for the person with this Better Auth
 * user. Better Auth has already saved it in its own transaction (auth.ts). Nothing is written
 * when no person has the user.
 */
export const auditAuthEvent = internalMutation({
  args: {
    action: z.enum(["auth.password_changed", "auth.password_reset"]),
    authUserId: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  },
  returns: z.null(),
  handler: async (ctx, a) => {
    const person = await ctx.db.maybe<Pick<Person, "handle">>(
      sql`select handle from people where auth_user_id = ${a.authUserId}`,
    );
    if (!person) return null;
    await audit(ctx, {
      actor: `user:${person.handle}`,
      action: a.action,
      target: `user:${person.handle}`,
      ...(a.details ? { details: a.details } : {}),
    });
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
