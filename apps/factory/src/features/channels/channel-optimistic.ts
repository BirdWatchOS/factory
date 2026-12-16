// Pure changes to channel query results, for the optimistic updates in mutations.ts. Each one
// returns the input itself when nothing changes, so unrelated rows keep their identity.
// Tested in channel-optimistic.test.ts.
import type { ChannelInfo, Sidebar, SidebarChannel } from "~/data/queries";

import type { ChannelVisibility } from "./channel-model";
import type { BrowseChannel, BrowseResult, ChannelMember, ChannelMembers } from "./queries";

export type Info = NonNullable<ChannelInfo>;

/** Text a person typed for a topic or description: trimmed, and "" clears it (null). */
export function cleanText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? "";
  return trimmed.length === 0 ? null : trimmed;
}

// ---------- channel info ----------

/** You joined: a member, one more member, and the rights a member has. */
export function infoAfterJoin(info: Info): Info {
  const m = info.membership;
  if (m.isMember || m.kind === "everyone") return info;
  return {
    ...info,
    membership: { ...m, isMember: true, memberCount: m.memberCount + 1 },
    rights: {
      ...info.rights,
      join: false,
      leave: true,
      addMembers: true,
      edit: info.rights.post,
    },
  };
}

/** You left: not a member, one member fewer, and only what a non-member may do. */
export function infoAfterLeave(info: Info): Info {
  const m = info.membership;
  if (!m.isMember || m.kind === "everyone") return info;
  // removeMembers is true exactly for channel managers, who keep their rights.
  const manager = info.rights.removeMembers;
  return {
    ...info,
    membership: { ...m, isMember: false, memberCount: Math.max(0, m.memberCount - 1) },
    rights: {
      ...info.rights,
      join: m.visibility === "public",
      leave: false,
      addMembers: manager,
      edit: info.rights.post && manager,
    },
  };
}

/** Members added (delta > 0) or removed (delta < 0) by someone else. */
export function infoWithMemberDelta(info: Info, delta: number): Info {
  const m = info.membership;
  if (delta === 0 || m.kind === "everyone") return info;
  return { ...info, membership: { ...m, memberCount: Math.max(0, m.memberCount + delta) } };
}

export interface ChannelSettingsChange {
  topic?: string | null;
  description?: string | null;
  visibility?: ChannelVisibility;
  limitToMembers?: boolean;
}

/** The channel after updateChannel, as the server changes it. */
export function infoWithSettings(info: Info, change: ChannelSettingsChange, now: number): Info {
  let next = info;
  const topic = cleanText(change.topic);
  if (topic !== undefined && topic !== next.topic) next = { ...next, topic };
  const description = cleanText(change.description);
  if (description !== undefined && description !== next.description) {
    next = { ...next, description };
  }
  if (change.limitToMembers === true && next.membership.kind === "everyone") {
    next = {
      ...next,
      membership: { ...next.membership, kind: "members", isMember: true },
      rights: {
        ...next.rights,
        join: false,
        leave: true,
        addMembers: true,
        removeMembers: true,
        changeVisibility: true,
        limitToMembers: false,
      },
    };
  }
  if (
    change.visibility !== undefined &&
    next.membership.kind === "members" &&
    change.visibility !== next.membership.visibility
  ) {
    next = { ...next, membership: { ...next.membership, visibility: change.visibility } };
  }
  return next === info ? info : { ...next, updatedAt: now };
}

// ---------- the sidebar ----------

export function sidebarWithoutChannel(sidebar: Sidebar, path: string): Sidebar {
  const channels = sidebar.channels.filter((c) => c.path !== path);
  return channels.length === sidebar.channels.length ? sidebar : { ...sidebar, channels };
}

export type SidebarRowPatch = Partial<Pick<SidebarChannel, "kind" | "visibility" | "openTo">>;

/**
 * The sidebar with a new channel's row: read, no mentions, in path order. A row that is already
 * there only takes the patch.
 */
export function sidebarWithChannelRow(
  sidebar: Sidebar,
  path: string,
  patch: SidebarRowPatch,
): Sidebar {
  if (sidebar.channels.some((c) => c.path === path)) {
    return sidebarWithRowPatch(sidebar, path, patch);
  }
  const row: SidebarChannel = {
    path,
    unread: false,
    mentions: 0,
    readThroughN: null,
    lastRootN: null,
    ...patch,
  };
  // Code point order, as the sidebar tree sorts.
  const channels = [...sidebar.channels, row].toSorted((a, b) =>
    a.path === b.path ? 0 : a.path < b.path ? -1 : 1,
  );
  return { ...sidebar, channels };
}

export function sidebarWithRowPatch(
  sidebar: Sidebar,
  path: string,
  patch: SidebarRowPatch,
): Sidebar {
  let changed = false;
  const channels = sidebar.channels.map((c) => {
    if (c.path !== path) return c;
    const same = (Object.keys(patch) as (keyof SidebarRowPatch)[]).every(
      (key) => c[key] === patch[key],
    );
    if (same) return c;
    changed = true;
    return { ...c, ...patch };
  });
  return changed ? { ...sidebar, channels } : sidebar;
}

// ---------- Browse channels ----------

function mapBrowse(
  browse: BrowseResult,
  path: string,
  fn: (row: BrowseChannel) => BrowseChannel,
): BrowseResult {
  let changed = false;
  const channels = browse.channels.map((row) => {
    if (row.path !== path) return row;
    const next = fn(row);
    if (next !== row) changed = true;
    return next;
  });
  return changed ? { ...browse, channels } : browse;
}

/** You joined (true) or left (false) a members-only channel. */
export function browseWithMembership(
  browse: BrowseResult,
  path: string,
  isMember: boolean,
): BrowseResult {
  return mapBrowse(browse, path, (row) =>
    row.kind === "everyone" || row.isMember === isMember
      ? row
      : { ...row, isMember, memberCount: Math.max(0, row.memberCount + (isMember ? 1 : -1)) },
  );
}

export function browseWithMemberDelta(
  browse: BrowseResult,
  path: string,
  delta: number,
): BrowseResult {
  return mapBrowse(browse, path, (row) =>
    delta === 0 || row.kind === "everyone"
      ? row
      : { ...row, memberCount: Math.max(0, row.memberCount + delta) },
  );
}

export function browseWithout(browse: BrowseResult, path: string): BrowseResult {
  const channels = browse.channels.filter((row) => row.path !== path);
  return channels.length === browse.channels.length ? browse : { ...browse, channels };
}

/** The browse row after updateChannel. */
export function browseWithSettings(
  browse: BrowseResult,
  path: string,
  change: ChannelSettingsChange,
): BrowseResult {
  return mapBrowse(browse, path, (row) => {
    let next = row;
    const topic = cleanText(change.topic);
    if (topic !== undefined && topic !== row.topic) next = { ...next, topic };
    const description = cleanText(change.description);
    if (description !== undefined && description !== row.description) {
      next = { ...next, description };
    }
    if (change.limitToMembers === true && next.kind === "everyone") {
      next = { ...next, kind: "members", isMember: true };
    }
    if (
      change.visibility !== undefined &&
      next.kind === "members" &&
      change.visibility !== next.visibility
    ) {
      next = { ...next, visibility: change.visibility };
    }
    return next;
  });
}

// ---------- member lists ----------

/** The list with `rows` added (those not in it yet), in the server's order: by name. */
export function membersWith(list: ChannelMembers, rows: readonly ChannelMember[]): ChannelMembers {
  const present = new Set(list.members.map((m) => m.principal));
  const fresh = rows.filter((row) => !present.has(row.principal));
  if (fresh.length === 0) return list;
  const members = [...list.members, ...fresh].toSorted((a, b) =>
    a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
  return { ...list, members };
}

export function membersWithout(list: ChannelMembers, principal: string): ChannelMembers {
  const members = list.members.filter((m) => m.principal !== principal);
  return members.length === list.members.length ? list : { ...list, members };
}

/** Whether `principal` is in a loaded member list. */
export function hasMember(list: ChannelMembers, principal: string): boolean {
  return list.members.some((m) => m.principal === principal);
}
