// Channel members: who is in a members-only channel, and the rules for changing it
// (docs/plans/board/05-identity-access.md#channels-and-members).
//
// An everyone channel (no memberCount) has no rows: every person counts as a member. A
// members-only channel keeps one row per member in channelMembers, keyed by principal, so an
// agent profile (user:toan+claude) uses its person's memberships.
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { type ChannelAccess, memberRow, principalPasses, privateOnPath } from "./access";
import type { BoardWrite } from "./board";
import { can, type Caller, grantsAllow, principalOf } from "./caller";
import { fail } from "./errors";
import * as check from "./validate";

type Reader = GenericDatabaseReader<DataModel>;
type Writer = GenericDatabaseWriter<DataModel>;

export type ChannelKind = "everyone" | "members";
export type Visibility = "public" | "private";

export function kindOf(c: Doc<"channels">): ChannelKind {
  return c.memberCount === undefined ? "everyone" : "members";
}

export function visibilityOf(c: Doc<"channels">): Visibility {
  return c.visibility ?? "public";
}

export async function channelDoc(
  db: Reader,
  boardId: Id<"boards">,
  path: string,
): Promise<Doc<"channels"> | null> {
  return await db
    .query("channels")
    .withIndex("by_board_path", (q) => q.eq("boardId", boardId).eq("path", path))
    .unique();
}

/** Channels strictly under a path ("eng" -> "eng/..."). "/" is 0x2F and "0" is 0x30. */
export function underPath(db: Reader, boardId: Id<"boards">, path: string) {
  return db
    .query("channels")
    .withIndex("by_board_path", (q) =>
      q.eq("boardId", boardId).gt("path", `${path}/`).lt("path", `${path}0`),
    );
}

/** Is this principal a member? Every person is a member of an everyone channel. */
export async function isMember(
  db: Reader,
  c: Doc<"channels">,
  principal: string,
): Promise<boolean> {
  if (kindOf(c) === "everyone") return principal.startsWith("user:");
  return (await memberRow(db, c.boardId, c.path, principal)) !== null;
}

/**
 * Channel managers change visibility and remove others: the channel's creator, board owners,
 * and services whose key has manage there. Only while they can see the channel.
 */
export function isChannelManager(caller: Caller, c: Doc<"channels">): boolean {
  if (!can(caller, c.path, "read")) return false;
  if (can(caller, c.path, "manage")) return true;
  return principalOf(c.createdBy) === caller.principal;
}

/** Agent profiles use their person's memberships but do not change them (a default, not a lock). */
export function refuseProfile(caller: Caller): void {
  if (caller.profile !== null) {
    fail(
      "forbidden",
      "An agent profile cannot change channel membership or settings. Its person can.",
    );
  }
}

/** A service's live key, or null when every key it had is revoked. */
export async function liveServiceKey(db: Reader, principal: string): Promise<Doc<"tokens"> | null> {
  const keys = await db
    .query("tokens")
    .withIndex("by_principal", (q) => q.eq("principal", principal))
    .take(50);
  return keys.find((k) => k.kind === "service" && !k.revokedAt) ?? null;
}

async function personByHandle(db: Reader, handle: string): Promise<Doc<"people"> | null> {
  return await db
    .query("people")
    .withIndex("by_handle", (q) => q.eq("handle", handle))
    .unique();
}

/** Is this member active: a person who is not disabled, or a service with a live key? */
export async function activePrincipal(db: Reader, principal: string): Promise<boolean> {
  if (principal.startsWith("user:")) {
    const person = await personByHandle(db, principal.slice("user:".length));
    return person !== null && person.disabledAt === undefined;
  }
  return (await liveServiceKey(db, principal)) !== null;
}

/** Does the channel have an active member other than `except`? Stops at the first one. */
export async function hasOtherActiveMember(
  db: Reader,
  c: Doc<"channels">,
  except: string,
): Promise<boolean> {
  for await (const row of db
    .query("channelMembers")
    .withIndex("by_board_channel_principal", (q) =>
      q.eq("boardId", c.boardId).eq("channel", c.path),
    )) {
    if (row.principal !== except && (await activePrincipal(db, row.principal))) return true;
  }
  return false;
}

export interface ResolvedMember {
  principal: string;
  /** For services: its live key's grants give no read on the channel. */
  noAccess: boolean;
}

/**
 * Checks people and services to add to a channel: each must exist and be active, and must
 * already be in every private channel above this one. Returns them as principals, once each.
 */
export async function resolveMembers(
  w: BoardWrite,
  path: string,
  raw: readonly string[],
): Promise<ResolvedMember[]> {
  if (raw.length > check.LIMITS.membersPerCall) {
    fail("too_large", `Add at most ${check.LIMITS.membersPerCall} people and services at a time.`);
  }
  const above = privateOnPath(w.caller.access!, path).filter((p) => p !== path);
  const out: ResolvedMember[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const principal = check.memberPrincipal(value);
    if (seen.has(principal)) continue;
    seen.add(principal);
    const name = principal.slice(principal.indexOf(":") + 1);
    let noAccess = false;
    if (principal.startsWith("user:")) {
      const person = await personByHandle(w.db, name);
      if (!person) fail("invalid_request", `No person @${name}.`);
      if (person.disabledAt !== undefined) fail("invalid_request", `@${name} is disabled.`);
    } else {
      const key = await liveServiceKey(w.db, principal);
      if (!key) fail("invalid_request", `No service ${name} with a live key.`);
      noAccess = !grantsAllow(key.can ?? [], path, "read");
    }
    for (const parent of above) {
      if (!(await memberRow(w.db, w.board._id, parent, principal))) {
        fail("invalid_request", `Add ${name} to #${parent} first.`);
      }
    }
    out.push({ principal, noAccess });
  }
  return out;
}

/** Adds a member row unless there is one. Returns whether it added one. */
export async function insertMember(
  w: BoardWrite,
  path: string,
  principal: string,
  addedBy: string = w.caller.actor,
): Promise<boolean> {
  if (await memberRow(w.db, w.board._id, path, principal)) return false;
  await w.db.insert("channelMembers", {
    boardId: w.board._id,
    channel: path,
    principal,
    addedBy,
    addedAt: w.now,
  });
  return true;
}

/** Moves a members-only channel's memberCount by delta (never below 0). */
export async function bumpCount(db: Writer, c: Doc<"channels">, delta: number): Promise<void> {
  if (delta === 0 || c.memberCount === undefined) return;
  const fresh = (await db.get(c._id))!;
  await db.patch(c._id, { memberCount: Math.max(0, (fresh.memberCount ?? 0) + delta) });
}

/**
 * Removes a principal from a channel. Leaving or losing a private channel also removes them
 * from every channel under it: they could no longer see those. Returns whether a row went.
 */
export async function removeMemberRows(
  w: BoardWrite,
  c: Doc<"channels">,
  principal: string,
): Promise<boolean> {
  const row = await memberRow(w.db, w.board._id, c.path, principal);
  if (!row) return false;
  await w.db.delete(row._id);
  await bumpCount(w.db, c, -1);
  if (visibilityOf(c) === "private") {
    for (;;) {
      const below = await w.db
        .query("channelMembers")
        .withIndex("by_principal_board_channel", (q) =>
          q
            .eq("principal", principal)
            .eq("boardId", w.board._id)
            .gt("channel", `${c.path}/`)
            .lt("channel", `${c.path}0`),
        )
        .take(200);
      for (const sub of below) {
        await w.db.delete(sub._id);
        const subChannel = await channelDoc(w.db, w.board._id, sub.channel);
        if (subChannel) await bumpCount(w.db, subChannel, -1);
        if (principal === w.caller.principal) w.caller.access!.memberOf.delete(sub.channel);
      }
      if (below.length < 200) break;
    }
  }
  if (principal === w.caller.principal) w.caller.access!.memberOf.delete(c.path);
  return true;
}

/**
 * Turns an everyone channel into a members-only one: a row for every person who can see it
 * (disabled ones too, so they keep the channel if they come back), then memberCount. Under a
 * private channel, only that channel's members count. Reads people in batches and refuses
 * rather than leave anyone out.
 */
export async function limitToMembers(w: BoardWrite, c: Doc<"channels">): Promise<number> {
  if (kindOf(c) !== "everyone") return c.memberCount ?? 0;
  const BATCH = 500;
  let scanned = 0;
  let members = 0;
  let after = 0;
  for (;;) {
    const page = await w.db
      .query("people")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
      .take(BATCH);
    for (const p of page) {
      if (++scanned > check.LIMITS.limitToMembers) {
        fail(
          "too_large",
          `#${c.path} has more than ${check.LIMITS.limitToMembers} people to keep. It stays open to everyone.`,
        );
      }
      const principal = `user:${p.handle}`;
      if (!(await principalPasses(w.db, w.board._id, w.caller.access!, c.path, principal))) {
        continue;
      }
      await insertMember(w, c.path, principal);
      members++;
    }
    if (page.length < BATCH) break;
    after = page.at(-1)!._creationTime;
  }
  await w.db.patch(c._id, { memberCount: members, visibility: visibilityOf(c), updatedAt: w.now });
  return members;
}

/**
 * The people who count as members of an everyone channel: every person who is not disabled
 * (with `disabled`, those too) and is in every private channel above it.
 */
export async function everyonePeople(
  db: Reader,
  boardId: Id<"boards">,
  access: ChannelAccess,
  path: string,
  disabled = false,
): Promise<Doc<"people">[]> {
  const people = await db.query("people").take(check.LIMITS.limitToMembers);
  const out: Doc<"people">[] = [];
  for (const p of people) {
    if (!disabled && p.disabledAt !== undefined) continue;
    if (!(await principalPasses(db, boardId, access, path, `user:${p.handle}`))) continue;
    out.push(p);
  }
  return out;
}

/**
 * Deletes a principal's member rows added before `before`, on every board, one page at a
 * time (for a service whose last key was revoked). Returns the next page's cursor, or null
 * when done.
 */
export async function dropMemberships(
  db: Writer,
  principal: string,
  before: number,
  cursor: string | null,
): Promise<string | null> {
  const page = await db
    .query("channelMembers")
    .withIndex("by_principal_board_channel", (q) => q.eq("principal", principal))
    .paginate({ numItems: 200, cursor });
  for (const row of page.page) {
    if (row.addedAt >= before) continue;
    await db.delete(row._id);
    const c = await channelDoc(db, row.boardId, row.channel);
    if (c) await bumpCount(db, c, -1);
  }
  return page.isDone ? null : page.continueCursor;
}
