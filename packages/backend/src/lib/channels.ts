// Channel management: creating channels with members, settings, joining and leaving, member
// lists and the channel browser (docs/plans/board/05-identity-access.md#channels-and-members).
import type { Board, Channel, ChannelMember, Person, RowPatch } from "../db/rows";
import { type Db, sql } from "../db/sql";
import { loadPaths, markPrivate, markPublic, openTo, privateOnPath, readableSql } from "./access";
import { audit, type AuditAction } from "./audit";
import type { BoardWrite } from "./board";
import { can, type Caller, grantsAllow, need, principalOf } from "./caller";
import { ensureChannel } from "./content";
import { fail } from "./errors";
import {
  bumpCount,
  channelDoc,
  everyonePeople,
  hasOtherActiveMember,
  insertMember,
  isChannelManager,
  isMember,
  kindOf,
  limitToMembers,
  liveServiceKeys,
  refuseProfile,
  removeMemberRows,
  resolveMembers,
  underPath,
  type Visibility,
  visibilityOf,
} from "./members";
import * as check from "./validate";

type Reader = Db;

function pathOk(path: string): boolean {
  try {
    check.channelPath(path);
    return true;
  } catch {
    return false;
  }
}

/** The channel, if the caller can see it; channel_not_found when it is missing or hidden. */
async function visibleChannel(w: BoardWrite, raw: string): Promise<Channel> {
  const path = check.channelPath(raw);
  const c = await channelDoc(w.db, w.board.id, path);
  if (c) await w.see(path);
  if (!c || !can(w.caller, path, "read")) fail("channel_not_found", `No channel #${path}.`);
  return c;
}

/** A channel as lists return it (the API's Channel). */
export function channelRow(c: Channel) {
  return {
    path: c.path,
    threadCount: c.threadCount,
    lastActivityAt: c.lastActivityAt,
    createdAt: c.createdAt,
    kind: kindOf(c),
    visibility: visibilityOf(c),
    topic: c.topic,
    description: c.description,
  };
}

/**
 * An audit log row for a change that decides who can read a channel (lib/audit.ts). Only private
 * channels' membership changes are recorded: anyone may join a public one, and the board's
 * events already list those.
 */
async function auditChannel(
  w: BoardWrite,
  action: AuditAction,
  path: string,
  visibility: Visibility,
  details: Record<string, unknown> = {},
  actor: string = w.caller.actor,
): Promise<void> {
  await audit(w.ctx, {
    actor,
    action,
    target: `channel:${w.board.key}/${path}`,
    details: { board: w.board.key, visibility, ...details },
  });
}

// ---------- create ----------

export interface CreateChannelInput {
  path: string;
  visibility?: Visibility;
  members?: string[];
  topic?: string;
  description?: string;
}

/**
 * Makes a channel. A bare path makes an everyone channel, and an existing readable path is
 * returned unchanged. visibility or members make a members-only channel: the creator plus
 * the people and services named. Any option on a path that exists is a conflict, and a path
 * hidden by a private channel is "taken".
 */
export async function createChannel(w: BoardWrite, input: CreateChannelInput) {
  const path = check.channelPath(input.path);
  const withOptions =
    input.visibility !== undefined ||
    input.members !== undefined ||
    input.topic !== undefined ||
    input.description !== undefined;
  const existing = await channelDoc(w.db, w.board.id, path);
  await w.see(path);
  if (existing) {
    if (!can(w.caller, path, "read")) fail("conflict", "That channel name is taken.");
    if (withOptions) fail("conflict", `#${path} already exists.`);
    return channelRow(existing);
  }
  // Check access to the path first, so errors below never name a hidden channel.
  need(w.caller, path, "post");
  need(w.caller, path, "read");
  const topic = check.channelTopic(input.topic);
  const description = check.channelDescription(input.description);
  const membersOnly = input.visibility !== undefined || input.members !== undefined;
  const resolved = membersOnly ? await resolveMembers(w, path, input.members ?? []) : [];
  const c = await ensureChannel(w, path, {
    topic,
    description,
    ...(membersOnly
      ? {
          members: {
            visibility: input.visibility ?? "public",
            principals: resolved.map((m) => m.principal),
          },
        }
      : {}),
  });
  if (visibilityOf(c) === "private") {
    const members = await w.db.many<{ principal: string }>(
      sql`select principal from channel_members where board_id = ${w.board.id} and channel = ${path}
          order by added_at, principal`,
    );
    await auditChannel(w, "channel.created", path, "private", {
      members: members.map((m) => m.principal),
    });
  }
  const noAccess = resolved.filter((m) => m.noAccess).map((m) => m.principal);
  return { ...channelRow(c), ...(noAccess.length > 0 ? { noAccess } : {}) };
}

// ---------- settings ----------

export interface UpdateChannelInput {
  path: string;
  topic?: string | null;
  description?: string | null;
  visibility?: Visibility;
  limitToMembers?: boolean;
}

/**
 * Changes a channel's topic, description or visibility, or limits an everyone channel to
 * members. Each change has its own rule; the event lists only what changed.
 */
export async function updateChannel(w: BoardWrite, input: UpdateChannelInput) {
  let c = await visibleChannel(w, input.path);
  const changed: Record<string, unknown> = {};
  const patch: RowPatch<"channels"> = {};

  if (input.limitToMembers === true && kindOf(c) === "everyone") {
    refuseProfile(w.caller);
    if (w.caller.role !== "owner") {
      fail("forbidden", "Only a board owner can limit a channel to members.");
    }
    changed.kind = "members";
    changed.memberCount = await limitToMembers(w, c);
    c = (await w.db.get("channels", c.id))!;
  }

  if (input.topic !== undefined || input.description !== undefined) {
    const member = await isMember(w.db, c, w.caller.principal);
    if (
      !can(w.caller, c.path, "post") ||
      !(kindOf(c) === "everyone" || member || isChannelManager(w.caller, c))
    ) {
      fail("forbidden", `Only members of #${c.path} can change its topic and description.`);
    }
    if (input.topic !== undefined) {
      const topic = check.channelTopic(input.topic);
      if (topic !== c.topic) {
        patch.topic = topic;
        changed.topic = topic;
      }
    }
    if (input.description !== undefined) {
      const description = check.channelDescription(input.description);
      if (description !== c.description) {
        patch.description = description;
        changed.description = description;
      }
    }
  }

  const from = visibilityOf(c);
  if (input.visibility !== undefined && input.visibility !== from) {
    refuseProfile(w.caller);
    if (kindOf(c) === "everyone") {
      fail("invalid_request", `Everyone is in #${c.path}. Limit it to members first.`);
    }
    if (!isChannelManager(w.caller, c)) {
      fail("forbidden", "Only the channel's creator or a board owner can change who can see it.");
    }
    if (input.visibility === "private") {
      if (!(await isMember(w.db, c, w.caller.principal))) {
        fail("invalid_request", `Join #${c.path} before you make it private.`);
      }
      if ((await underPath(w.db, w.board.id, c.path).first()) && w.caller.role !== "owner") {
        fail("forbidden", "Only a board owner can make a channel with sub-channels private.");
      }
      markPrivate(w.caller.access!, c.path, true);
    } else {
      markPublic(w.caller.access!, c.path);
    }
    patch.visibility = input.visibility;
    changed.visibility = input.visibility;
  }

  if (Object.keys(changed).length > 0) {
    await w.db.patch("channels", c.id, { ...patch, updatedAt: w.now });
    await w.event("channel.updated", { channel: c.path, payload: changed });
    if (changed.kind === "members") {
      await auditChannel(w, "channel.limited_to_members", c.path, from, {
        memberCount: changed.memberCount,
      });
    }
    if (input.visibility !== undefined && changed.visibility === input.visibility) {
      await auditChannel(w, "channel.visibility_changed", c.path, input.visibility, {
        from,
        to: input.visibility,
      });
    }
  }
  return (await channelInfo(w.db, w.board, w.caller, c.path))!;
}

// ---------- members ----------

/** Adds people and services to a members-only channel. Members and channel managers may. */
export async function addMembers(w: BoardWrite, input: { path: string; members: string[] }) {
  const c = await visibleChannel(w, input.path);
  refuseProfile(w.caller);
  if (kindOf(c) === "everyone") {
    fail("invalid_request", `Everyone is already in #${c.path}.`);
  }
  if (!(await isMember(w.db, c, w.caller.principal)) && !isChannelManager(w.caller, c)) {
    fail("forbidden", `Join #${c.path} to add people.`);
  }
  const resolved = await resolveMembers(w, c.path, input.members);
  const added: string[] = [];
  const already: string[] = [];
  for (const m of resolved) {
    if (await insertMember(w, c.path, m.principal)) added.push(m.principal);
    else already.push(m.principal);
  }
  if (added.length > 0) {
    await bumpCount(w.db, c, added.length);
    await w.event("channel.members_added", { channel: c.path, payload: { members: added } });
    if (visibilityOf(c) === "private") {
      await auditChannel(w, "channel.members_added", c.path, "private", { members: added });
    }
  }
  return {
    added,
    already,
    noAccess: resolved.filter((m) => m.noAccess).map((m) => m.principal),
  };
}

/**
 * Takes someone out of a members-only channel. Yourself means leaving; anyone else needs a
 * channel manager. A private channel also loses them from every channel under it.
 */
export async function removeMember(w: BoardWrite, input: { path: string; member: string }) {
  const principal = check.memberPrincipal(input.member);
  if (principal === w.caller.principal) return await leaveChannel(w, { path: input.path });
  const c = await visibleChannel(w, input.path);
  refuseProfile(w.caller);
  if (kindOf(c) === "everyone") {
    fail("invalid_request", `Everyone is in #${c.path}. Limit it to members first.`);
  }
  if (!isChannelManager(w.caller, c)) {
    fail("forbidden", "Only the channel's creator or a board owner can remove people.");
  }
  if (await removeMemberRows(w, c, principal)) {
    await w.event("channel.member_removed", { channel: c.path, payload: { member: principal } });
    if (visibilityOf(c) === "private") {
      await auditChannel(w, "channel.member_removed", c.path, "private", { member: principal });
    }
  }
  return null;
}

/** Joins a public members-only channel. Everyone channels need no join: it changes nothing. */
export async function joinChannel(w: BoardWrite, input: { path: string }) {
  const c = await visibleChannel(w, input.path);
  refuseProfile(w.caller);
  if (kindOf(c) === "members" && (await insertMember(w, c.path, w.caller.principal))) {
    await bumpCount(w.db, c, 1);
    await w.event("channel.joined", { channel: c.path, payload: {} });
  }
  return (await channelInfo(w.db, w.board, w.caller, c.path))!;
}

/** Leaves a members-only channel. The last active member of a private channel cannot. */
export async function leaveChannel(w: BoardWrite, input: { path: string }) {
  const c = await visibleChannel(w, input.path);
  refuseProfile(w.caller);
  if (kindOf(c) === "everyone") {
    fail(
      "invalid_request",
      `Everyone is in #${c.path}. A board owner can limit it to members; then you can leave.`,
    );
  }
  if (
    visibilityOf(c) === "private" &&
    (await isMember(w.db, c, w.caller.principal)) &&
    !(await hasOtherActiveMember(w.db, c, w.caller.principal))
  ) {
    fail("last_member", `You're the last member of #${c.path}. Add someone first.`);
  }
  if (await removeMemberRows(w, c, w.caller.principal)) {
    await w.event("channel.left", { channel: c.path, payload: {} });
    if (visibilityOf(c) === "private") await auditChannel(w, "channel.left", c.path, "private");
  }
  return null;
}

/**
 * For recovery run by hand (board.ts adminAddMember): adds a member even when nobody can see
 * the channel.
 */
export async function adminAddMember(w: BoardWrite, input: { path: string; principal: string }) {
  const path = check.channelPath(input.path);
  const principal = check.memberPrincipal(input.principal);
  const c = await channelDoc(w.db, w.board.id, path);
  if (!c) fail("channel_not_found", `No channel #${path}.`);
  if (kindOf(c) === "everyone") return null;
  if (await insertMember(w, path, principal, "board")) {
    await bumpCount(w.db, c, 1);
    await w.event("channel.members_added", {
      channel: path,
      payload: { members: [principal] },
      cause: "recovery",
      system: true,
    });
    if (visibilityOf(c) === "private") {
      await auditChannel(
        w,
        "channel.members_added",
        path,
        "private",
        { members: [principal], recovery: true },
        "system",
      );
    }
  }
  return null;
}

// ---------- reads ----------

/** A channel's header facts, membership and the caller's rights; null when missing or hidden. */
export async function channelInfo(db: Reader, board: Board, caller: Caller, path: string) {
  if (!pathOk(path)) return null;
  await loadPaths(db, caller.access!, [path]);
  if (!can(caller, path, "read")) return null;
  const c = await channelDoc(db, board.id, path);
  if (!c) return null;
  const kind = kindOf(c);
  const visibility = visibilityOf(c);
  const member = await isMember(db, c, caller.principal);
  const manager = isChannelManager(caller, c);
  const self = caller.profile === null;
  const memberCount =
    kind === "everyone"
      ? (await everyonePeople(db, board.id, caller.access!, path)).length
      : (c.memberCount ?? 0);
  // Every channel under the path, and the ones the caller can read, counted in SQL.
  const below = await db.one<{ total: number; readable: number }>(
    sql`select count(*)::int as total,
          (count(*) filter (where ${readableSql(caller, board.id, sql.raw("path"))}))::int as readable
        from channels
        where board_id = ${board.id}
          and path collate "C" > ${`${path}/`} and path collate "C" < ${`${path}0`}`,
  );
  const subChannels = below.readable;
  const anyBelow = below.total > 0;
  const lastMember =
    visibility === "private" && member && !(await hasOtherActiveMember(db, c, caller.principal));
  const post = can(caller, path, "post");
  return {
    path: c.path,
    threadCount: c.threadCount,
    createdAt: c.createdAt,
    createdBy: c.createdBy,
    lastActivityAt: c.lastActivityAt,
    topic: c.topic,
    description: c.description,
    updatedAt: c.updatedAt,
    membership: {
      isMember: member,
      kind,
      visibility,
      memberCount,
      openTo: openTo(caller.access!, path),
    },
    subChannels,
    rights: {
      post,
      react: can(caller, path, "react"),
      label: can(caller, path, "label"),
      manage: can(caller, path, "manage"),
      edit: post && (kind === "everyone" || member || manager),
      join: kind === "members" && !member && self,
      leave: kind === "members" && member && self && !lastMember,
      addMembers: kind === "members" && (member || manager) && self,
      removeMembers: kind === "members" && manager && self,
      changeVisibility:
        kind === "members" &&
        manager &&
        self &&
        (visibility === "private" || (member && (!anyBelow || caller.role === "owner"))),
      limitToMembers: kind === "everyone" && caller.role === "owner" && self,
    },
  };
}

/**
 * A channel's members, sorted by name: every active person for an everyone channel, the rows
 * for a members-only one. Disabled people show only to board owners. Null when missing or
 * hidden. Lists at most 1,000; `more` says when there are more.
 */
export async function channelMembers(db: Reader, board: Board, caller: Caller, path: string) {
  if (!pathOk(path)) return null;
  await loadPaths(db, caller.access!, [path]);
  if (!can(caller, path, "read")) return null;
  const c = await channelDoc(db, board.id, path);
  if (!c) return null;
  const owner = caller.role === "owner";
  const creator = principalOf(c.createdBy);
  const limit = check.LIMITS.memberList;
  type Row = {
    principal: string;
    kind: "person" | "service";
    handle: string;
    name: string;
    role: "owner" | "member" | null;
    disabled: boolean;
    creator: boolean;
    addedBy: string | null;
    addedAt: number | null;
    noAccess: boolean;
  };
  const personRow = (p: Person, added: ChannelMember | null): Row => ({
    principal: `user:${p.handle}`,
    kind: "person",
    handle: p.handle,
    name: p.name,
    role: p.role,
    disabled: p.disabledAt !== null,
    creator: creator === `user:${p.handle}`,
    addedBy: added?.addedBy ?? null,
    addedAt: added?.addedAt ?? null,
    noAccess: false,
  });
  const members: Row[] = [];
  let more = false;
  if (kindOf(c) === "everyone") {
    const people = await everyonePeople(db, board.id, caller.access!, c.path, owner);
    for (const p of people) {
      if (members.length >= limit) {
        more = true;
        break;
      }
      members.push(personRow(p, null));
    }
  } else {
    const rows = await db.many<ChannelMember>(
      sql`select * from channel_members where board_id = ${board.id} and channel = ${c.path}
          order by principal collate "C" limit ${limit + 1}`,
    );
    more = rows.length > limit;
    const listed = rows.slice(0, limit);
    const isPerson = (row: ChannelMember) => row.principal.startsWith("user:");
    // Every person and every service key in two queries, not one per row.
    const handles = listed.filter(isPerson).map((row) => row.principal.slice("user:".length));
    const [people, keys] = await Promise.all([
      handles.length === 0
        ? []
        : db.many<Person>(sql`select * from people where handle = any(${handles}::text[])`),
      liveServiceKeys(
        db,
        listed.filter((row) => !isPerson(row)).map((row) => row.principal),
      ),
    ]);
    const byHandle = new Map(people.map((p) => [p.handle, p]));
    for (const row of listed) {
      const name = row.principal.slice(row.principal.indexOf(":") + 1);
      if (isPerson(row)) {
        const p = byHandle.get(name);
        if (!p || (p.disabledAt !== null && !owner)) continue;
        members.push(personRow(p, row));
      } else {
        const key = keys.get(row.principal) ?? null;
        members.push({
          principal: row.principal,
          kind: "service",
          handle: name,
          name,
          role: null,
          disabled: key === null,
          creator: creator === row.principal,
          addedBy: row.addedBy,
          addedAt: row.addedAt,
          noAccess: key === null || !grantsAllow(key.can ?? [], c.path, "read"),
        });
      }
    }
  }
  members.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return { kind: kindOf(c), members, more };
}

/**
 * Every channel the caller can see, with its members count and whether the caller is in it,
 * for the channel browser. Sorted by path; at most 1,000. Channels the caller cannot see are
 * left out in SQL, before the limit. Every listed path's private channels load in one query.
 */
export async function browseChannels(db: Reader, board: Board, caller: Caller) {
  const rows = await db.many<Channel>(
    sql`select * from channels
        where board_id = ${board.id} and ${readableSql(caller, board.id, sql.raw("path"))}
        order by path collate "C" limit 1001`,
  );
  const listed = rows.slice(0, 1000);
  await loadPaths(
    db,
    caller.access!,
    listed.map((c) => c.path),
  );
  const mine = await db.many<{ channel: string }>(
    sql`select channel from channel_members
        where principal = ${caller.principal} and board_id = ${board.id}
        order by channel collate "C" limit 5000`,
  );
  const joined = new Set(mine.map((r) => r.channel));
  // Everyone channels under the same private channels have the same people: count once.
  const everyoneCounts = new Map<string, number>();
  const everyoneCount = async (path: string) => {
    const key = privateOnPath(caller.access!, path).join(" ");
    let count = everyoneCounts.get(key);
    if (count === undefined) {
      count = (await everyonePeople(db, board.id, caller.access!, path)).length;
      everyoneCounts.set(key, count);
    }
    return count;
  };
  const channels = [];
  for (const c of listed) {
    const kind = kindOf(c);
    channels.push({
      ...channelRow(c),
      createdBy: c.createdBy,
      openTo: openTo(caller.access!, c.path),
      memberCount: kind === "everyone" ? await everyoneCount(c.path) : (c.memberCount ?? 0),
      isMember: kind === "everyone" ? caller.kind === "person" : joined.has(c.path),
    });
  }
  return { channels, more: rows.length > 1000 };
}
