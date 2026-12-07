// Email invitations (docs/plans/board/05-identity-access.md#invitations). An owner invites an
// email from Settings (people.invite); the person opens /invite/<token>, picks a name and a
// password, and gets an account with the invite's role. Only the token's SHA-256 is stored,
// a token works once, and it stops working when it expires (7 days) or is revoked. An invite
// also stops working when its inviter is disabled or removed, and an owner invite when its
// inviter is no longer an owner.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import {
  action,
  type ActionCtx,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { createAuth } from "./auth";
import { authUserIdByEmail, deleteAuthUser, endSession } from "./lib/authUsers";
import { viewerPerson } from "./lib/caller";
import { INVITE_TTL_MS } from "./lib/email";
import { fail, isBoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { checkPassword, insertPersonRow, personName } from "./lib/people";

type Reader = GenericDatabaseReader<DataModel>;
type Writer = GenericDatabaseWriter<DataModel>;

const role = v.union(v.literal("owner"), v.literal("member"));
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Least time between two sends of one invitation. */
export const RESEND_GAP_MS = 60_000;
/** Most new invitations one owner sends in an hour. */
export const INVITES_PER_HOUR = 50;
const HOUR_MS = 60 * 60 * 1000;

export type InviteStatus = "valid" | "expired" | "used" | "revoked";

/** A new invite token: 32 random bytes as 43 base64url characters. */
export function newInviteToken(): string {
  return base64urlnopad.encode(randomBytes(32));
}

/** The stored hash of a token, or null when the token cannot be one we issued. */
export function inviteTokenHash(token: string): string | null {
  return TOKEN.test(token) ? sha256Hex(token) : null;
}

/** The invite's own status, from its fields and the time. */
export function inviteStatus(invite: Doc<"invites">, now: number): InviteStatus {
  if (invite.revokedAt !== undefined) return "revoked";
  if (invite.acceptedAt !== undefined) return "used";
  if (invite.expiresAt <= now) return "expired";
  return "valid";
}

/** Inviters by principal, for reading many invites at once. */
export type InviterCache = Map<string, Promise<Doc<"people"> | null>>;

/**
 * Has the inviter lost the power to give this invite? Yes when they are missing or disabled,
 * and for an owner invite when they are no longer an owner.
 */
async function inviterGone(
  db: Reader,
  invite: Doc<"invites">,
  cache?: InviterCache,
): Promise<boolean> {
  if (!invite.invitedBy.startsWith("user:")) return true;
  let found = cache?.get(invite.invitedBy);
  if (!found) {
    found = db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", invite.invitedBy.slice("user:".length)))
      .unique();
    cache?.set(invite.invitedBy, found);
  }
  const inviter = await found;
  if (!inviter || inviter.disabledAt !== undefined) return true;
  return invite.role === "owner" && inviter.role !== "owner";
}

/** inviteStatus, but a valid invite whose inviter is gone (inviterGone) reads as revoked. */
export async function liveStatus(
  db: Reader,
  invite: Doc<"invites">,
  now: number,
  cache?: InviterCache,
): Promise<InviteStatus> {
  const status = inviteStatus(invite, now);
  if (status !== "valid") return status;
  return (await inviterGone(db, invite, cache)) ? "revoked" : "valid";
}

/**
 * Withdraws every open invitation (not accepted, not withdrawn) one person sent: when they are
 * disabled, or stop being an owner. Reads their newest 1,000 invitations.
 */
export async function revokeInvitesBy(db: Writer, principal: string, now: number): Promise<number> {
  const rows = await db
    .query("invites")
    .withIndex("by_inviter", (q) => q.eq("invitedBy", principal))
    .order("desc")
    .take(1000);
  let revoked = 0;
  for (const invite of rows) {
    if (invite.acceptedAt !== undefined || invite.revokedAt !== undefined) continue;
    await db.patch(invite._id, { revokedAt: now });
    revoked++;
  }
  return revoked;
}

const STATUS_ERRORS: Record<Exclude<InviteStatus, "valid">, [string, string]> = {
  used: ["invite_used", "This invitation was already used. Sign in instead."],
  expired: ["invite_expired", "This invitation has expired. Ask an owner to send a new one."],
  revoked: ["invite_revoked", "This invitation was withdrawn. Ask an owner for a new one."],
};

// ---------- public: the invite page ----------

/**
 * What the invite page shows. Needs no sign-in; returns null for an unknown token. Only a
 * valid invite shows its email, inviter and role: old links (forwarded mail, browser history)
 * show only their status.
 */
export const lookup = query({
  args: { token: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      status: v.union(
        v.literal("valid"),
        v.literal("expired"),
        v.literal("used"),
        v.literal("revoked"),
      ),
      email: v.optional(v.string()),
      invitedByName: v.optional(v.string()),
      role: v.optional(role),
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
    const status = await liveStatus(ctx.db, invite, Date.now());
    if (status !== "valid") return { status };
    return {
      status,
      email: invite.email,
      invitedByName: invite.invitedByName,
      role: invite.role,
    };
  },
});

/** Did Better Auth refuse a sign-up because the email already has a user? */
function alreadyExists(error: unknown): boolean {
  const body = (error as { body?: { code?: unknown } } | null)?.body;
  if (body && typeof body.code === "string" && body.code.startsWith("USER_ALREADY_EXISTS")) {
    return true;
  }
  return error instanceof Error && /already exists/i.test(error.message);
}

/**
 * A Better Auth user for this email exists but no person does: an earlier accept stopped
 * halfway. When the password matches, the accept goes on with that user. The check makes a
 * session, which is deleted at once: this is not a sign-in.
 */
async function existingUser(
  ctx: ActionCtx,
  auth: ReturnType<typeof createAuth>,
  email: string,
  password: string,
): Promise<string> {
  let signedIn: { user: { id: string }; token?: string | null };
  try {
    signedIn = await auth.api.signInEmail({ body: { email, password } });
  } catch {
    fail("conflict", `An account for ${email} already exists. Sign in instead.`);
  }
  if (signedIn.token) await endSession(ctx, signedIn.token);
  return signedIn.user.id;
}

/** Removes a Better Auth user this accept made, unless a person now uses it. */
async function discardUser(ctx: ActionCtx, email: string, authUserId: string): Promise<void> {
  try {
    const person: { handle: string } | null = await ctx.runQuery(internal.people.personByEmail, {
      email,
    });
    if (!person) await deleteAuthUser(ctx, authUserId);
  } catch (error) {
    console.error("Could not remove an unfinished account:", error);
  }
}

/**
 * Accepts an invitation: creates the account with this name and password and the invite's
 * role, and uses up the token. Needs no sign-in. Returns the email so the page can sign in.
 * If any step fails, the account it made is removed and the invite works again.
 */
export const accept = action({
  args: { token: v.string(), name: v.string(), password: v.string() },
  returns: v.object({ email: v.string() }),
  handler: async (ctx, a): Promise<{ email: string }> => {
    const hash = inviteTokenHash(a.token);
    if (!hash) fail("invite_not_found", "This invitation link is not valid.");
    const name = personName(a.name);
    checkPassword(a.password);
    const claimed: { id: Id<"invites">; email: string } = await ctx.runMutation(
      internal.invites.claim,
      { tokenHash: hash },
    );
    let created: string | null = null;
    try {
      const auth = createAuth(ctx, { allowSignUp: true });
      let authUserId: string;
      try {
        const { user } = await auth.api.signUpEmail({
          body: { email: claimed.email, password: a.password, name },
        });
        authUserId = created = user.id;
      } catch (error) {
        if (!alreadyExists(error)) {
          // Sign-up can fail after it made the user: find it, so it is removed below.
          created = await authUserIdByEmail(ctx, claimed.email).catch(() => null);
          throw error;
        }
        authUserId = await existingUser(ctx, auth, claimed.email, a.password);
      }
      await ctx.runMutation(internal.invites.finish, { id: claimed.id, authUserId, name });
      return { email: claimed.email };
    } catch (error) {
      if (created !== null) await discardUser(ctx, claimed.email, created);
      await ctx.runMutation(internal.invites.unclaim, { id: claimed.id });
      if (isBoardError(error)) throw error;
      console.error("Accepting an invitation failed:", error);
      fail(
        "invalid_request",
        "Could not create the account. Try again, or ask an owner for a new invitation.",
      );
    }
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

async function personWithEmail(db: Reader, email: string): Promise<Doc<"people"> | null> {
  return await db
    .query("people")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
}

async function refuseExistingPerson(db: Reader, email: string): Promise<void> {
  const person = await personWithEmail(db, email);
  if (person) fail("conflict", `${email} already has access as @${person.handle}.`);
}

/**
 * Stores a new invite. Pending invites for the same email are replaced: they are revoked and
 * listed in `replaced`, so a failed send can bring them back with discard. An owner sends at
 * most INVITES_PER_HOUR new invitations an hour.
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
    at: v.number(),
  }),
  handler: async (ctx, a) => {
    await refuseExistingPerson(ctx.db, a.email);
    const now = Date.now();
    const recent = await ctx.db
      .query("invites")
      .withIndex("by_inviter", (q) => q.eq("invitedBy", a.invitedBy).gt("createdAt", now - HOUR_MS))
      .take(INVITES_PER_HOUR);
    if (recent.length >= INVITES_PER_HOUR) {
      fail(
        "rate_limited",
        `You sent ${INVITES_PER_HOUR} invitations in the last hour. Wait a while, then try again.`,
      );
    }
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
    return { id, expiresAt, replaced, at: now };
  },
});

/**
 * Undoes store after its email could not be sent. An invite it replaced comes back only if
 * store's revoke is still its last change (revokedAt equals `at`) and no other invite for
 * the email is open, so a newer invite never ends up next to a revived old one.
 */
export const discard = internalMutation({
  args: { id: v.id("invites"), restore: v.array(v.id("invites")), at: v.number() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (invite && invite.acceptedAt === undefined) await ctx.db.delete(a.id);
    const candidates: Doc<"invites">[] = [];
    for (const id of a.restore) {
      const old = await ctx.db.get(id);
      if (old && old.acceptedAt === undefined && old.revokedAt === a.at) candidates.push(old);
    }
    const newest = candidates.sort((x, y) => y.createdAt - x.createdAt)[0];
    if (!newest) return null;
    if (await personWithEmail(ctx.db, newest.email)) return null;
    const open = await ctx.db
      .query("invites")
      .withIndex("by_email", (q) => q.eq("email", newest.email))
      .take(100);
    if (
      open.some((i) => i._id !== a.id && i.acceptedAt === undefined && i.revokedAt === undefined)
    ) {
      return null;
    }
    await ctx.db.patch(newest._id, { revokedAt: undefined });
    return null;
  },
});

const sentV = v.object({ tokenHash: v.string(), expiresAt: v.number(), lastSentAt: v.number() });

/**
 * Gives an invite a new token and expiry before a resend. Returns what it had before.
 * Refuses an invite sent less than a minute ago (rate_limited), and one whose inviter can no
 * longer give it.
 */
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
    if (await inviterGone(ctx.db, invite)) {
      fail(
        "invite_revoked",
        "The person who sent this invitation can no longer invite. Send a new invitation instead.",
      );
    }
    await refuseExistingPerson(ctx.db, invite.email);
    const now = Date.now();
    if (now - invite.lastSentAt < RESEND_GAP_MS) {
      fail(
        "rate_limited",
        "This invitation was sent less than a minute ago. Wait a minute, then send it again.",
      );
    }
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

/**
 * Undoes rotate after its email could not be sent: only while the invite still has the token
 * this rotate gave it (tokenHash), so a later resend's link is never replaced by an old one.
 */
export const unrotate = internalMutation({
  args: { id: v.id("invites"), tokenHash: v.string(), previous: sentV },
  returns: v.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get(a.id);
    if (invite && invite.acceptedAt === undefined && invite.tokenHash === a.tokenHash) {
      await ctx.db.patch(a.id, a.previous);
    }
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
    const status = await liveStatus(ctx.db, invite, Date.now());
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
    if (!(await personWithEmail(ctx.db, invite.email))) {
      await ctx.db.patch(a.id, { acceptedAt: undefined });
    }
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
