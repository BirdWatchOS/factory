// Email invitations (docs/plans/board/05-identity-access.md#invitations). An owner invites an
// email from Settings (people.invite); the person opens /invite/<token>, picks a name and a
// password, and gets an account with the invite's role. Only the token's SHA-256 is stored,
// a token works once, and it stops working when it expires (7 days) or is revoked.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import type { GenericDatabaseReader } from "convex/server";
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { DataModel, Doc } from "./_generated/dataModel";
import { action, internalMutation, internalQuery, query } from "./_generated/server";
import { createAuth } from "./auth";
import { viewerPerson } from "./lib/caller";
import { INVITE_TTL_MS } from "./lib/email";
import { fail } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { checkPassword, insertPersonRow, personName } from "./lib/people";

const role = v.union(v.literal("owner"), v.literal("member"));
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type InviteStatus = "valid" | "expired" | "used" | "revoked";

/** A new invite token: 32 random bytes as 43 base64url characters. */
export function newInviteToken(): string {
  return base64urlnopad.encode(randomBytes(32));
}

/** The stored hash of a token, or null when the token cannot be one we issued. */
export function inviteTokenHash(token: string): string | null {
  return TOKEN.test(token) ? sha256Hex(token) : null;
}

export function inviteStatus(invite: Doc<"invites">, now: number): InviteStatus {
  if (invite.revokedAt !== undefined) return "revoked";
  if (invite.acceptedAt !== undefined) return "used";
  if (invite.expiresAt <= now) return "expired";
  return "valid";
}

const STATUS_ERRORS: Record<Exclude<InviteStatus, "valid">, [string, string]> = {
  used: ["invite_used", "This invitation was already used. Sign in instead."],
  expired: ["invite_expired", "This invitation has expired. Ask an owner to send a new one."],
  revoked: ["invite_revoked", "This invitation was withdrawn. Ask an owner for a new one."],
};

// ---------- public: the invite page ----------

/** What the invite page shows. Needs no sign-in; returns null for an unknown token. */
export const lookup = query({
  args: { token: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      email: v.string(),
      invitedByName: v.string(),
      role,
      status: v.union(
        v.literal("valid"),
        v.literal("expired"),
        v.literal("used"),
        v.literal("revoked"),
      ),
    }),
  ),
  handler: async (ctx, a) => {
    const hash = inviteTokenHash(a.token);
    if (!hash) return null;
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", hash))
      .unique();
    if (!invite) return null;
    return {
      email: invite.email,
      invitedByName: invite.invitedByName,
      role: invite.role,
      status: inviteStatus(invite, Date.now()),
    };
  },
});

/**
 * Accepts an invitation: creates the account with this name and password and the invite's
 * role, and uses up the token. Needs no sign-in. Returns the email so the page can sign in.
 */
export const accept = action({
  args: { token: v.string(), name: v.string(), password: v.string() },
  returns: v.object({ email: v.string() }),
  handler: async (ctx, a): Promise<{ email: string }> => {
    const hash = inviteTokenHash(a.token);
    if (!hash) fail("invite_not_found", "This invitation link is not valid.");
    const name = personName(a.name);
    checkPassword(a.password);
    const claimed: { id: Doc<"invites">["_id"]; email: string } = await ctx.runMutation(
      internal.invites.claim,
      { tokenHash: hash },
    );
    let authUserId: string;
    try {
      const auth = createAuth(ctx, { allowSignUp: true });
      const { user } = await auth.api.signUpEmail({
        body: { email: claimed.email, password: a.password, name },
      });
      authUserId = user.id;
    } catch (error) {
      await ctx.runMutation(internal.invites.unclaim, { id: claimed.id });
      if (error instanceof ConvexError) throw error;
      const message = error instanceof Error ? error.message : "";
      if (/exist/i.test(message)) {
        fail("conflict", `An account for ${claimed.email} already exists. Sign in instead.`);
      }
      fail("invalid_request", message || "Could not create the account.");
    }
    await ctx.runMutation(internal.invites.finish, { id: claimed.id, authUserId, name });
    return { email: claimed.email };
  },
});

// ---------- internal: used by people.ts and accept ----------

/** The signed-in owner who is inviting. Fails for anyone else. */
export const viewerOwner = internalQuery({
  args: {},
  returns: v.object({ principal: v.string(), name: v.string() }),
  handler: async (ctx) => {
    const person = await viewerPerson(ctx);
    if (!person) fail("unauthorized", "Sign in first.");
    if (person.role !== "owner") fail("forbidden", "Only owners invite people.");
    return { principal: `user:${person.handle}`, name: person.name };
  },
});

async function refuseExistingPerson(
  db: GenericDatabaseReader<DataModel>,
  email: string,
): Promise<void> {
  const person = await db
    .query("people")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
  if (person) fail("conflict", `${email} already has access as @${person.handle}.`);
}

/**
 * Stores a new invite. Pending invites for the same email are replaced: they are revoked and
 * listed in `replaced`, so a failed send can bring them back with discard.
 */
export const store = internalMutation({
  args: {
    email: v.string(),
    role,
    tokenHash: v.string(),
    invitedBy: v.string(),
    invitedByName: v.string(),
  },
  returns: v.object({
    id: v.id("invites"),
    expiresAt: v.number(),
    replaced: v.array(v.id("invites")),
  }),
  handler: async (ctx, a) => {
    await refuseExistingPerson(ctx.db, a.email);
    const now = Date.now();
    const older = await ctx.db
      .query("invites")
      .withIndex("by_email", (q) => q.eq("email", a.email))
      .take(100);
    const replaced = [];
    for (const invite of older) {
      if (invite.acceptedAt !== undefined || invite.revokedAt !== undefined) continue;
      await ctx.db.patch(invite._id, { revokedAt: now });
      replaced.push(invite._id);
    }
    const expiresAt = now + INVITE_TTL_MS;
    const id = await ctx.db.insert("invites", {
      email: a.email,
      role: a.role,
      tokenHash: a.tokenHash,
      invitedBy: a.invitedBy,
      invitedByName: a.invitedByName,
      createdAt: now,
      expiresAt,
      lastSentAt: now,
    });
    return { id, expiresAt, replaced };
  },
});

/** Undoes store after its email could not be sent. */
export const discard = internalMutation({
  args: { id: v.id("invites"), restore: v.array(v.id("invites")) },
  returns: v.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (invite && invite.acceptedAt === undefined) await ctx.db.delete(a.id);
    for (const id of a.restore) {
      const old = await ctx.db.get(id);
      if (old && old.acceptedAt === undefined) await ctx.db.patch(id, { revokedAt: undefined });
    }
    return null;
  },
});

const sentV = v.object({ tokenHash: v.string(), expiresAt: v.number(), lastSentAt: v.number() });

/** Gives an invite a new token and expiry before a resend. Returns what it had before. */
export const rotate = internalMutation({
  args: { id: v.id("invites"), tokenHash: v.string() },
  returns: v.object({
    email: v.string(),
    role,
    invitedByName: v.string(),
    expiresAt: v.number(),
    previous: sentV,
  }),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (!invite) fail("invite_not_found", "No such invitation.");
    if (invite.revokedAt !== undefined) fail("invite_revoked", "This invitation was withdrawn.");
    if (invite.acceptedAt !== undefined) fail("invite_used", "This invitation was already used.");
    await refuseExistingPerson(ctx.db, invite.email);
    const now = Date.now();
    const expiresAt = now + INVITE_TTL_MS;
    await ctx.db.patch(invite._id, { tokenHash: a.tokenHash, expiresAt, lastSentAt: now });
    return {
      email: invite.email,
      role: invite.role,
      invitedByName: invite.invitedByName,
      expiresAt,
      previous: {
        tokenHash: invite.tokenHash,
        expiresAt: invite.expiresAt,
        lastSentAt: invite.lastSentAt,
      },
    };
  },
});

/** Undoes rotate after its email could not be sent. */
export const unrotate = internalMutation({
  args: { id: v.id("invites"), previous: sentV },
  returns: v.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (invite && invite.acceptedAt === undefined) await ctx.db.patch(a.id, a.previous);
    return null;
  },
});

/** Takes a valid invite for one accept: it reads as used from here on. */
export const claim = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.object({ id: v.id("invites"), email: v.string() }),
  handler: async (ctx, a) => {
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", a.tokenHash))
      .unique();
    if (!invite) fail("invite_not_found", "This invitation link is not valid.");
    const status = inviteStatus(invite, Date.now());
    if (status !== "valid") {
      const [code, message] = STATUS_ERRORS[status];
      fail(code, message);
    }
    await refuseExistingPerson(ctx.db, invite.email);
    await ctx.db.patch(invite._id, { acceptedAt: Date.now() });
    return { id: invite._id, email: invite.email };
  },
});

/** Gives a claimed invite back when the account could not be made. */
export const unclaim = internalMutation({
  args: { id: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (!invite) return null;
    const person = await ctx.db
      .query("people")
      .withIndex("by_email", (q) => q.eq("email", invite.email))
      .unique();
    if (!person) await ctx.db.patch(a.id, { acceptedAt: undefined });
    return null;
  },
});

/** Adds the person for a new Better Auth user, with the invite's role. Returns the handle. */
export const finish = internalMutation({
  args: { id: v.id("invites"), authUserId: v.string(), name: v.string() },
  returns: v.string(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (!invite) fail("invite_not_found", "No such invitation.");
    const handle = await insertPersonRow(ctx.db, {
      authUserId: a.authUserId,
      email: invite.email,
      name: a.name,
      role: invite.role,
    });
    if (invite.acceptedAt === undefined) await ctx.db.patch(a.id, { acceptedAt: Date.now() });
    return handle;
  },
});
