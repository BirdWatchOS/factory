// People who may sign in, email invitations, and API tokens: person tokens (act as you,
// optionally through a profile such as "claude") and service keys (act as service:<name>,
// with listed access). The invite page itself is in invites.ts.
import { base64urlnopad } from "@scure/base";
import { randomBytes } from "@noble/hashes/utils.js";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { createAuth } from "./auth";
import { type InviterCache, liveStatus, newInviteToken, revokeInvitesBy } from "./invites";
import { authUserIdByEmail, deleteAuthUser, endSessions } from "./lib/authUsers";
import { can, viewerCaller } from "./lib/caller";
import { emailConfig } from "./lib/email";
import { fail, isBoardError } from "./lib/errors";
import { viewerMutation, viewerQuery } from "./lib/functions";
import { sha256Hex } from "./lib/hash";
import { dropMemberships, liveServiceKey } from "./lib/members";
import { checkPassword, insertPersonRow, normalizeEmail, personName } from "./lib/people";
import { channelScope } from "./lib/validate";
import { isTaskScope } from "./lib/scope";
import { grantEntry, permission } from "./schema";

const role = v.union(v.literal("owner"), v.literal("member"));

/** Adds a person row for a Better Auth user. Returns the handle. */
export const insertPerson = internalMutation({
  args: { authUserId: v.string(), email: v.string(), name: v.string(), role },
  returns: v.string(),
  handler: async (ctx, a) => await insertPersonRow(ctx.db, a),
});

export const personByEmail = internalQuery({
  args: { email: v.string() },
  returns: v.union(v.null(), v.object({ handle: v.string(), role })),
  handler: async (ctx, a) => {
    const p = await ctx.db
      .query("people")
      .withIndex("by_email", (q) => q.eq("email", a.email.toLowerCase()))
      .unique();
    return p ? { handle: p.handle, role: p.role } : null;
  },
});

export const viewerIsOwner = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const caller = await viewerCaller(ctx);
    return caller.role === "owner";
  },
});

/**
 * Owners add a person who can then sign in with this email and password. Kept for older
 * clients; the web app invites people instead. The same checks as an invitation, and the
 * same cleanup: if the person row cannot be added, the new Better Auth user is removed.
 */
export const addPerson = action({
  args: { email: v.string(), name: v.string(), password: v.string(), role },
  returns: v.object({ handle: v.string() }),
  handler: async (ctx, a): Promise<{ handle: string }> => {
    const isOwner: boolean = await ctx.runQuery(internal.people.viewerIsOwner, {});
    if (!isOwner) fail("forbidden", "Only owners add people.");
    const email = normalizeEmail(a.email);
    const name = personName(a.name);
    checkPassword(a.password);
    const existing = await ctx.runQuery(internal.people.personByEmail, { email });
    if (existing) fail("conflict", `${email} already has access as ${existing.handle}.`);
    let created: string | null = null;
    try {
      const auth = createAuth(ctx, { allowSignUp: true });
      try {
        const { user } = await auth.api.signUpEmail({
          body: { email, password: a.password, name },
        });
        created = user.id;
      } catch (error) {
        if (/already exists/i.test(error instanceof Error ? error.message : "")) {
          fail("conflict", `An account for ${email} already exists.`);
        }
        // Sign-up can fail after it made the user: find it, so it is removed below.
        created = await authUserIdByEmail(ctx, email).catch(() => null);
        throw error;
      }
      const handle: string = await ctx.runMutation(internal.people.insertPerson, {
        authUserId: created,
        email,
        name,
        role: a.role,
      });
      return { handle };
    } catch (error) {
      if (created !== null) {
        const person = await ctx.runQuery(internal.people.personByEmail, { email });
        if (!person) {
          await deleteAuthUser(ctx, created).catch((e: unknown) =>
            console.error("Could not remove an unfinished account:", e),
          );
        }
      }
      if (isBoardError(error)) throw error;
      console.error("Adding a person failed:", error);
      fail("invalid_request", "Could not create the account. Try again.");
    }
  },
});

/** People with access. Owners also see emails and disabled people (with disabledAt). */
export const list = viewerQuery({
  args: {},
  returns: v.array(
    v.object({
      handle: v.string(),
      name: v.string(),
      email: v.union(v.string(), v.null()),
      role,
      createdAt: v.number(),
      disabledAt: v.optional(v.number()),
      lastSeenAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const people = await ctx.db.query("people").take(500);
    const owner = ctx.caller.role === "owner";
    const rows = [];
    for (const p of people) {
      if (p.disabledAt !== undefined && !owner) continue;
      const actor = await ctx.db
        .query("actors")
        .withIndex("by_actor", (q) => q.eq("actor", `user:${p.handle}`))
        .unique();
      rows.push({
        handle: p.handle,
        name: p.name,
        email: owner ? p.email : null,
        role: p.role,
        createdAt: p.createdAt,
        ...(p.disabledAt !== undefined ? { disabledAt: p.disabledAt } : {}),
        ...(actor ? { lastSeenAt: actor.lastSeenAt } : {}),
      });
    }
    return rows;
  },
});

export const setRole = viewerMutation({
  args: { handle: v.string(), role },
  returns: v.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners change roles.");
    if (a.handle === ctx.caller.handle) fail("invalid_request", "You cannot change your own role.");
    const p = await ctx.db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", a.handle))
      .unique();
    if (!p) fail("not_found", `No person @${a.handle}.`);
    if (p.role === a.role) return null;
    await ctx.db.patch(p._id, { role: a.role });
    // An owner who becomes a member can no longer invite: their open invitations stop working.
    if (a.role === "member") await revokeInvitesBy(ctx.db, `user:${p.handle}`, Date.now());
    return null;
  },
});

/**
 * Changes a person's display name: yours (no principal, or your own), or anyone's for a board
 * owner. principal is user:<handle>. The same rule as invitations: 1 to 100 characters.
 */
export const setName = viewerMutation({
  args: { name: v.string(), principal: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, a) => {
    const name = personName(a.name);
    const target = a.principal?.trim() || ctx.caller.principal;
    if (target !== ctx.caller.principal && ctx.caller.role !== "owner") {
      fail("forbidden", "Only owners change someone else's name.");
    }
    if (!target.startsWith("user:")) fail("invalid_request", "Only people have a name to change.");
    const p = await ctx.db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", target.slice("user:".length)))
      .unique();
    if (!p) fail("not_found", `No person ${target}.`);
    if (p.name !== name) await ctx.db.patch(p._id, { name });
    return null;
  },
});

/**
 * Owners take away (or give back) a person's access. Their tokens stop working too. Disabling
 * also signs them out everywhere (their Better Auth sessions are deleted, so giving access back
 * never revives an old session) and withdraws the invitations they sent.
 */
export const setDisabled = viewerMutation({
  args: { handle: v.string(), disabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners disable people.");
    if (a.handle === ctx.caller.handle) fail("invalid_request", "You cannot disable yourself.");
    const p = await ctx.db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", a.handle))
      .unique();
    if (!p) fail("not_found", `No person @${a.handle}.`);
    if (a.disabled && p.disabledAt === undefined) {
      const now = Date.now();
      await ctx.db.patch(p._id, { disabledAt: now });
      await revokeInvitesBy(ctx.db, `user:${p.handle}`, now);
      await endSessions(ctx, p.authUserId);
    } else if (!a.disabled && p.disabledAt !== undefined) {
      await ctx.db.patch(p._id, { disabledAt: undefined });
    }
    return null;
  },
});

// ---------- invitations ----------

/**
 * Invites an email (owners only). Sends a link to /invite/<token> that works once, for 7 days.
 * Inviting an email again replaces its pending invite. Fails when the email already has access.
 */
export const invite = action({
  args: { email: v.string(), role },
  returns: v.object({ id: v.id("invites"), email: v.string(), expiresAt: v.number() }),
  handler: async (ctx, a): Promise<{ id: Id<"invites">; email: string; expiresAt: number }> => {
    const owner: { principal: string; name: string } = await ctx.runQuery(
      internal.invites.viewerOwner,
      {},
    );
    const email = normalizeEmail(a.email);
    emailConfig();
    const token = newInviteToken();
    const stored: { id: Id<"invites">; expiresAt: number; replaced: Id<"invites">[]; at: number } =
      await ctx.runMutation(internal.invites.store, {
        email,
        role: a.role,
        tokenHash: sha256Hex(token),
        invitedBy: owner.principal,
        invitedByName: owner.name,
      });
    try {
      await ctx.runAction(internal.emails.sendInvite, {
        email,
        token,
        invitedByName: owner.name,
        role: a.role,
      });
    } catch (error) {
      await ctx.runMutation(internal.invites.discard, {
        id: stored.id,
        restore: stored.replaced,
        at: stored.at,
      });
      throw error;
    }
    return { id: stored.id, email, expiresAt: stored.expiresAt };
  },
});

const inviteRowV = v.object({
  id: v.id("invites"),
  email: v.string(),
  role,
  invitedBy: v.string(),
  invitedByName: v.string(),
  createdAt: v.number(),
  expiresAt: v.number(),
  lastSentAt: v.number(),
  acceptedAt: v.union(v.number(), v.null()),
  status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("expired")),
});

/** Most open invitations (pending or expired) the owner's list shows. */
const LIST_OPEN = 200;
/** Most accepted invitations it shows, newest first. */
const LIST_ACCEPTED = 100;

/**
 * The owner's list of invitations, newest first: every open one (pending or expired, read
 * through an index that skips withdrawn and used ones, so history never pushes them out),
 * then the newest accepted ones. Withdrawn invitations are left out.
 */
export const invites = viewerQuery({
  args: {},
  returns: v.array(inviteRowV),
  handler: async (ctx) => {
    if (ctx.caller.role !== "owner") return [];
    const [open, accepted] = await Promise.all([
      ctx.db
        .query("invites")
        .withIndex("by_open", (q) => q.eq("acceptedAt", undefined).eq("revokedAt", undefined))
        .order("desc")
        .take(LIST_OPEN),
      ctx.db
        .query("invites")
        .withIndex("by_open", (q) => q.gt("acceptedAt", 0))
        .order("desc")
        .take(LIST_ACCEPTED),
    ]);
    const now = Date.now();
    const inviters: InviterCache = new Map();
    const out = [];
    for (const i of [...open, ...accepted]) {
      const status = await liveStatus(ctx.db, i, now, inviters);
      if (status === "revoked") continue;
      out.push({
        id: i._id,
        email: i.email,
        role: i.role,
        invitedBy: i.invitedBy,
        invitedByName: i.invitedByName,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
        lastSentAt: i.lastSentAt,
        acceptedAt: i.acceptedAt ?? null,
        status:
          status === "used"
            ? ("accepted" as const)
            : status === "expired"
              ? ("expired" as const)
              : ("pending" as const),
      });
    }
    return out.sort((x, y) => y.createdAt - x.createdAt);
  },
});

/** Withdraws a pending or expired invitation (owners only). Its link stops working. */
export const revokeInvite = viewerMutation({
  args: { id: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners withdraw invitations.");
    const i = await ctx.db.get(a.id);
    if (!i) fail("invite_not_found", "No such invitation.");
    if (i.acceptedAt !== undefined) fail("invite_used", "This invitation was already used.");
    if (i.revokedAt === undefined) await ctx.db.patch(i._id, { revokedAt: Date.now() });
    return null;
  },
});

/** Sends an invitation again with a new link and a new 7-day expiry (owners only). */
export const resendInvite = action({
  args: { id: v.id("invites") },
  returns: v.object({ id: v.id("invites"), email: v.string(), expiresAt: v.number() }),
  handler: async (ctx, a): Promise<{ id: Id<"invites">; email: string; expiresAt: number }> => {
    await ctx.runQuery(internal.invites.viewerOwner, {});
    emailConfig();
    const token = newInviteToken();
    const rotated: {
      email: string;
      role: "owner" | "member";
      invitedByName: string;
      expiresAt: number;
      previous: { tokenHash: string; expiresAt: number; lastSentAt: number };
    } = await ctx.runMutation(internal.invites.rotate, { id: a.id, tokenHash: sha256Hex(token) });
    try {
      await ctx.runAction(internal.emails.sendInvite, {
        email: rotated.email,
        token,
        invitedByName: rotated.invitedByName,
        role: rotated.role,
      });
    } catch (error) {
      await ctx.runMutation(internal.invites.unrotate, {
        id: a.id,
        tokenHash: sha256Hex(token),
        previous: rotated.previous,
      });
      throw error;
    }
    return { id: a.id, email: rotated.email, expiresAt: rotated.expiresAt };
  },
});

// ---------- tokens ----------

const tokenV = v.object({
  id: v.id("tokens"),
  kind: v.union(v.literal("person"), v.literal("service")),
  name: v.string(),
  principal: v.string(),
  hint: v.string(),
  can: v.union(v.array(grantEntry), v.null()),
  createdBy: v.string(),
  createdAt: v.number(),
  lastUsedAt: v.union(v.number(), v.null()),
  revokedAt: v.union(v.number(), v.null()),
});

export const tokens = viewerQuery({
  args: {},
  returns: v.array(tokenV),
  handler: async (ctx) => {
    const mine = await ctx.db
      .query("tokens")
      .withIndex("by_principal", (q) => q.eq("principal", ctx.caller.principal))
      .take(200);
    const services =
      ctx.caller.role === "owner"
        ? await ctx.db
            .query("tokens")
            .withIndex("by_kind", (q) => q.eq("kind", "service"))
            .take(200)
        : [];
    return [...mine, ...services].map((t) => ({
      id: t._id,
      kind: t.kind,
      name: t.name,
      principal: t.principal,
      hint: t.hint,
      can: t.can ?? null,
      createdBy: t.createdBy,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt ?? null,
      revokedAt: t.revokedAt ?? null,
    }));
  },
});

export const storeToken = internalMutation({
  args: {
    kind: v.union(v.literal("person"), v.literal("service")),
    name: v.string(),
    can: v.optional(v.array(grantEntry)),
    hash: v.string(),
    hint: v.string(),
  },
  returns: v.object({ principal: v.string() }),
  handler: async (ctx, a) => {
    const caller = await viewerCaller(ctx);
    const name = a.name.trim();
    if (name.length < 1 || name.length > 64)
      fail("invalid_request", "A token name is 1 to 64 characters.");
    let principal = caller.principal;
    if (a.kind === "service") {
      if (!can(caller, null, "manage")) fail("forbidden", "Only owners create service keys.");
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) {
        fail(
          "invalid_request",
          "A service name is lowercase letters, digits and hyphens, a letter first.",
        );
      }
      principal = `service:${name}`;
      const active = await ctx.db
        .query("tokens")
        .withIndex("by_principal", (q) => q.eq("principal", principal))
        .take(50);
      if (active.some((t) => !t.revokedAt))
        fail("conflict", `service:${name} already has a live key.`);
      for (const g of a.can ?? [])
        if (g.channel !== "*" && !isTaskScope(g.channel)) channelScope(g.channel);
    }
    await ctx.db.insert("tokens", {
      kind: a.kind,
      name,
      principal,
      hash: a.hash,
      hint: a.hint,
      ...(a.kind === "service" ? { can: a.can ?? [] } : {}),
      createdBy: caller.actor,
      createdAt: Date.now(),
    });
    return { principal };
  },
});

/** Makes a token and shows it once. Only its SHA-256 is stored. */
export const createToken = action({
  args: {
    kind: v.union(v.literal("person"), v.literal("service")),
    name: v.string(),
    can: v.optional(v.array(v.object({ channel: v.string(), can: v.array(permission) }))),
  },
  returns: v.object({ token: v.string(), principal: v.string() }),
  handler: async (ctx, a): Promise<{ token: string; principal: string }> => {
    const token = `${a.kind === "person" ? "fpt" : "fsk"}_${base64urlnopad.encode(randomBytes(32))}`;
    const { principal } = await ctx.runMutation(internal.people.storeToken, {
      kind: a.kind,
      name: a.name,
      ...(a.can ? { can: a.can } : {}),
      hash: sha256Hex(token),
      hint: token.slice(-4),
    });
    return { token, principal };
  },
});

export const revokeToken = viewerMutation({
  args: { id: v.id("tokens") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const t = await ctx.db.get(a.id);
    if (!t) fail("not_found", "No such token.");
    const allowed =
      t.principal === ctx.caller.principal || (t.kind === "service" && ctx.caller.role === "owner");
    if (!allowed) fail("forbidden", "You cannot revoke this token.");
    if (t.revokedAt) return null;
    const now = Date.now();
    await ctx.db.patch(t._id, { revokedAt: now });
    // A service with no live key leaves every channel. A new key for the same name must be
    // added to channels again, so a re-made key never inherits private channels.
    if (t.kind === "service" && !(await liveServiceKey(ctx.db, t.principal))) {
      const cursor = await dropMemberships(ctx.db, t.principal, now + 1, null);
      if (cursor !== null) {
        await ctx.scheduler.runAfter(0, internal.people.dropServiceMemberships, {
          principal: t.principal,
          before: now + 1,
          cursor,
        });
      }
    }
    return null;
  },
});

/**
 * Continues removing a revoked service's channel memberships, a page per run. Rows added
 * after the revoke (for a new key) are kept.
 */
export const dropServiceMemberships = internalMutation({
  args: { principal: v.string(), before: v.number(), cursor: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const cursor = await dropMemberships(ctx.db, a.principal, a.before, a.cursor);
    if (cursor !== null) {
      await ctx.scheduler.runAfter(0, internal.people.dropServiceMemberships, { ...a, cursor });
    }
    return null;
  },
});
