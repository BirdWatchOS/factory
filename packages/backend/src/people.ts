// People who may sign in, email invitations, and API tokens: person tokens (act as you,
// optionally through a profile such as "claude") and service keys (act as service:<name>,
// with listed access). The invite page itself is in invites.ts.
import { base64urlnopad } from "@scure/base";
import { randomBytes } from "@noble/hashes/utils.js";
import * as z from "zod";

import type { Actor, Invite, Person, Token } from "./db/rows";
import { sql } from "./db/sql";
import { action, internalMutation, internalQuery, type MutationCtx } from "./functions";
import { sendInvite } from "./emails";
import {
  discard,
  type InviterCache,
  liveStatus,
  newInviteToken,
  revokeInvitesBy,
  rotate,
  store,
  unrotate,
  viewerOwner,
} from "./invites";
import { audit } from "./lib/audit";
import { endSessions } from "./lib/authUsers";
import { can, viewerCaller } from "./lib/caller";
import { emailConfig } from "./lib/email";
import { fail } from "./lib/errors";
import { viewerMutation, viewerQuery } from "./lib/functions";
import { sha256Hex } from "./lib/hash";
import { dropMemberships, liveServiceKey } from "./lib/members";
import {
  insertPersonRow,
  isUndeliverable,
  listedOn,
  normalizeEmail,
  personName,
  refuseLoadTestPerson,
} from "./lib/people";
import { channelScope } from "./lib/validate";
import { isTaskScope } from "./lib/scope";
import { grantEntry, permission } from "./lib/validators";
import { boardTopic, peopleTopic } from "./realtime";

const role = z.union([z.literal("owner"), z.literal("member")]);

/** Adds a person row for a Better Auth user. Returns the handle. */
export const insertPerson = internalMutation({
  args: { authUserId: z.string(), email: z.string(), name: z.string(), role },
  returns: z.string(),
  handler: async (ctx, a) => {
    const handle = await insertPersonRow(ctx.db, a);
    ctx.changed(peopleTopic());
    return handle;
  },
});

export const personByEmail = internalQuery({
  args: { email: z.string() },
  returns: z.union([z.null(), z.strictObject({ handle: z.string(), role })]),
  handler: async (ctx, a) => {
    const p = await ctx.db.maybe<Pick<Person, "handle" | "role">>(
      sql`select handle, role from people where email = ${a.email.toLowerCase()}`,
    );
    return p ? { handle: p.handle, role: p.role } : null;
  },
});

/**
 * People with access. Owners also see emails and disabled people (with disabledAt). Load-test
 * people (lib/people.ts listedOn) are never listed: Settings is one page for every board.
 */
export const list = viewerQuery({
  args: {},
  returns: z.array(
    z.strictObject({
      handle: z.string(),
      name: z.string(),
      email: z.union([z.string(), z.null()]),
      role,
      createdAt: z.number(),
      disabledAt: z.number().optional(),
      lastSeenAt: z.number().optional(),
    }),
  ),
  handler: async (ctx) => {
    const people = await ctx.db.many<Person>(
      sql`select * from people p where ${listedOn(null)} order by created_at, id limit 500`,
    );
    const owner = ctx.caller.role === "owner";
    const actors = await ctx.db.many<Pick<Actor, "actor" | "lastSeenAt">>(
      sql`select actor, last_seen_at from actors
          where actor = any(${people.map((p) => `user:${p.handle}`)}::text[])`,
    );
    const lastSeen = new Map(actors.map((a) => [a.actor, a.lastSeenAt]));
    const rows = [];
    for (const p of people) {
      if (p.disabledAt !== null && !owner) continue;
      const seenAt = lastSeen.get(`user:${p.handle}`);
      rows.push({
        handle: p.handle,
        name: p.name,
        email: owner ? p.email : null,
        role: p.role,
        createdAt: p.createdAt,
        ...(p.disabledAt !== null ? { disabledAt: p.disabledAt } : {}),
        ...(seenAt !== undefined ? { lastSeenAt: seenAt } : {}),
      });
    }
    return rows;
  },
});

export const setRole = viewerMutation({
  args: { handle: z.string(), role },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners change roles.");
    if (a.handle === ctx.caller.handle) fail("invalid_request", "You cannot change your own role.");
    const p = await ctx.db.maybe<Person>(sql`select * from people where handle = ${a.handle}`);
    if (!p) fail("not_found", `No person @${a.handle}.`);
    refuseLoadTestPerson(p);
    if (p.role === a.role) return null;
    await ctx.db.patch("people", p.id, { role: a.role });
    // An owner who becomes a member can no longer invite: their open invitations stop working.
    const invitesRevoked =
      a.role === "member" ? await revokeInvitesBy(ctx.db, `user:${p.handle}`, Date.now()) : 0;
    await audit(ctx, {
      actor: ctx.caller.actor,
      action: "person.role_changed",
      target: `user:${p.handle}`,
      details: { from: p.role, to: a.role, invitesRevoked },
    });
    ctx.changed(peopleTopic());
    return null;
  },
});

/**
 * Changes a person's display name: yours (no principal, or your own), or anyone's for a board
 * owner. principal is user:<handle>. The same rule as invitations: 1 to 100 characters.
 */
export const setName = viewerMutation({
  args: { name: z.string(), principal: z.string().optional() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const name = personName(a.name);
    const target = a.principal?.trim() || ctx.caller.principal;
    if (target !== ctx.caller.principal && ctx.caller.role !== "owner") {
      fail("forbidden", "Only owners change someone else's name.");
    }
    if (!target.startsWith("user:")) fail("invalid_request", "Only people have a name to change.");
    const p = await ctx.db.maybe<Person>(
      sql`select * from people where handle = ${target.slice("user:".length)}`,
    );
    if (!p) fail("not_found", `No person ${target}.`);
    refuseLoadTestPerson(p);
    if (p.name !== name) {
      await ctx.db.patch("people", p.id, { name });
      // Only an owner renaming someone else is an admin action.
      if (target !== ctx.caller.principal) {
        await audit(ctx, {
          actor: ctx.caller.actor,
          action: "person.renamed",
          target,
          details: { from: p.name, to: name },
        });
      }
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/**
 * Owners take away (or give back) a person's access. Their tokens stop working too. Disabling
 * also signs them out everywhere (their Better Auth sessions are deleted, so giving access back
 * never revives an old session) and withdraws the invitations they sent.
 */
export const setDisabled = viewerMutation({
  args: { handle: z.string(), disabled: z.boolean() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners disable people.");
    if (a.handle === ctx.caller.handle) fail("invalid_request", "You cannot disable yourself.");
    const p = await ctx.db.maybe<Person>(sql`select * from people where handle = ${a.handle}`);
    if (!p) fail("not_found", `No person @${a.handle}.`);
    refuseLoadTestPerson(p);
    if (a.disabled && p.disabledAt === null) {
      const now = Date.now();
      await ctx.db.patch("people", p.id, { disabledAt: now });
      const invitesRevoked = await revokeInvitesBy(ctx.db, `user:${p.handle}`, now);
      const sessionsEnded = await endSessions(ctx.db, p.authUserId);
      await audit(ctx, {
        actor: ctx.caller.actor,
        action: "person.disabled",
        target: `user:${p.handle}`,
        details: { invitesRevoked, sessionsEnded },
      });
      ctx.changed(peopleTopic());
    } else if (!a.disabled && p.disabledAt !== null) {
      await ctx.db.patch("people", p.id, { disabledAt: null });
      await audit(ctx, {
        actor: ctx.caller.actor,
        action: "person.restored",
        target: `user:${p.handle}`,
      });
      ctx.changed(peopleTopic());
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
  args: { email: z.string(), role },
  returns: z.strictObject({ id: z.string(), email: z.string(), expiresAt: z.number() }),
  handler: async (ctx, a): Promise<{ id: string; email: string; expiresAt: number }> => {
    const owner: { principal: string; name: string } = await ctx.runQuery(viewerOwner, {});
    const email = normalizeEmail(a.email);
    if (isUndeliverable(email)) {
      fail("invalid_request", "Addresses under .invalid never receive email.");
    }
    emailConfig();
    const token = newInviteToken();
    const stored: { id: string; expiresAt: number; replaced: string[]; at: number } =
      await ctx.runMutation(store, {
        email,
        role: a.role,
        tokenHash: sha256Hex(token),
        invitedBy: owner.principal,
        invitedByName: owner.name,
      });
    try {
      await ctx.runAction(sendInvite, {
        email,
        token,
        invitedByName: owner.name,
        role: a.role,
      });
    } catch (error) {
      await ctx.runMutation(discard, {
        id: stored.id,
        restore: stored.replaced,
        at: stored.at,
      });
      throw error;
    }
    return { id: stored.id, email, expiresAt: stored.expiresAt };
  },
});

const inviteRowV = z.strictObject({
  id: z.string(),
  email: z.string(),
  role,
  invitedBy: z.string(),
  invitedByName: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  lastSentAt: z.number(),
  acceptedAt: z.union([z.number(), z.null()]),
  status: z.union([z.literal("pending"), z.literal("accepted"), z.literal("expired")]),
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
  returns: z.array(inviteRowV),
  handler: async (ctx) => {
    if (ctx.caller.role !== "owner") return [];
    const [open, accepted] = await Promise.all([
      ctx.db.many<Invite>(
        sql`select * from invites where accepted_at is null and revoked_at is null
            order by created_at desc, id desc limit ${LIST_OPEN}`,
      ),
      ctx.db.many<Invite>(
        sql`select * from invites where accepted_at > 0
            order by accepted_at desc, created_at desc, id desc limit ${LIST_ACCEPTED}`,
      ),
    ]);
    const now = Date.now();
    const inviters: InviterCache = new Map();
    const out = [];
    for (const i of [...open, ...accepted]) {
      const status = await liveStatus(ctx.db, i, now, inviters);
      if (status === "revoked") continue;
      out.push({
        id: i.id,
        email: i.email,
        role: i.role,
        invitedBy: i.invitedBy,
        invitedByName: i.invitedByName,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
        lastSentAt: i.lastSentAt,
        acceptedAt: i.acceptedAt,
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
  args: { id: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners withdraw invitations.");
    const i = await ctx.db.get("invites", a.id);
    if (!i) fail("invite_not_found", "No such invitation.");
    if (i.acceptedAt !== null) fail("invite_used", "This invitation was already used.");
    if (i.revokedAt === null) {
      await ctx.db.patch("invites", i.id, { revokedAt: Date.now() });
      await audit(ctx, {
        actor: ctx.caller.actor,
        action: "invite.revoked",
        target: `invite:${i.id}`,
        details: { email: i.email, role: i.role },
      });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

/** Sends an invitation again with a new link and a new 7-day expiry (owners only). */
export const resendInvite = action({
  args: { id: z.string() },
  returns: z.strictObject({ id: z.string(), email: z.string(), expiresAt: z.number() }),
  handler: async (ctx, a): Promise<{ id: string; email: string; expiresAt: number }> => {
    await ctx.runQuery(viewerOwner, {});
    emailConfig();
    const token = newInviteToken();
    const rotated: {
      email: string;
      role: "owner" | "member";
      invitedByName: string;
      expiresAt: number;
      previous: { tokenHash: string; expiresAt: number; lastSentAt: number };
    } = await ctx.runMutation(rotate, { id: a.id, tokenHash: sha256Hex(token) });
    try {
      await ctx.runAction(sendInvite, {
        email: rotated.email,
        token,
        invitedByName: rotated.invitedByName,
        role: rotated.role,
      });
    } catch (error) {
      await ctx.runMutation(unrotate, {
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

const tokenV = z.strictObject({
  id: z.string(),
  kind: z.union([z.literal("person"), z.literal("service")]),
  name: z.string(),
  principal: z.string(),
  hint: z.string(),
  can: z.union([z.array(grantEntry), z.null()]),
  createdBy: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.union([z.number(), z.null()]),
  revokedAt: z.union([z.number(), z.null()]),
});

export const tokens = viewerQuery({
  args: {},
  returns: z.array(tokenV),
  handler: async (ctx) => {
    const mine = await ctx.db.many<Token>(
      sql`select * from tokens where principal = ${ctx.caller.principal}
          order by created_at, id limit 200`,
    );
    const services =
      ctx.caller.role === "owner"
        ? await ctx.db.many<Token>(
            sql`select * from tokens where kind = 'service' order by created_at, id limit 200`,
          )
        : [];
    return [...mine, ...services].map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      principal: t.principal,
      hint: t.hint,
      can: t.can,
      createdBy: t.createdBy,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
      revokedAt: t.revokedAt,
    }));
  },
});

export const storeToken = internalMutation({
  args: {
    kind: z.union([z.literal("person"), z.literal("service")]),
    name: z.string(),
    can: z.array(grantEntry).optional(),
    hash: z.string(),
    hint: z.string(),
  },
  returns: z.strictObject({ principal: z.string() }),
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
      const active = await ctx.db.many<Pick<Token, "revokedAt">>(
        sql`select revoked_at from tokens where principal = ${principal}
            order by created_at, id limit 50`,
      );
      if (active.some((t) => !t.revokedAt))
        fail("conflict", `service:${name} already has a live key.`);
      for (const g of a.can ?? [])
        if (g.channel !== "*" && !isTaskScope(g.channel)) channelScope(g.channel);
    }
    const stored = await ctx.db.insert("tokens", {
      kind: a.kind,
      name,
      principal,
      hash: a.hash,
      hint: a.hint,
      can: a.kind === "service" ? (a.can ?? []) : null,
      createdBy: caller.actor,
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
    // Never the token or its hash: the last 4 characters (hint) are what Settings shows.
    await audit(ctx, {
      actor: caller.actor,
      action: "token.created",
      target: `token:${stored.id}`,
      details: {
        kind: a.kind,
        name,
        principal,
        hint: a.hint,
        ...(a.kind === "service" ? { can: stored.can } : {}),
      },
    });
    ctx.changed(peopleTopic());
    return { principal };
  },
});

/** Makes a token and shows it once. Only its SHA-256 is stored. */
export const createToken = action({
  args: {
    kind: z.union([z.literal("person"), z.literal("service")]),
    name: z.string(),
    can: z.array(z.strictObject({ channel: z.string(), can: z.array(permission) })).optional(),
  },
  returns: z.strictObject({ token: z.string(), principal: z.string() }),
  handler: async (ctx, a): Promise<{ token: string; principal: string }> => {
    const token = `${a.kind === "person" ? "fpt" : "fsk"}_${base64urlnopad.encode(randomBytes(32))}`;
    const { principal } = await ctx.runMutation(storeToken, {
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
  args: { id: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const t = await ctx.db.get("tokens", a.id);
    if (!t) fail("not_found", "No such token.");
    const allowed =
      t.principal === ctx.caller.principal || (t.kind === "service" && ctx.caller.role === "owner");
    if (!allowed) fail("forbidden", "You cannot revoke this token.");
    if (t.revokedAt) return null;
    const now = Date.now();
    await ctx.db.patch("tokens", t.id, { revokedAt: now });
    await audit(ctx, {
      actor: ctx.caller.actor,
      action: "token.revoked",
      target: `token:${t.id}`,
      details: { kind: t.kind, name: t.name, principal: t.principal, hint: t.hint },
    });
    ctx.changed(peopleTopic());
    // A service with no live key leaves every channel. A new key for the same name must be
    // added to channels again, so a re-made key never inherits private channels.
    if (t.kind === "service" && !(await liveServiceKey(ctx.db, t.principal))) {
      // Every page in this transaction, so the revoke and the cleanup commit together.
      let cursor: string | null = null;
      do {
        cursor = await dropPage(ctx, t.principal, now + 1, cursor);
      } while (cursor !== null);
    }
    return null;
  },
});

/**
 * Removes one page of a principal's channel memberships added before `before`, and tells the
 * boards they were on. Returns the cursor of the next page, or null when none is left.
 */
async function dropPage(
  ctx: MutationCtx,
  principal: string,
  before: number,
  cursor: string | null,
): Promise<string | null> {
  const boards = await ctx.db.many<{ key: string }>(
    sql`select distinct b.key from channel_members m join boards b on b.id = m.board_id
        where m.principal = ${principal} and m.added_at < ${before}`,
  );
  const next = await dropMemberships(ctx.db, principal, before, cursor);
  for (const board of boards) ctx.changed(boardTopic(board.key));
  return next;
}
