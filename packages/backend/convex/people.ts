// People who may sign in, email invitations, and API tokens: person tokens (act as you,
// optionally through a profile such as "claude") and service keys (act as service:<name>,
// with listed access). The invite page itself is in invites.ts.
import { base64urlnopad } from "@scure/base";
import { randomBytes } from "@noble/hashes/utils.js";
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { createAuth } from "./auth";
import { inviteStatus, newInviteToken } from "./invites";
import { can, viewerCaller } from "./lib/caller";
import { emailConfig } from "./lib/email";
import { fail } from "./lib/errors";
import { viewerMutation, viewerQuery } from "./lib/functions";
import { sha256Hex } from "./lib/hash";
import { insertPersonRow, normalizeEmail } from "./lib/people";
import { channelScope } from "./lib/validate";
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

/** Does this email belong to a person who may sign in (exists and is not disabled)? */
export const canSignIn = internalQuery({
  args: { email: v.string() },
  returns: v.boolean(),
  handler: async (ctx, a) => {
    const p = await ctx.db
      .query("people")
      .withIndex("by_email", (q) => q.eq("email", a.email.trim().toLowerCase()))
      .unique();
    return p !== null && p.disabledAt === undefined;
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

/** Owners add a person who can then sign in with this email and password. */
export const addPerson = action({
  args: { email: v.string(), name: v.string(), password: v.string(), role },
  returns: v.object({ handle: v.string() }),
  handler: async (ctx, a): Promise<{ handle: string }> => {
    const isOwner: boolean = await ctx.runQuery(internal.people.viewerIsOwner, {});
    if (!isOwner) fail("forbidden", "Only owners add people.");
    const email = a.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      fail("invalid_request", "That is not an email address.");
    if (a.password.length < 12) fail("invalid_request", "A password is at least 12 characters.");
    const existing = await ctx.runQuery(internal.people.personByEmail, { email });
    if (existing) fail("conflict", `${email} already has access as ${existing.handle}.`);
    let userId: string;
    try {
      const auth = createAuth(ctx, { allowSignUp: true });
      const { user } = await auth.api.signUpEmail({
        body: { email, password: a.password, name: a.name.trim() || email },
      });
      userId = user.id;
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      fail(
        "invalid_request",
        error instanceof Error ? error.message : "Could not create the account.",
      );
    }
    const handle: string = await ctx.runMutation(internal.people.insertPerson, {
      authUserId: userId,
      email,
      name: a.name.trim() || email,
      role: a.role,
    });
    return { handle };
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
    await ctx.db.patch(p._id, { role: a.role });
    return null;
  },
});

/** Owners take away (or give back) a person's access. Their tokens stop working too. */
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
      await ctx.db.patch(p._id, { disabledAt: Date.now() });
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
    const stored: { id: Id<"invites">; expiresAt: number; replaced: Id<"invites">[] } =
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
      await ctx.runMutation(internal.invites.discard, { id: stored.id, restore: stored.replaced });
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

/** The owner's list of invitations, newest first: pending, accepted and expired. */
export const invites = viewerQuery({
  args: {},
  returns: v.array(inviteRowV),
  handler: async (ctx) => {
    if (ctx.caller.role !== "owner") return [];
    const rows = await ctx.db.query("invites").withIndex("by_created").order("desc").take(200);
    const now = Date.now();
    const out = [];
    for (const i of rows) {
      const status = inviteStatus(i, now);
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
    return out;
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
      await ctx.runMutation(internal.invites.unrotate, { id: a.id, previous: rotated.previous });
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
      for (const g of a.can ?? []) if (g.channel !== "*") channelScope(g.channel);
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
    if (!t.revokedAt) await ctx.db.patch(t._id, { revokedAt: Date.now() });
    return null;
  },
});
