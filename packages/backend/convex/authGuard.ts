// Limits on signing in and password resets that hold across Convex isolates, kept in the
// authLimits table (docs/plans/board/05-identity-access.md#rate-limits). Better Auth's own
// per-IP limits (auth.ts) cannot be trusted alone: the Convex site URL can be called directly
// with any IP header. These limits are per email, so they hold whatever the IP says.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation, internalQuery } from "./_generated/server";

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
  args: { email: v.string() },
  returns: v.boolean(),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("authLimits")
      .withIndex("by_key", (q) => q.eq("key", `sign-in:${cleanEmail(a.email)}`))
      .unique();
    if (!row) return false;
    return row.count >= SIGN_IN_FAILURES && Date.now() - row.windowStart < SIGN_IN_WINDOW_MS;
  },
});

/** Counts a failed sign-in for an email, or clears the count after a good one. */
export const recordSignIn = internalMutation({
  args: { email: v.string(), ok: v.boolean() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const key = `sign-in:${cleanEmail(a.email)}`;
    const row = await ctx.db
      .query("authLimits")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    const now = Date.now();
    if (a.ok) {
      if (row) await ctx.db.delete(row._id);
      return null;
    }
    if (!row) {
      await ctx.db.insert("authLimits", { key, count: 1, windowStart: now, updatedAt: now });
    } else if (now - row.windowStart >= SIGN_IN_WINDOW_MS) {
      await ctx.db.patch(row._id, { count: 1, windowStart: now, updatedAt: now });
    } else {
      await ctx.db.patch(row._id, { count: row.count + 1, updatedAt: now });
    }
    return null;
  },
});

/**
 * Before a password reset email: the person's name when they may sign in and had no reset
 * email in the last 15 minutes (and starts that wait), or null to send nothing.
 */
export const startPasswordReset = internalMutation({
  args: { email: v.string() },
  returns: v.union(v.null(), v.object({ name: v.string() })),
  handler: async (ctx, a) => {
    const email = cleanEmail(a.email);
    const person = await ctx.db
      .query("people")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    if (!person || person.disabledAt !== undefined) return null;
    const key = `reset:${email}`;
    const row = await ctx.db
      .query("authLimits")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    const now = Date.now();
    if (row && now - row.windowStart < RESET_GAP_MS) return null;
    if (row) await ctx.db.patch(row._id, { count: 1, windowStart: now, updatedAt: now });
    else await ctx.db.insert("authLimits", { key, count: 1, windowStart: now, updatedAt: now });
    return { name: person.name };
  },
});

/** Undoes startPasswordReset's wait when the email could not be sent, so a retry works. */
export const cancelPasswordReset = internalMutation({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("authLimits")
      .withIndex("by_key", (q) => q.eq("key", `reset:${cleanEmail(a.email)}`))
      .unique();
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

/** May this Better Auth user start a session? Not when their person is disabled. */
export const sessionAllowed = internalQuery({
  args: { authUserId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, a) => {
    const person = await ctx.db
      .query("people")
      .withIndex("by_auth_user", (q) => q.eq("authUserId", a.authUserId))
      .unique();
    return person === null || person.disabledAt === undefined;
  },
});

const FORGET_BATCH = 500;

/** Deletes limit rows untouched for a day. Runs daily (crons.ts). */
export const forgetAuthLimits = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query("authLimits")
      .withIndex("by_updated", (q) => q.lt("updatedAt", Date.now() - KEEP_MS))
      .take(FORGET_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === FORGET_BATCH) {
      await ctx.scheduler.runAfter(0, internal.authGuard.forgetAuthLimits, {});
    }
    return null;
  },
});
