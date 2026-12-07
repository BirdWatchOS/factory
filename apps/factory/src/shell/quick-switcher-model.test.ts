import { describe, expect, it } from "vitest";

import type { Mentionable, SidebarChannel } from "~/data/queries";
import type { SearchResult } from "~/features/search/queries";

import { buildSwitcherGroups, threadNumber } from "./quick-switcher-model";

function channel(path: string, extra: Partial<SidebarChannel> = {}): SidebarChannel {
  return {
    path,
    unread: false,
    mentions: 0,
    readThroughN: null,
    lastRootN: null,
    ...extra,
  };
}

const people: Mentionable[] = [
  {
    actor: "user:toan",
    principal: "user:toan",
    profile: null,
    handle: "toan",
    kind: "person",
    name: "Toan Nguyen",
  },
  {
    actor: "user:toan+claude",
    principal: "user:toan",
    profile: "claude",
    handle: "toan",
    kind: "agent",
    name: "claude via Toan Nguyen",
  },
];

const result: SearchResult = {
  id: "14",
  root: "12",
  channel: "eng",
  author: { actor: "user:toan", principal: "user:toan", profile: null },
  createdAt: 0,
  excerpt: "deploy is green",
  rootTitle: "Deploy",
};

const channels = [
  channel("general"),
  channel("eng", { unread: true }),
  channel("eng/db", { unread: true, mentions: 2 }),
];

const groupIds = (query: string, messages: SearchResult[] = []) =>
  buildSwitcherGroups({ query, channels, people, messages }).map((group) => group.value);

describe("threadNumber", () => {
  it("reads 12 and #12", () => {
    expect(threadNumber("12")).toBe(12);
    expect(threadNumber(" #12 ")).toBe(12);
    expect(threadNumber("#0")).toBeNull();
    expect(threadNumber("12a")).toBeNull();
  });
});

describe("buildSwitcherGroups", () => {
  it("lists unread channels first when nothing is typed", () => {
    const groups = buildSwitcherGroups({ query: "", channels, people, messages: [] });
    expect(groups.map((group) => group.value)).toEqual(["unread", "channels", "pages", "actions"]);
    expect(groups[0]?.items.map((item) => item.value)).toEqual(["channel:eng/db", "channel:eng"]);
    expect(groups[1]?.items.map((item) => item.value)).toEqual(["channel:general"]);
  });

  it("puts the thread first for a number", () => {
    expect(groupIds("#12")[0]).toBe("thread");
  });

  it("matches channels with or without #", () => {
    const groups = buildSwitcherGroups({ query: "#db", channels, people, messages: [] });
    expect(groups[0]?.items.map((item) => item.value)).toEqual(["channel:eng/db"]);
  });

  it("matches people by handle, name or agent profile", () => {
    const groups = buildSwitcherGroups({ query: "claude", channels, people, messages: [] });
    const found = groups.find((group) => group.value === "people");
    expect(found?.items.map((item) => item.value)).toEqual(["person:user:toan+claude"]);
  });

  it("adds messages from the server and matching actions", () => {
    expect(groupIds("deploy", [result])).toEqual(["messages"]);
    expect(groupIds("new")).toEqual(["actions"]);
  });

  it("offers Browse channels with the actions", () => {
    const empty = buildSwitcherGroups({ query: "", channels, people, messages: [] });
    const actions = empty.find((group) => group.value === "actions");
    expect(actions?.items.map((item) => item.value)).toEqual([
      "action:new-channel",
      "action:browse-channels",
      "action:new-task",
      "action:change-theme",
      "action:shortcuts",
    ]);
    const typed = buildSwitcherGroups({ query: "browse", channels, people, messages: [] });
    expect(typed.find((group) => group.value === "actions")?.items[0]?.value).toBe(
      "action:browse-channels",
    );
  });
});
