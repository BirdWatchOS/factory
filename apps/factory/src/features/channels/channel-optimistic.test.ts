import { describe, expect, it } from "vitest";

import type { Sidebar, SidebarChannel } from "~/data/queries";

import {
  browseWithMembership,
  browseWithout,
  browseWithSettings,
  cleanText,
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
} from "./channel-optimistic";
import type { BrowseChannel, BrowseResult, ChannelMember, ChannelMembers } from "./queries";

function info(extra: Partial<Info["membership"]> = {}, rights: Partial<Info["rights"]> = {}): Info {
  return {
    path: "eng",
    threadCount: 0,
    createdAt: 1,
    createdBy: "user:ada",
    lastActivityAt: 1,
    topic: null,
    description: null,
    updatedAt: null,
    membership: {
      isMember: false,
      kind: "members",
      visibility: "public",
      memberCount: 2,
      openTo: null,
      ...extra,
    },
    subChannels: 0,
    rights: {
      post: true,
      react: true,
      label: true,
      manage: false,
      edit: false,
      join: true,
      leave: false,
      addMembers: false,
      removeMembers: false,
      changeVisibility: false,
      limitToMembers: false,
      ...rights,
    },
  };
}

// Built loosely so the test does not depend on every field of a sidebar row.
function row(path: string, extra: Record<string, unknown> = {}): SidebarChannel {
  return {
    path,
    unread: false,
    mentions: 0,
    readThroughN: null,
    lastRootN: null,
    ...extra,
  } as unknown as SidebarChannel;
}

function sidebar(paths: string[]): Sidebar {
  return {
    channels: paths.map((path) => row(path)),
    openTasks: { waiting: 0, ready: 0, claimed: 0, blocked: 0, open: 0 },
    needsYou: 0,
    unreadMentions: 0,
  } as unknown as Sidebar;
}

function browseRow(path: string, extra: Partial<BrowseChannel> = {}): BrowseChannel {
  return {
    path,
    kind: "members",
    visibility: "public",
    openTo: null,
    topic: null,
    description: null,
    memberCount: 2,
    isMember: false,
    threadCount: 0,
    lastActivityAt: 0,
    createdAt: 0,
    createdBy: "user:ada",
    ...extra,
  };
}

function member(principal: string, name: string): ChannelMember {
  return {
    principal,
    kind: "person",
    handle: principal.slice(5),
    name,
    role: "member",
    disabled: false,
    creator: false,
    addedBy: null,
    addedAt: null,
    noAccess: false,
  };
}

describe("cleanText", () => {
  it("trims, and empties to null", () => {
    expect(cleanText(undefined)).toBeUndefined();
    expect(cleanText(null)).toBeNull();
    expect(cleanText("  ")).toBeNull();
    expect(cleanText(" Hi ")).toBe("Hi");
  });
});

describe("channel info", () => {
  it("joins a members-only channel", () => {
    const next = infoAfterJoin(info());
    expect(next.membership).toMatchObject({ isMember: true, memberCount: 3 });
    expect(next.rights).toMatchObject({ join: false, leave: true, addMembers: true, edit: true });
  });

  it("does nothing for a member or an everyone channel", () => {
    const member = info({ isMember: true });
    expect(infoAfterJoin(member)).toBe(member);
    const everyone = info({ kind: "everyone" });
    expect(infoAfterJoin(everyone)).toBe(everyone);
    expect(infoAfterLeave(everyone)).toBe(everyone);
  });

  it("leaves, keeping a manager's rights", () => {
    const left = infoAfterLeave(info({ isMember: true, visibility: "private" }, { leave: true }));
    expect(left.membership).toMatchObject({ isMember: false, memberCount: 1 });
    expect(left.rights).toMatchObject({ join: false, leave: false, addMembers: false });
    const manager = infoAfterLeave(info({ isMember: true }, { removeMembers: true }));
    expect(manager.rights).toMatchObject({ join: true, addMembers: true, edit: true });
  });

  it("counts members added or removed by others", () => {
    expect(infoWithMemberDelta(info(), 2).membership.memberCount).toBe(4);
    expect(infoWithMemberDelta(info(), -5).membership.memberCount).toBe(0);
    const everyone = info({ kind: "everyone" });
    expect(infoWithMemberDelta(everyone, 1)).toBe(everyone);
  });

  it("changes topic, description and visibility", () => {
    const start = { ...info(), topic: "old" };
    const next = infoWithSettings(
      start,
      { topic: " ", description: "Docs", visibility: "private" },
      9,
    );
    expect(next).toMatchObject({ topic: null, description: "Docs", updatedAt: 9 });
    expect(next.membership.visibility).toBe("private");
    expect(infoWithSettings(start, { topic: "old" }, 9)).toBe(start);
  });

  it("limits an everyone channel to members", () => {
    const next = infoWithSettings(
      info({ kind: "everyone", isMember: true }),
      { limitToMembers: true },
      5,
    );
    expect(next.membership.kind).toBe("members");
    expect(next.rights).toMatchObject({ limitToMembers: false, leave: true, addMembers: true });
  });

  it("does not make an everyone channel private", () => {
    const everyone = info({ kind: "everyone" });
    expect(infoWithSettings(everyone, { visibility: "private" }, 1)).toBe(everyone);
  });
});

describe("sidebar", () => {
  it("removes a channel", () => {
    const start = sidebar(["eng", "general"]);
    expect(sidebarWithoutChannel(start, "eng").channels.map((c) => c.path)).toEqual(["general"]);
    expect(sidebarWithoutChannel(start, "nope")).toBe(start);
  });

  it("adds a new channel's row in path order", () => {
    const next = sidebarWithChannelRow(sidebar(["eng", "general"]), "eng/db", {
      kind: "members",
      visibility: "private",
    });
    expect(next.channels.map((c) => c.path)).toEqual(["eng", "eng/db", "general"]);
    expect(next.channels[1]).toMatchObject({ unread: false, mentions: 0, kind: "members" });
  });

  it("only patches a row that is there", () => {
    const start = sidebar(["eng"]);
    const next = sidebarWithChannelRow(start, "eng", { kind: "members" });
    expect(next.channels).toHaveLength(1);
    expect(next.channels[0]?.kind).toBe("members");
  });

  it("patches a row's kind and visibility", () => {
    const start = sidebar(["eng"]);
    const next = sidebarWithRowPatch(start, "eng", { kind: "members", visibility: "private" });
    expect(next.channels[0]).toMatchObject({ kind: "members", visibility: "private" });
    expect(sidebarWithRowPatch(next, "eng", { kind: "members" })).toBe(next);
  });
});

describe("browse", () => {
  const start: BrowseResult = {
    channels: [
      browseRow("eng"),
      browseRow("general", { kind: "everyone", isMember: true, memberCount: 9 }),
    ],
    more: false,
  };

  it("joins and leaves members-only channels", () => {
    const joined = browseWithMembership(start, "eng", true);
    expect(joined.channels[0]).toMatchObject({ isMember: true, memberCount: 3 });
    expect(browseWithMembership(joined, "eng", false).channels[0]).toMatchObject({
      isMember: false,
      memberCount: 2,
    });
    expect(browseWithMembership(start, "general", false)).toBe(start);
  });

  it("drops a channel and applies settings", () => {
    expect(browseWithout(start, "eng").channels.map((c) => c.path)).toEqual(["general"]);
    const next = browseWithSettings(start, "general", { topic: "Hi", limitToMembers: true });
    expect(next.channels[1]).toMatchObject({ topic: "Hi", kind: "members" });
  });
});

describe("member lists", () => {
  const list: ChannelMembers = { kind: "members", members: [member("user:bo", "Bo")], more: false };

  it("adds new members by name, once", () => {
    const next = membersWith(list, [member("user:ada", "Ada"), member("user:bo", "Bo")]);
    expect(next.members.map((m) => m.principal)).toEqual(["user:ada", "user:bo"]);
    expect(membersWith(next, [member("user:ada", "Ada")])).toBe(next);
  });

  it("removes a member", () => {
    expect(membersWithout(list, "user:bo").members).toEqual([]);
    expect(membersWithout(list, "user:zed")).toBe(list);
  });
});
