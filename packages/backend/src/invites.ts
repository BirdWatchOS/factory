// Email invitations (docs/plans/board/05-identity-access.md#invitations). An owner invites an
// email from Settings (people.invite); the person opens /invite/<token>, picks a name and a
// password, and gets an account with the invite's role. Only the token's SHA-256 is stored,
// a token works once, and it stops working when it expires (7 days) or is revoked. An invite
// also stops working when its inviter is disabled or removed, and an owner invite when its
// inviter is no longer an owner.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import * as z from "zod";

import { createAuth } from "./auth";
import type { Invite, Person } from "./db/rows";
import { type Db, sql } from "./db/sql";
import {
  action,
  type ActionCtx,
  internalMutation,
  internalQuery,
  type MutationCtx,
  query,
} from "./functions";
import { audit } from "./lib/audit";
import { authUserIdByEmail, deleteAuthUser, endSession } from "./lib/authUsers";
import { viewerPerson } from "./lib/caller";
import { INVITE_TTL_MS } from "./lib/email";
import { fail, isBoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { checkPassword, insertPersonRow, personName } from "./lib/people";
import { peopleTopic } from "./realtime";

type Reader = Db;
type Writer = Db;

const role = z.union([z.literal("owner"), z.literal("member")]);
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
export function inviteStatus(invite: Invite, now: number): InviteStatus {
  if (invite.revokedAt !== null) return "revoked";
  if (invite.acceptedAt !== null) return "used";
  if (invite.expiresAt <= now) return "expired";
  return "valid";
}

/** Inviters by principal, for reading many invites at once. */
export type InviterCache = Map<string, Promise<Person | null>>;

/**
 * Has the inviter lost the power to give this invite? Yes when they are missing or disabled,
 * and for an owner invite when they are no longer an owner.
 */
async function inviterGone(db: Reader, invite: Invite, cache?: InviterCache): Promise<boolean> {
  if (!invite.invitedBy.startsWith("user:")) return true;
  let found = cache?.get(invite.invitedBy);
  if (!found) {
    found = db.maybe<Person>(
      sql`select * from people where handle = ${invite.invitedBy.slice("user:".length)}`,
    );
    cache?.set(invite.invitedBy, found);
  }
  const inviter = await found;
  if (!inviter || inviter.disabledAt !== null) return true;
  return invite.role === "owner" && inviter.role !== "owner";
}

/** inviteStatus, but a valid invite whose inviter is gone (inviterGone) reads as revoked. */
export async function liveStatus(
  db: Reader,
  invite: Invite,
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
  return await db.exec(
    sql`update invites set revoked_at = ${now}
        where id in (select id from invites where invited_by = ${principal}
                     order by created_at desc, id desc limit 1000)
          and accepted_at is null and revoked_at is null`,
  );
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
  args: { token: z.string() },
  returns: z.union([
    z.null(),
    z.strictObject({
      status: z.union([
        z.literal("valid"),
        z.literal("expired"),
        z.literal("used"),
        z.literal("revoked"),
      ]),
      email: z.string().optional(),
      invitedByName: z.string().optional(),
      role: role.optional(),
    }),
  ]),
  handler: async (ctx, a) => {
    const hash = inviteTokenHash(a.token);
    if (!hash) return null;
    const invite = await ctx.db.maybe<Invite>(
      sql`select * from invites where token_hash = ${hash}`,
    );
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
  if (signedIn.token) await ctx.runMutation(endAuthSession, { token: signedIn.token });
  return signedIn.user.id;
}

/** Removes a Better Auth user this accept made, unless a person now uses it. */
async function discardUser(ctx: ActionCtx, email: string, authUserId: string): Promise<void> {
  try {
    await ctx.runMutation(discardAuthUser, { email, authUserId });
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
  args: { token: z.string(), name: z.string(), password: z.string() },
  returns: z.strictObject({ email: z.string() }),
  handler: async (ctx, a): Promise<{ email: string }> => {
    const hash = inviteTokenHash(a.token);
    if (!hash) fail("invite_not_found", "This invitation link is not valid.");
    const name = personName(a.name);
    checkPassword(a.password);
    const claimed: { id: string; email: string } = await ctx.runMutation(claim, {
      tokenHash: hash,
    });
    let created: string | null = null;
    try {
      const auth = createAuth({ allowSignUp: true });
      let authUserId: string;
      try {
        const { user } = await auth.api.signUpEmail({
          body: { email: claimed.email, password: a.password, name },
        });
        authUserId = created = user.id;
      } catch (error) {
        if (!alreadyExists(error)) {
          // Sign-up can fail after it made the user: find it, so it is removed below.
          created = await ctx.runQuery(authUserFor, { email: claimed.email }).catch(() => null);
          throw error;
        }
        authUserId = await existingUser(ctx, auth, claimed.email, a.password);
      }
      await ctx.runMutation(finish, { id: claimed.id, authUserId, name });
      return { email: claimed.email };
    } catch (error) {
      if (created !== null) await discardUser(ctx, claimed.email, created);
      await ctx.runMutation(unclaim, { id: claimed.id });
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
  returns: z.strictObject({ principal: z.string(), name: z.string() }),
  handler: async (ctx) => {
    const person = await viewerPerson(ctx);
    if (!person) fail("unauthorized", "Sign in first.");
    if (person.role !== "owner") fail("forbidden", "Only owners invite people.");
    return { principal: `user:${person.handle}`, name: person.name };
  },
});

/** The signed-in person acting, as an audit log actor: user:<handle>, or system with none. */
async function actorOf(ctx: MutationCtx): Promise<string> {
  const person = await viewerPerson(ctx);
  return person ? `user:${person.handle}` : "system";
}

async function personWithEmail(db: Reader, email: string): Promise<Person | null> {
  return await db.maybe<Person>(sql`select * from people where email = ${email}`);
}

async function refuseExistingPerson(db: Reader, email: string): Promise<void> {
  const person = await personWithEmail(db, email);
  if (person) fail("conflict", `${email} already has access as @${person.handle}.`);
}

/** The Better Auth user ID for an email, or null: accept finds a user a failed sign-up made. */
export const authUserFor = internalQuery({
  args: { email: z.string() },
  returns: z.union([z.string(), z.null()]),
  handler: async (ctx, a) => await authUserIdByEmail(ctx.db, a.email),
});

/** Deletes one Better Auth session by its token: the one accept's password check made. */
export const endAuthSession = internalMutation({
  args: { token: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    await endSession(ctx.db, a.token);
    return null;
  },
});

/**
 * Deletes a Better Auth user an accept made, with its accounts and sessions, unless a person now
 * has its email.
 */
export const discardAuthUser = internalMutation({
  args: { email: z.string(), authUserId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (!(await personWithEmail(ctx.db, a.email))) await deleteAuthUser(ctx.db, a.authUserId);
    return null;
  },
});

/**
 * Stores a new invite. Pending invites for the same email are replaced: they are revoked and
 * listed in `replaced`, so a failed send can bring them back with discard. An owner sends at
 * most INVITES_PER_HOUR new invitations an hour.
 */
export const store = internalMutation({
  args: {
    email: z.string(),
    role,
    tokenHash: z.string(),
    invitedBy: z.string(),
    invitedByName: z.string(),
  },
  returns: z.strictObject({
    id: z.string(),
    expiresAt: z.number(),
    replaced: z.array(z.string()),
    at: z.number(),
  }),
  handler: async (ctx, a) => {
    await refuseExistingPerson(ctx.db, a.email);
    const now = Date.now();
    const recent = await ctx.db.many<{ id: string }>(
      sql`select id from invites where invited_by = ${a.invitedBy} and created_at > ${now - HOUR_MS}
          limit ${INVITES_PER_HOUR}`,
    );
    if (recent.length >= INVITES_PER_HOUR) {
      fail(
        "rate_limited",
        `You sent ${INVITES_PER_HOUR} invitations in the last hour. Wait a while, then try again.`,
      );
    }
    const older = await ctx.db.many<Invite>(
      sql`select * from invites where email = ${a.email} order by created_at, id limit 100`,
    );
    const replaced: string[] = [];
    for (const invite of older) {
      if (invite.acceptedAt !== null || invite.revokedAt !== null) continue;
      await ctx.db.patch("invites", invite.id, { revokedAt: now });
      replaced.push(invite.id);
    }
    const expiresAt = now + INVITE_TTL_MS;
    const { id } = await ctx.db.insert("invites", {
      email: a.email,
      role: a.role,
      tokenHash: a.tokenHash,
      invitedBy: a.invitedBy,
      invitedByName: a.invitedByName,
      createdAt: now,
      expiresAt,
      lastSentAt: now,
      acceptedAt: null,
      revokedAt: null,
    });
    await audit(ctx, {
      actor: a.invitedBy,
      action: "invite.sent",
      target: `invite:${id}`,
      details: { email: a.email, role: a.role, replaced },
    });
    ctx.changed(peopleTopic());
    return { id, expiresAt, replaced, at: now };
  },
});

/**
 * Undoes store after its email could not be sent. An invite it replaced comes back only if
 * store's revoke is still its last change (revokedAt equals `at`) and no other invite for
 * the email is open, so a newer invite never ends up next to a revived old one.
 */
export const discard = internalMutation({
  args: { id: z.string(), restore: z.array(z.string()), at: z.number() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get("invites", a.id);
    if (invite && invite.acceptedAt === null) {
      await ctx.db.delete("invites", a.id);
      // The log keeps invite.sent, so it says the invitation never went out.
      await audit(ctx, {
        actor: await actorOf(ctx),
        action: "invite.send_failed",
        target: `invite:${a.id}`,
        details: { email: invite.email, resend: false },
      });
      ctx.changed(peopleTopic());
    }
    const candidates: Invite[] = [];
    for (const id of a.restore) {
      const old = await ctx.db.get("invites", id);
      if (old && old.acceptedAt === null && old.revokedAt === a.at) candidates.push(old);
    }
    const newest = candidates.sort((x, y) => y.createdAt - x.createdAt)[0];
    if (!newest) return null;
    if (await personWithEmail(ctx.db, newest.email)) return null;
    const open = await ctx.db.many<Invite>(
      sql`select * from invites where email = ${newest.email} order by created_at, id limit 100`,
    );
    if (open.some((i) => i.id !== a.id && i.acceptedAt === null && i.revokedAt === null)) {
      return null;
    }
    await ctx.db.patch("invites", newest.id, { revokedAt: null });
    ctx.changed(peopleTopic());
    return null;
  },
});

const sentV = z.strictObject({
  tokenHash: z.string(),
  expiresAt: z.number(),
  lastSentAt: z.number(),
});

/**
 * Gives an invite a new token and expiry before a resend. Returns what it had before.
 * Refuses an invite sent less than a minute ago (rate_limited), and one whose inviter can no
 * longer give it.
 */
export const rotate = internalMutation({
  args: { id: z.string(), tokenHash: z.string() },
  returns: z.strictObject({
    email: z.string(),
    role,
    invitedByName: z.string(),
    expiresAt: z.number(),
    previous: sentV,
  }),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get("invites", a.id);
    if (!invite) fail("invite_not_found", "No such invitation.");
    if (invite.revokedAt !== null) fail("invite_revoked", "This invitation was withdrawn.");
    if (invite.acceptedAt !== null) fail("invite_used", "This invitation was already used.");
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
    await ctx.db.patch("invites", invite.id, {
      tokenHash: a.tokenHash,
      expiresAt,
      lastSentAt: now,
    });
    await audit(ctx, {
      actor: await actorOf(ctx),
      action: "invite.resent",
      target: `invite:${invite.id}`,
      details: { email: invite.email, role: invite.role },
    });
    ctx.changed(peopleTopic());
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
  args: { id: z.string(), tokenHash: z.string(), previous: sentV },
  returns: z.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get("invites", a.id);
    if (invite && invite.acceptedAt === null && invite.tokenHash === a.tokenHash) {
      await ctx.db.patch("invites", a.id, a.previous);
      await audit(ctx, {
        actor: await actorOf(ctx),
        action: "invite.send_failed",
        target: `invite:${a.id}`,
        details: { email: invite.email, resend: true },
      });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/** Takes a valid invite for one accept: it reads as used from here on. */
export const claim = internalMutation({
  args: { tokenHash: z.string() },
  returns: z.strictObject({ id: z.string(), email: z.string() }),
  handler: async (ctx, a) => {
    const invite = await ctx.db.maybe<Invite>(
      sql`select * from invites where token_hash = ${a.tokenHash}`,
    );
    if (!invite) fail("invite_not_found", "This invitation link is not valid.");
    const status = await liveStatus(ctx.db, invite, Date.now());
    if (status !== "valid") {
      const [code, message] = STATUS_ERRORS[status];
      fail(code, message);
    }
    await refuseExistingPerson(ctx.db, invite.email);
    await ctx.db.patch("invites", invite.id, { acceptedAt: Date.now() });
    ctx.changed(peopleTopic());
    return { id: invite.id, email: invite.email };
  },
});

/** Gives a claimed invite back when the account could not be made. */
export const unclaim = internalMutation({
  args: { id: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get("invites", a.id);
    if (!invite) return null;
    if (!(await personWithEmail(ctx.db, invite.email))) {
      await ctx.db.patch("invites", a.id, { acceptedAt: null });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/** Adds the person for a new Better Auth user, with the invite's role. Returns the handle. */
export const finish = internalMutation({
  args: { id: z.string(), authUserId: z.string(), name: z.string() },
  returns: z.string(),
  handler: async (ctx, a) => {
    const invite = await ctx.db.get("invites", a.id);
    if (!invite) fail("invite_not_found", "No such invitation.");
    const handle = await insertPersonRow(ctx.db, {
      authUserId: a.authUserId,
      email: invite.email,
      name: a.name,
      role: invite.role,
    });
    if (invite.acceptedAt === null) await ctx.db.patch("invites", a.id, { acceptedAt: Date.now() });
    await audit(ctx, {
      actor: `user:${handle}`,
      action: "invite.accepted",
      target: `user:${handle}`,
      details: { invite: invite.id, email: invite.email, role: invite.role },
    });
    ctx.changed(peopleTopic());
    return handle;
  },
});
