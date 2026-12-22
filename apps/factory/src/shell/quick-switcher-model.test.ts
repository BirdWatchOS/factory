import { describe, expect, it } from "vitest";

import type { ActivityRow } from "~/lib/board";
import type { Mentionable, SidebarChannel } from "~/data/queries";
import { rootTarget } from "~/features/search/root-target";
import type { SearchResult } from "~/features/search/queries";

import {
  buildSwitcherGroups,
  isMessageCommand,
  pickRecentRoots,
  searchCutText,
  SWITCHER_LABEL_HEIGHT,
  switcherListEnd,
  SWITCHER_ROW_HEIGHT,
  type SwitcherGroup,
  threadNumber,
} from "./quick-switcher-model";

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
  kind: "thread",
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
  it("puts the open task's actions first, and finds them by name", () => {
    const groups = buildSwitcherGroups({ query: "", channels, people, messages: [], task: "12" });
    expect(groups[0]?.label).toBe("Task #12");
    expect(groups[0]?.items.map((item) => (item.kind === "task-action" ? item.label : ""))).toEqual(
      [
        "Change status…",
        "Set priority…",
        "Assign to…",
        "Assign to me",
        "Add label…",
        "Copy task link",
      ],
    );
    const typed = buildSwitcherGroups({
      query: "priority",
      channels,
      people,
      messages: [],
      task: "12",
    });
    expect(typed[0]?.items.map((item) => item.value)).toEqual(["task-action:task-priority"]);
    expect(
      buildSwitcherGroups({ query: "", channels, people, messages: [] }).some(
        (group) => group.value === "task",
      ),
    ).toBe(false);
  });

  it("offers Send to agent… on the open task only while its panel shows Send", () => {
    const labels = (sendable: boolean, query = "") =>
      buildSwitcherGroups({
        query,
        channels,
        people,
        messages: [],
        task: "12",
        sendable,
      })[0]?.items.map((item) => (item.kind === "task-action" ? item.label : ""));
    expect(labels(true)).toEqual([
      "Change status…",
      "Set priority…",
      "Assign to…",
      "Assign to me",
      "Add label…",
      "Send to agent…",
      "Copy task link",
    ]);
    expect(labels(false)).not.toContain("Send to agent…");
    expect(labels(true, "agent")).toEqual(["Send to agent…"]);
    // Its key hint, as the other task actions show theirs: Mod+Shift+Enter.
    const send = buildSwitcherGroups({
      query: "agent",
      channels,
      people,
      messages: [],
      task: "12",
      sendable: true,
    })[0]?.items[0];
    expect(send?.kind === "task-action" ? send.keys : null).toEqual(["mod", "shift", "enter"]);
  });

  it("puts the selected tasks' actions first while tasks are selected", () => {
    const groups = buildSwitcherGroups({
      query: "",
      channels,
      people,
      messages: [],
      task: "12",
      selected: 3,
    });
    expect(groups.map((group) => group.label).slice(0, 2)).toEqual(["3 selected", "Task #12"]);
    expect(
      groups[0]?.items.map((item) => (item.kind === "selection-action" ? item.label : "")),
    ).toEqual([
      "Change status of 3 tasks…",
      "Set priority of 3 tasks…",
      "Assign 3 tasks to…",
      "Add or remove a label on 3 tasks…",
    ]);
    const typed = buildSwitcherGroups({
      query: "priority",
      channels,
      people,
      messages: [],
      selected: 2,
    });
    expect(typed[0]?.items.map((item) => item.value)).toEqual(["selection-action:priority"]);
  });

  it("lists only mentions first and keeps other channels in sidebar order", () => {
    const groups = buildSwitcherGroups({ query: "", channels, people, messages: [] });
    expect(groups.map((group) => group.value)).toEqual([
      "mentions",
      "channels",
      "pages",
      "actions",
    ]);
    expect(groups[0]?.items.map((item) => item.value)).toEqual(["channel:eng/db"]);
    expect(groups[1]?.items.map((item) => item.value)).toEqual(["channel:general", "channel:eng"]);
  });

  it("leaves out the Mentions section when no channel mentions you", () => {
    const groups = buildSwitcherGroups({
      query: "",
      channels: [channel("general")],
      people,
      messages: [],
    });
    expect(groups.map((group) => group.value)).toEqual(["channels", "pages", "actions"]);
  });

  it("puts the thread first for a number", () => {
    expect(groupIds("#12")[0]).toBe("thread");
    expect(buildSwitcherGroups({ query: "#12", channels, people, messages: [] })[0]?.label).toBe(
      "Jump to",
    );
  });

  it("matches channels with or without #", () => {
    const groups = buildSwitcherGroups({ query: "#db", channels, people, messages: [] });
    expect(groups[0]?.items.map((item) => item.value)).toEqual(["channel:eng/db"]);
  });

  it("finds a sub-channel by its leaf prefix and preserves the full path", () => {
    const groups = buildSwitcherGroups({
      query: "back",
      channels: [channel("eng/backend"), channel("eng/web")],
      people: [],
      messages: [],
    });
    const item = groups.find((group) => group.value === "channels")?.items[0];
    expect(item?.kind === "channel" && item.channel.path).toBe("eng/backend");
  });

  it("matches people by handle, name or agent profile", () => {
    const groups = buildSwitcherGroups({ query: "claude", channels, people, messages: [] });
    const found = groups.find((group) => group.value === "people");
    expect(found?.items.map((item) => item.value)).toEqual(["person:user:toan+claude"]);
  });

  it("adds threads from the server and matching actions", () => {
    expect(groupIds("deploy", [result])).toEqual(["threads"]);
    expect(groupIds("new")).toEqual(["actions"]);
  });

  it("splits Threads and Tasks after pages and lists every matching message, in order", () => {
    const first = { ...result, rootTitle: "Task results" };
    const reply = { ...result, id: "15" };
    const task = { ...result, kind: "task" as const, id: "36", root: "36", channel: null };
    const taskReply = { ...task, id: "37" };
    const groups = buildSwitcherGroups({
      query: "tasks",
      channels: [],
      people: [],
      messages: [first, reply, task, taskReply],
    });
    expect(groups.map((group) => group.label)).toEqual(["Go to", "Threads", "Tasks"]);
    // Two matches in thread 12 and two in task 36: each is a row of its own, as in Slack, so a
    // specific reply can be found, not only its thread's best match.
    expect(groups[1]?.items).toEqual([
      { kind: "root", value: "root:12:14", result: first },
      { kind: "root", value: "root:12:15", result: reply },
    ]);
    expect(groups[2]?.items).toEqual([
      { kind: "root", value: "root:36:36", result: task },
      { kind: "root", value: "root:36:37", result: taskReply },
    ]);
  });

  it("offers Browse channels with the actions", () => {
    const empty = buildSwitcherGroups({ query: "", channels, people, messages: [] });
    const actions = empty.find((group) => group.value === "actions");
    expect(actions?.items.map((item) => item.value)).toEqual([
      "action:new-channel",
      "action:browse-channels",
      "action:new-task",
      "action:files",
      "action:new-message",
      "action:direct-messages",
      "action:change-theme",
      "action:shortcuts",
    ]);
    const typed = buildSwitcherGroups({ query: "browse", channels, people, messages: [] });
    expect(typed.find((group) => group.value === "actions")?.items[0]?.value).toBe(
      "action:browse-channels",
    );
  });

  it("offers Message <name> for people, never agents, and your direct message hits", () => {
    const direct: SearchResult = {
      ...result,
      kind: "direct",
      id: "4",
      root: "1",
      channel: null,
      board: "dm-abcdefghij",
      excerpt: "deploy later",
    };
    const groups = buildSwitcherGroups({
      query: "toan",
      channels,
      people,
      messages: [direct, result],
    });
    const group = groups.find((each) => each.value === "direct");
    expect(group?.label).toBe("Direct messages");
    expect(group?.items.map((item) => item.value)).toEqual([
      "message:user:toan",
      "direct:dm-abcdefghij:4",
    ]);
    // A direct message is never listed as a thread.
    expect(
      groups.find((each) => each.value === "threads")?.items.map((item) => item.value),
    ).toEqual(["root:12:14"]);
  });

  it("finds Message <name> by the row's own words too", () => {
    const groups = buildSwitcherGroups({ query: "Message T", channels, people, messages: [] });
    expect(
      groups.find((each) => each.value === "direct")?.items.map((item) => item.value),
    ).toContain("message:user:toan");
  });

  it("puts Message <name> ahead of threads that only share the word message", () => {
    const thread: SearchResult = {
      ...result,
      id: "30",
      root: "30",
      rootTitle: "Second message from the same person should group under the first",
    };
    for (const query of ["Message T", "message toan ng", "Message Nguyen"]) {
      const groups = buildSwitcherGroups({ query, channels, people, messages: [thread] });
      expect(groups[0]?.items[0]?.value).toBe("message:user:toan");
    }
    // Only the word "message", or another name: the threads keep their place.
    for (const query of ["message", "Message Q"]) {
      const groups = buildSwitcherGroups({ query, channels, people, messages: [thread] });
      expect(groups[0]?.value).not.toBe("direct");
    }
    expect(isMessageCommand("Message Q", "Message QA Tester")).toBe(true);
    expect(isMessageCommand("Message toan x", "Message Toan Nguyen")).toBe(false);
    expect(isMessageCommand("Toan", "Message Toan Nguyen")).toBe(false);
  });

  it("offers Files, every file you can read, as an action", () => {
    const typed = buildSwitcherGroups({ query: "files", channels, people, messages: [] });
    expect(typed.find((group) => group.value === "actions")?.items[0]).toEqual({
      kind: "action",
      value: "action:files",
      action: "files",
      label: "Files",
    });
  });

  it("puts a page or action named exactly what was typed first", () => {
    const agent: Mentionable = {
      ...people[1]!,
      actor: "user:toan+e2e-files",
      profile: "e2e-files",
      name: "e2e-files via Toan Nguyen",
    };
    const thread = { ...result, rootTitle: "Files in threads" };
    const groups = buildSwitcherGroups({
      query: "Files",
      channels: [channel("files-team")],
      people: [agent],
      messages: [thread],
    });
    expect(groups.map((group) => group.value)).toEqual([
      "actions",
      "channels",
      "people",
      "threads",
    ]);
    expect(groups[0]?.items[0]?.value).toBe("action:files");
    // A partial name keeps the usual order.
    expect(
      buildSwitcherGroups({ query: "fil", channels: [], people: [agent], messages: [] }).map(
        (group) => group.value,
      ),
    ).toEqual(["people", "actions"]);
  });

  it("keeps a channel or person named exactly what was typed ahead of a page or action", () => {
    const byChannel = buildSwitcherGroups({
      query: "tasks",
      channels: [channel("tasks")],
      people: [],
      messages: [],
    });
    expect(byChannel.map((group) => group.value)).toEqual(["channels", "pages"]);
    expect(byChannel[0]?.items[0]?.value).toBe("channel:tasks");
    expect(
      buildSwitcherGroups({
        query: "#Files",
        channels: [channel("files")],
        people: [],
        messages: [],
      })[0]?.items[0]?.value,
    ).toBe("channel:files");
    const files: Mentionable = { ...people[1]!, actor: "user:files", handle: "files" };
    expect(
      buildSwitcherGroups({ query: "Files", channels: [], people: [files], messages: [] }).map(
        (group) => group.value,
      ),
    ).toEqual(["people", "actions"]);
  });
});

/** Where the list ends when no row wraps: every heading 36px, every row 32px. */
function switcherListHeight(groups: readonly SwitcherGroup[], maxHeight?: number): number {
  const layout = groups.map((group) => ({
    label: SWITCHER_LABEL_HEIGHT,
    rows: group.items.map(() => SWITCHER_ROW_HEIGHT),
  }));
  return switcherListEnd(layout, maxHeight);
}

describe("where the switcher's list ends", () => {
  it("gives every result 32px and stays below its cap", () => {
    const groups = [
      {
        value: "messages",
        label: "Messages",
        items: Array.from({ length: 20 }, (_, index) => ({
          kind: "root" as const,
          value: `root:${index}`,
          result,
        })),
      },
    ];
    expect(switcherListHeight([{ ...groups[0]!, items: groups[0]!.items.slice(0, 1) }])).toBe(
      16 + 36 + 32,
    );
    expect(switcherListHeight(groups, 400)).toBe(16 + 36 + 10 * 32);
  });

  it("ends at the destination group so Activity, Inbox and Tasks are all visible", () => {
    const groups = buildSwitcherGroups({
      query: "",
      channels: Array.from({ length: 8 }, (_, i) => channel(`channel-${i}`)),
      people: [],
      messages: [],
    });
    expect(switcherListHeight(groups)).toBe(16 + 36 + 8 * 32 + 8 + 36 + 4 * 32);
    const pages = groups.find((group) => group.value === "pages")!;
    expect(pages.items.slice(0, 3).map((item) => item.value)).toEqual([
      "page:activity",
      "page:inbox",
      "page:tasks",
    ]);
    expect(switcherListHeight(groups, 400)).toBe(16 + 36 + 8 * 32);
  });

  it("ends after a complete row when whole groups would leave the list mostly empty", () => {
    const groups = [
      {
        value: "mentions",
        label: "Mentions",
        items: [{ kind: "channel" as const, value: "channel:design", channel: channel("design") }],
      },
      {
        value: "messages",
        label: "Messages",
        items: Array.from({ length: 20 }, (_, index) => ({
          kind: "root" as const,
          value: `root:${index}`,
          result,
        })),
      },
    ];
    expect(switcherListHeight(groups, 400)).toBe(16 + 36 + 32 + 8 + 36 + 8 * 32);
  });
  it("ends on a whole row when a person's row wraps to two lines at phone width", () => {
    // "e2e" at 375 by 667: Channels (2 rows), People and agents (the third row wraps to 44px),
    // Threads; 409px of room once the count line takes its 32px.
    const layout = [
      { label: 36, rows: [32, 32] },
      { label: 36, rows: [32, 32, 44] },
      { label: 36, rows: Array.from({ length: 14 }, () => 32) },
    ];
    const end = switcherListEnd(layout, 409);
    // The rows fill the room down to the count line: the whole groups would leave 141px empty.
    expect(end).toBe(16 + 36 + 64 + 8 + 36 + 64 + 44 + 8 + 36 + 3 * 32);
    expect(end).toBeLessThanOrEqual(409);
    // At 375 by 812 (440px of room) the fourth thread row would be cut by the wrapped row's 12px.
    expect(switcherListEnd(layout, 440)).toBe(16 + 36 + 64 + 8 + 36 + 64 + 44 + 8 + 36 + 4 * 32);
  });

  it("ends after a whole group only when that leaves less than three rows of room", () => {
    const layout = [
      { label: 36, rows: [32, 32, 32] },
      { label: 36, rows: Array.from({ length: 10 }, () => 32) },
    ];
    const group = 16 + 36 + 3 * 32;
    // 95px of room left past the first group: it ends there.
    expect(switcherListEnd(layout, group + 95)).toBe(group);
    // 96px (three rows' worth): the next group's heading and the row that fits under it show.
    expect(switcherListEnd(layout, group + 96)).toBe(group + 8 + 36 + 32);
  });

  it("keeps a complete first result after a heading and shrinks short lists", () => {
    expect(
      switcherListHeight([
        {
          value: "pages",
          label: "Go to",
          items: [{ kind: "page", value: "page:inbox", page: "inbox", label: "Inbox" }],
        },
      ]),
    ).toBe(16 + 36 + 32);
    expect(switcherListHeight([])).toBe(16);
  });
});

it("preserves membership and visibility metadata for switcher channel icons", () => {
  const membersOnly = channel("design", { kind: "members", visibility: "public" });
  const groups = buildSwitcherGroups({
    query: "",
    channels: [membersOnly],
    people: [],
    messages: [],
  });
  const item = groups
    .flatMap((group) => group.items)
    .find((candidate) => candidate.kind === "channel");
  expect(item?.kind === "channel" && item.channel).toEqual(membersOnly);
});

it("search hits open the matching task or channel and highlight replies", () => {
  const hit = { ...result, kind: "task" as const, channel: null, root: "21", id: "22" };
  expect(rootTarget("main", { id: hit.root, channel: hit.channel }, hit.id)).toEqual({
    to: "/board/$board/tasks",
    params: { board: "main" },
    search: { task: 21, message: 22 },
  });
  expect(rootTarget("main", { id: result.root, channel: result.channel }, result.id)).toEqual({
    to: "/board/$board/c/$",
    params: { board: "main", _splat: "eng" },
    search: { thread: 12, message: 14 },
  });
});

function recentEvent(id: string, at: number, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    event: {
      seq: at,
      at,
      subject: id,
      channel: "eng",
      type: "message.posted",
      by: null,
      cause: null,
      payload: {},
    },
    message: { id, re: null, kind: "thread", title: `Thread ${id}`, excerpt: "", deleted: false },
    ...extra,
  };
}

describe("pickRecentRoots", () => {
  it("picks five distinct roots by latest activity, including replies and tasks", () => {
    const task = recentEvent("21", 2, {
      event: { ...recentEvent("21", 2).event, channel: null },
      message: {
        id: "21",
        re: null,
        kind: "task",
        title: "Fix login",
        excerpt: "",
        deleted: false,
      },
      other: undefined,
    });
    const rows = [
      recentEvent("1", 1),
      task,
      recentEvent("2", 3),
      recentEvent("3", 4),
      recentEvent("4", 5),
      recentEvent("5", 6),
      recentEvent("6", 7),
      recentEvent("22", 9, {
        event: { ...recentEvent("22", 9).event, channel: null },
        message: { id: "22", re: "21", title: "", excerpt: "reply", deleted: false },
      }),
    ];
    const recent = pickRecentRoots(rows);
    expect(recent.map((root) => root.id)).toEqual(["21", "6", "5", "4", "3"]);
    expect(recent[0]).toMatchObject({ channel: null, title: "Fix login" });
    expect(rows[0]!.event.at).toBe(1);
  });
  it("ignores channel events and deleted messages, and hydrates missing titles later", () => {
    const row = recentEvent("8", 1);
    expect(
      pickRecentRoots([
        { ...row, message: { ...row.message!, deleted: true } },
        { ...row, event: { ...row.event, type: "channel.created" } },
      ]),
    ).toEqual([]);
    expect(pickRecentRoots([{ ...row, message: null }])[0]).toMatchObject({ id: "8", title: null });
  });
  it("puts Recent first only for an empty query and opens the root itself", () => {
    const recent = pickRecentRoots([recentEvent("8", 1)]);
    const groups = buildSwitcherGroups({ query: "", channels, people, messages: [], recent });
    expect(groups[0]!.value).toBe("recent");
    const item = groups[0]!.items[0]!;
    expect(item.kind === "recent" && rootTarget("main", item.root)).toMatchObject({
      search: { thread: 8 },
    });
    expect(
      buildSwitcherGroups({ query: "eng", channels, people, messages: [], recent }).some(
        (g) => g.value === "recent",
      ),
    ).toBe(false);
  });
});

describe("searchCutText", () => {
  it("says how many messages matched when the switcher shows only one page of them", () => {
    expect(searchCutText(20, 57)).toBe("20 of 57 matches shown.");
  });

  it("says the server stopped counting at 1,000", () => {
    expect(searchCutText(20, 1000, true)).toBe("20 of 1,000+ matches shown.");
  });

  it("says nothing when every match is shown, or none is", () => {
    expect(searchCutText(20, 20)).toBeNull();
    expect(searchCutText(3, 3)).toBeNull();
    expect(searchCutText(0, 0)).toBeNull();
  });
});
