// Channel membership and settings writes, each with an optimistic update (TanStack Query +
// Convex, D72): the change shows at once in channel info, the member list, Browse channels and
// the sidebar, and Convex rolls it back if the server refuses. The pure parts are in
// channel-optimistic.ts.
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";

import { type BoardMutationOptions, useBoardMutation } from "~/data/mutations";
import { type Me, useMe } from "~/data/queries";
import { api } from "~/lib/api";

import { handleOf, principalOf } from "./channel-model";
import {
  browseWithMemberDelta,
  browseWithMembership,
  browseWithout,
  browseWithSettings,
  type ChannelSettingsChange,
  hasMember,
  type Info,
  infoAfterJoin,
  infoAfterLeave,
  infoWithMemberDelta,
  infoWithSettings,
  membersWith,
  membersWithout,
  sidebarWithChannelRow,
  sidebarWithoutChannel,
  sidebarWithRowPatch,
  cleanText,
} from "./channel-optimistic";
import type { BrowseResult, ChannelMember, ChannelMembers } from "./queries";

type Options<M extends FunctionReference<"mutation">> = BoardMutationOptions<
  FunctionArgs<M>,
  FunctionReturnType<M>
>;

type Sidebar = FunctionReturnType<typeof api.board.sidebar>;

// ---------- walking the local store ----------

function forEachQuery<Query extends FunctionReference<"query">>(
  store: OptimisticLocalStore,
  query: Query,
  matches: (args: Record<string, unknown>) => boolean,
  update: (value: FunctionReturnType<Query>) => FunctionReturnType<Query>,
): void {
  for (const { args, value } of store.getAllQueries(query)) {
    if (value === undefined || !matches(args as Record<string, unknown>)) continue;
    const next = update(value);
    if (next !== value) store.setQuery(query, args, next);
  }
}

function patchInfo(
  store: OptimisticLocalStore,
  board: string,
  path: string,
  fn: (info: Info) => Info,
) {
  forEachQuery(
    store,
    api.board.channelInfo,
    (a) => a.board === board && a.path === path,
    (info) => (info === null ? info : fn(info)),
  );
}

function patchMembers(
  store: OptimisticLocalStore,
  board: string,
  path: string,
  fn: (list: ChannelMembers) => ChannelMembers,
) {
  forEachQuery(
    store,
    api.board.channelMembers,
    (a) => a.board === board && a.path === path,
    (list) => (list === null ? list : fn(list)),
  );
}

function patchBrowse(
  store: OptimisticLocalStore,
  board: string,
  fn: (browse: BrowseResult) => BrowseResult,
) {
  forEachQuery(store, api.board.browseChannels, (a) => a.board === board, fn);
}

function patchSidebar(
  store: OptimisticLocalStore,
  board: string,
  fn: (sidebar: Sidebar) => Sidebar,
) {
  forEachQuery(store, api.board.sidebar, (a) => a.board === board, fn);
}

interface ChannelFacts {
  kind: "everyone" | "members";
  visibility: "public" | "private";
  openTo: string | null;
}

/** What the loaded queries know about a channel's kind and visibility. */
function channelFacts(
  store: OptimisticLocalStore,
  board: string,
  path: string,
): ChannelFacts | null {
  const info = store.getQuery(api.board.channelInfo, { board, path });
  if (info) {
    const { kind, visibility, openTo } = info.membership;
    return { kind, visibility, openTo };
  }
  const row = store
    .getQuery(api.board.browseChannels, { board })
    ?.channels.find((channel) => channel.path === path);
  if (row) return { kind: row.kind, visibility: row.visibility, openTo: row.openTo };
  const listed = store
    .getQuery(api.board.sidebar, { board })
    ?.channels.find((channel) => channel.path === path);
  if (listed?.kind && listed.visibility) {
    return { kind: listed.kind, visibility: listed.visibility, openTo: listed.openTo ?? null };
  }
  return null;
}

function memberRow(
  principal: string,
  store: OptimisticLocalStore,
  me: Me,
  now: number,
): ChannelMember {
  const service = principal.startsWith("service:");
  const known =
    principal === me.principal
      ? { name: me.name, handle: me.handle }
      : store
          .getQuery(api.board.mentionables, {})
          ?.find((m) => m.principal === principal && m.kind !== "agent");
  return {
    principal,
    kind: service ? "service" : "person",
    handle: known?.handle ?? handleOf(principal),
    name: known?.name ?? handleOf(principal),
    role: service ? null : principal === me.principal ? me.role : "member",
    disabled: false,
    creator: false,
    addedBy: me.principal,
    addedAt: now,
    noAccess: false,
  };
}

// ---------- the optimistic changes ----------

/** You joined a members-only channel: member everywhere, and a row in your sidebar. */
export function applyJoin(
  store: OptimisticLocalStore,
  board: string,
  path: string,
  me: Me,
  now: number,
): void {
  const facts = channelFacts(store, board, path);
  patchInfo(store, board, path, infoAfterJoin);
  patchMembers(store, board, path, (list) =>
    list.kind === "members" ? membersWith(list, [memberRow(me.principal, store, me, now)]) : list,
  );
  patchBrowse(store, board, (browse) => browseWithMembership(browse, path, true));
  if (facts?.kind === "members") {
    patchSidebar(store, board, (sidebar) =>
      sidebarWithChannelRow(sidebar, path, {
        kind: facts.kind,
        visibility: facts.visibility,
        openTo: facts.openTo,
      }),
    );
  }
}

/** You left a members-only channel: no longer a member, and gone from your sidebar. */
export function applyLeave(store: OptimisticLocalStore, board: string, path: string, me: Me): void {
  const facts = channelFacts(store, board, path);
  if (facts?.kind === "everyone") return;
  patchInfo(store, board, path, infoAfterLeave);
  patchMembers(store, board, path, (list) => membersWithout(list, me.principal));
  patchBrowse(store, board, (browse) =>
    facts?.visibility === "private"
      ? browseWithout(browse, path)
      : browseWithMembership(browse, path, false),
  );
  patchSidebar(store, board, (sidebar) => sidebarWithoutChannel(sidebar, path));
}

export function applyAddMembers(
  store: OptimisticLocalStore,
  board: string,
  path: string,
  members: readonly string[],
  me: Me,
  now: number,
): void {
  const list = store.getQuery(api.board.channelMembers, { board, path });
  const principals = [...new Set(members.map(principalOf))];
  const fresh = principals.filter((p) => !list || !hasMember(list, p));
  if (fresh.length === 0) return;
  const rows = fresh.map((p) => memberRow(p, store, me, now));
  patchMembers(store, board, path, (current) =>
    current.kind === "members" ? membersWith(current, rows) : current,
  );
  patchInfo(store, board, path, (info) => infoWithMemberDelta(info, fresh.length));
  patchBrowse(store, board, (browse) => browseWithMemberDelta(browse, path, fresh.length));
}

export function applyRemoveMember(
  store: OptimisticLocalStore,
  board: string,
  path: string,
  member: string,
  me: Me,
): void {
  const principal = principalOf(member);
  if (principal === me.principal) {
    applyLeave(store, board, path, me);
    return;
  }
  const list = store.getQuery(api.board.channelMembers, { board, path });
  const delta = list && !hasMember(list, principal) ? 0 : -1;
  patchMembers(store, board, path, (current) => membersWithout(current, principal));
  patchInfo(store, board, path, (info) => infoWithMemberDelta(info, delta));
  patchBrowse(store, board, (browse) => browseWithMemberDelta(browse, path, delta));
}

export function applyUpdateChannel(
  store: OptimisticLocalStore,
  board: string,
  path: string,
  change: ChannelSettingsChange,
  now: number,
): void {
  const facts = channelFacts(store, board, path);
  patchInfo(store, board, path, (info) => infoWithSettings(info, change, now));
  patchBrowse(store, board, (browse) => browseWithSettings(browse, path, change));
  const limited = change.limitToMembers === true && facts?.kind === "everyone";
  if (limited) {
    patchMembers(store, board, path, (list) =>
      list.kind === "everyone" ? { ...list, kind: "members" } : list,
    );
  }
  const kind = limited ? "members" : facts?.kind;
  patchSidebar(store, board, (sidebar) =>
    sidebarWithRowPatch(sidebar, path, {
      ...(limited ? { kind: "members" as const } : {}),
      ...(change.visibility !== undefined && kind === "members"
        ? { visibility: change.visibility }
        : {}),
    }),
  );
  forEachQuery(
    store,
    api.board.channels,
    (a) => a.board === board,
    (value) => {
      let changed = false;
      const channels = value.channels.map((row) => {
        if (row.path !== path) return row;
        const topic = cleanText(change.topic);
        const description = cleanText(change.description);
        const next = {
          ...row,
          ...(topic !== undefined ? { topic } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(limited ? { kind: "members" as const } : {}),
          ...(change.visibility !== undefined && kind === "members"
            ? { visibility: change.visibility }
            : {}),
        };
        changed = true;
        return next;
      });
      return changed ? { ...value, channels } : value;
    },
  );
}

// ---------- hooks ----------

/** Adds people and services to a members-only channel: mutate({ board, path, members }). */
export function useAddChannelMembers(options: Options<typeof api.board.addMembers> = {}) {
  const me = useMe();
  return useBoardMutation(
    api.board.addMembers,
    (store, a) => applyAddMembers(store, a.board, a.path, a.members, me, Date.now()),
    options,
  );
}

/** Removes someone from a members-only channel: mutate({ board, path, member }). */
export function useRemoveChannelMember(options: Options<typeof api.board.removeMember> = {}) {
  const me = useMe();
  return useBoardMutation(
    api.board.removeMember,
    (store, a) => applyRemoveMember(store, a.board, a.path, a.member, me),
    options,
  );
}

/** Joins a public members-only channel: mutate({ board, path }). */
export function useJoinChannel(options: Options<typeof api.board.joinChannel> = {}) {
  const me = useMe();
  return useBoardMutation(
    api.board.joinChannel,
    (store, a) => applyJoin(store, a.board, a.path, me, Date.now()),
    options,
  );
}

/** Leaves a members-only channel: mutate({ board, path }). */
export function useLeaveChannel(options: Options<typeof api.board.leaveChannel> = {}) {
  const me = useMe();
  return useBoardMutation(
    api.board.leaveChannel,
    (store, a) => applyLeave(store, a.board, a.path, me),
    options,
  );
}

/** Changes topic, description or visibility, or limits an everyone channel to members. */
export function useUpdateChannel(options: Options<typeof api.board.updateChannel> = {}) {
  return useBoardMutation(
    api.board.updateChannel,
    (store, a) => {
      const { board, path, ...change } = a;
      applyUpdateChannel(store, board, path, change, Date.now());
    },
    options,
  );
}
