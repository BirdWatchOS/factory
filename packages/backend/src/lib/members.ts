// Channel members: who is in a members-only channel, and the rules for changing it
// (docs/plans/board/05-identity-access.md#channels-and-members).
//
// An everyone channel (no memberCount) has no rows: every person counts as a member. A
// members-only channel keeps one row per member in channel_members, keyed by principal, so an
// agent profile (user:toan+claude) uses its person's memberships.
//
// Paths compare byte by byte (collate "C"), so "eng/..." sorts between "eng/" and "eng0" whatever
// the database's own collation is.
import type { Channel, ChannelMember, Person, Token } from "../db/rows";
import { type Db, sql } from "../db/sql";
import { type ChannelAccess, markLeft, memberRow, privateOnPath } from "./access";
import type { BoardWrite } from "./board";
import { can, type Caller, grantsAllow, principalOf } from "./caller";
import { fail } from "./errors";
import { isListedOn, listedOn } from "./people";
import * as check from "./validate";

type Reader = Db;
type Writer = Db;

export type ChannelKind = "everyone" | "members";
export type Visibility = "public" | "private";

export function kindOf(c: Channel): ChannelKind {
  return c.memberCount === null ? "everyone" : "members";
}

export function visibilityOf(c: Channel): Visibility {
  return c.visibility ?? "public";
}

export async function channelDoc(
  db: Reader,
  boardId: string,
  path: string,
): Promise<Channel | null> {
  return await db.maybe<Channel>(
    sql`select * from channels where board_id = ${boardId} and path = ${path}`,
  );
}

/**
 * Channels strictly under a path ("eng" -> "eng/..."), in path order: first() the first one or
 * null, take(n) up to n. "/" is 0x2F and "0" is 0x30.
 */
export function underPath(db: Reader, boardId: string, path: string) {
  const below = async (limit: number): Promise<Channel[]> =>
    await db.many<Channel>(
      sql`select * from channels
          where board_id = ${boardId}
            and path collate "C" > ${`${path}/`} and path collate "C" < ${`${path}0`}
          order by path collate "C" limit ${limit}`,
    );
  return {
    first: async (): Promise<Channel | null> => (await below(1))[0] ?? null,
    take: below,
  };
}

/** Is this principal a member? Every person is a member of an everyone channel. */
export async function isMember(db: Reader, c: Channel, principal: string): Promise<boolean> {
  if (kindOf(c) === "everyone") return principal.startsWith("user:");
  return (await memberRow(db, c.boardId, c.path, principal)) !== null;
}

/**
 * Channel managers change visibility and remove others: the channel's creator, board owners,
 * and services whose key has manage there. Only while they can see the channel.
 */
export function isChannelManager(caller: Caller, c: Channel): boolean {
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

/**
 * The live key of each of these services, by principal: its oldest key that is not revoked.
 * A service whose every key is revoked is missing from the map.
 */
export async function liveServiceKeys(
  db: Reader,
  principals: readonly string[],
): Promise<Map<string, Token>> {
  if (principals.length === 0) return new Map();
  const keys = await db.many<Token>(
    sql`select distinct on (principal) * from tokens
        where principal = any(${[...principals]}::text[])
          and kind = 'service' and revoked_at is null
        order by principal, created_at, id`,
  );
  return new Map(keys.map((k) => [k.principal, k]));
}

/** A service's live key, or null when every key it had is revoked. */
export async function liveServiceKey(db: Reader, principal: string): Promise<Token | null> {
  return (await liveServiceKeys(db, [principal])).get(principal) ?? null;
}

async function personByHandle(db: Reader, handle: string): Promise<Person | null> {
  return await db.maybe<Person>(sql`select * from people where handle = ${handle}`);
}

/** Is this member active: a person who is not disabled, or a service with a live key? */
export async function activePrincipal(db: Reader, principal: string): Promise<boolean> {
  if (principal.startsWith("user:")) {
    const person = await personByHandle(db, principal.slice("user:".length));
    return person !== null && person.disabledAt === null;
  }
  return (await liveServiceKey(db, principal)) !== null;
}

/**
 * Does the channel have an active member other than `except`? One query that stops at the
 * first one, with activePrincipal's rule: a person who is not disabled, or a service with a
 * live key.
 */
export async function hasOtherActiveMember(
  db: Reader,
  c: Channel,
  except: string,
): Promise<boolean> {
  const row = await db.one<{ found: boolean }>(
    sql`select exists (
          select 1 from channel_members m
          where m.board_id = ${c.boardId} and m.channel = ${c.path} and m.principal <> ${except}
            and case
              when starts_with(m.principal, 'user:') then exists (
                select 1 from people p
                where p.handle = substr(m.principal, 6) and p.disabled_at is null
              )
              else exists (
                select 1 from tokens t
                where t.principal = m.principal and t.kind = 'service' and t.revoked_at is null
              )
            end
        ) as found`,
  );
  return row.found;
}

export interface ResolvedMember {
  principal: string;
  /** For services: its live key's grants give no read on the channel. */
  noAccess: boolean;
}

/**
 * Checks people and services to add to a channel: each must exist, be listed on the board and
 * be active, and must already be in every private channel above this one. Returns them as
 * principals, once each. The path must be loaded into the writer's access cache.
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
      // A load-test person of another board is not listed here (lib/people.ts listedOn).
      if (!person || !isListedOn(person, w.board.id)) {
        fail("invalid_request", `No person @${name}.`);
      }
      if (person.disabledAt !== null) fail("invalid_request", `@${name} is disabled.`);
    } else {
      const key = await liveServiceKey(w.db, principal);
      if (!key) fail("invalid_request", `No service ${name} with a live key.`);
      noAccess = !grantsAllow(key.can ?? [], path, "read");
    }
    for (const parent of above) {
      if (!(await memberRow(w.db, w.board.id, parent, principal))) {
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
  if (await memberRow(w.db, w.board.id, path, principal)) return false;
  await w.db.insert("channel_members", {
    boardId: w.board.id,
    channel: path,
    principal,
    addedBy,
    addedAt: w.now,
  });
  return true;
}

/** Moves a members-only channel's memberCount by delta (never below 0). */
export async function bumpCount(db: Writer, c: Channel, delta: number): Promise<void> {
  if (delta === 0 || c.memberCount === null) return;
  await db.exec(
    sql`update channels set member_count = greatest(0, coalesce(member_count, 0) + ${delta})
        where id = ${c.id}`,
  );
}

/**
 * Removes a principal from a channel. Leaving or losing a private channel also removes them
 * from every channel under it: they could no longer see those. Returns whether a row went.
 */
export async function removeMemberRows(
  w: BoardWrite,
  c: Channel,
  principal: string,
): Promise<boolean> {
  const row = await memberRow(w.db, w.board.id, c.path, principal);
  if (!row) return false;
  await w.db.delete("channel_members", row.id);
  await bumpCount(w.db, c, -1);
  if (visibilityOf(c) === "private") {
    const below = await w.db.many<{ channel: string }>(
      sql`delete from channel_members
          where principal = ${principal} and board_id = ${w.board.id}
            and channel collate "C" > ${`${c.path}/`} and channel collate "C" < ${`${c.path}0`}
          returning channel`,
    );
    if (below.length > 0) {
      // One row per channel went, so each members-only channel under it loses one member.
      await w.db.exec(
        sql`update channels set member_count = greatest(0, member_count - 1)
            where board_id = ${w.board.id} and path = any(${below.map((b) => b.channel)}::text[])
              and member_count is not null`,
      );
      if (principal === w.caller.principal) {
        markLeft(
          w.caller.access!,
          below.map((b) => b.channel),
        );
      }
    }
  }
  // The caller's own access cache: the private channels they left now hide from them.
  if (principal === w.caller.principal) markLeft(w.caller.access!, [c.path]);
  return true;
}

/**
 * Which of these principals are in every private channel on the path (the channel itself
 * included), in one query: lib/access.ts principalPasses for many principals at once.
 */
async function passingPrincipals(
  db: Reader,
  boardId: string,
  access: ChannelAccess,
  path: string,
  principals: readonly string[],
): Promise<Set<string>> {
  const above = privateOnPath(access, path);
  if (above.length === 0 || principals.length === 0) return new Set(principals);
  const rows = await db.many<{ principal: string }>(
    sql`select principal from channel_members
        where board_id = ${boardId} and channel = any(${above}::text[])
          and principal = any(${[...principals]}::text[])
        group by principal
        having count(*) = ${above.length}`,
  );
  return new Set(rows.map((r) => r.principal));
}

/**
 * Turns an everyone channel into a members-only one: a row for every person who can see it
 * (disabled ones too, so they keep the channel if they come back), then memberCount. Under a
 * private channel, only that channel's members count. Load-test people of other boards never
 * count (lib/people.ts listedOn). Reads people in batches, oldest first, and refuses rather than
 * leave anyone out.
 */
export async function limitToMembers(w: BoardWrite, c: Channel): Promise<number> {
  if (kindOf(c) !== "everyone") return c.memberCount ?? 0;
  const BATCH = 500;
  let scanned = 0;
  let members = 0;
  let after: { createdAt: number; id: string } | null = null;
  for (;;) {
    const page: Person[] = await w.db.many<Person>(
      sql`select * from people p
          where ${listedOn(w.board.id)}
            ${after === null ? sql.empty : sql`and (created_at, id) > (${after.createdAt}, ${after.id})`}
          order by created_at, id limit ${BATCH}`,
    );
    scanned += page.length;
    if (scanned > check.LIMITS.limitToMembers) {
      fail(
        "too_large",
        `#${c.path} has more than ${check.LIMITS.limitToMembers} people to keep. It stays open to everyone.`,
      );
    }
    const principals = page.map((p) => `user:${p.handle}`);
    const passing = await passingPrincipals(w.db, w.board.id, w.caller.access!, c.path, principals);
    const kept = principals.filter((p) => passing.has(p));
    if (kept.length > 0) {
      // insertMember for each: a row unless there is one.
      await w.db.exec(
        sql`insert into channel_members (board_id, channel, principal, added_by, added_at)
            select ${w.board.id}::uuid, ${c.path}::text, p, ${w.caller.actor}::text, ${w.now}::bigint
            from unnest(${kept}::text[]) as p
            on conflict (board_id, channel, principal) do nothing`,
      );
    }
    members += kept.length;
    if (page.length < BATCH) break;
    const last = page.at(-1)!;
    after = { createdAt: last.createdAt, id: last.id };
  }
  await w.db.patch("channels", c.id, {
    memberCount: members,
    visibility: visibilityOf(c),
    updatedAt: w.now,
  });
  return members;
}

/**
 * The people who count as members of an everyone channel: every person listed on the board
 * (lib/people.ts listedOn) who is not disabled (with `disabled`, those too) and is in every
 * private channel above it.
 */
export async function everyonePeople(
  db: Reader,
  boardId: string,
  access: ChannelAccess,
  path: string,
  disabled = false,
): Promise<Person[]> {
  const people = await db.many<Person>(
    sql`select * from people p where ${listedOn(boardId)}
        order by created_at, id limit ${check.LIMITS.limitToMembers}`,
  );
  const candidates = people.filter((p) => disabled || p.disabledAt === null);
  const passing = await passingPrincipals(
    db,
    boardId,
    access,
    path,
    candidates.map((p) => `user:${p.handle}`),
  );
  return candidates.filter((p) => passing.has(`user:${p.handle}`));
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
  const PAGE = 200;
  // The cursor is the last row's [boardId, channel]: rows go in (board_id, channel) order.
  const from = cursor === null ? null : (JSON.parse(cursor) as [string, string]);
  const page = await db.many<ChannelMember>(
    sql`select * from channel_members
        where principal = ${principal}
          ${from === null ? sql.empty : sql`and (board_id, channel) > (${from[0]}, ${from[1]})`}
        order by board_id, channel limit ${PAGE}`,
  );
  const gone = page.filter((row) => row.addedAt < before);
  if (gone.length > 0) {
    await db.exec(
      sql`delete from channel_members where id = any(${gone.map((r) => r.id)}::uuid[])`,
    );
    // bumpCount(-1) on each channel that lost its row.
    await db.exec(
      sql`update channels c set member_count = greatest(0, c.member_count - 1)
          from unnest(${gone.map((r) => r.boardId)}::uuid[], ${gone.map((r) => r.channel)}::text[])
            as d(board_id, channel)
          where c.board_id = d.board_id and c.path = d.channel and c.member_count is not null`,
    );
  }
  if (page.length < PAGE) return null;
  const last = page.at(-1)!;
  return JSON.stringify([last.boardId, last.channel]);
}
