// What the quick switcher lists for a query, in groups. Pure, so it is tested; the dialog in
// quick-switcher.tsx draws the rows and runs the picked one.
import { matchSorter } from "match-sorter";

import type { Mentionable, SidebarChannel } from "~/data/queries";
import type { ActivityRow, TaskStatus } from "~/lib/board";
import { activityRoots } from "~/features/activity/story-links";
import { rootTitle } from "~/features/search/root-target";

import type { SearchResult } from "~/features/search/queries";
import { SEND_TO_AGENT_SHORTCUT } from "~/shell/shortcuts";

export type SwitcherPage = "activity" | "inbox" | "tasks" | "settings";
export type SwitcherAction =
  | "new-channel"
  | "browse-channels"
  | "new-task"
  | "files"
  | "change-theme"
  | "shortcuts"
  | "new-message"
  | "direct-messages";

/** Actions on the task open in the right panel (features/tasks/task-keys.ts). */
export type SwitcherTaskAction =
  | "task-status"
  | "task-priority"
  | "task-assign"
  | "task-assign-me"
  | "task-label"
  | "task-send"
  | "task-copy-link";

/** Actions on the tasks selected on the Tasks page or the Inbox (features/tasks/selection). */
export type SwitcherSelectionMenu = "status" | "priority" | "assignee" | "labels";

export interface RecentRoot {
  id: string;
  channel: string | null;
  title: string | null;
  status?: TaskStatus;
}

/** Most recent visible activity per root; replies update the root, without adding duplicates. */
export function pickRecentRoots(rows: readonly ActivityRow[]): RecentRoot[] {
  const sorted = [...rows].sort((a, b) => b.event.at - a.event.at || b.event.seq - a.event.seq);
  const roots = activityRoots(sorted);
  const seen = new Set<string>();
  const recent: RecentRoot[] = [];
  for (const row of sorted) {
    if (row.message?.deleted || row.event.type.startsWith("channel.")) continue;
    const id = row.message ? (row.message.re ?? row.message.id) : row.event.subject;
    if (!id || !/^\d+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const root = roots.get(id);
    recent.push({
      id,
      channel: root?.kind === "task" || root?.task || root?.status ? null : row.event.channel,
      title: root ? rootTitle({ title: root.title, text: root.excerpt, kind: root.kind }) : null,
      status: root?.task?.status ?? root?.status,
    });
    if (recent.length === 5) break;
  }
  return recent;
}

export type SwitcherItem =
  | { kind: "recent"; value: string; root: RecentRoot }
  | { kind: "channel"; value: string; channel: SidebarChannel }
  | { kind: "thread"; value: string; number: number }
  | { kind: "page"; value: string; page: SwitcherPage; label: string }
  | { kind: "person"; value: string; person: Mentionable }
  | { kind: "root"; value: string; result: SearchResult }
  | { kind: "message"; value: string; person: Mentionable }
  | { kind: "direct"; value: string; result: SearchResult }
  | { kind: "action"; value: string; action: SwitcherAction; label: string }
  | {
      kind: "task-action";
      value: string;
      action: SwitcherTaskAction;
      label: string;
      key?: string;
      /** A shortcut with modifiers, printed for this platform (shell/shortcuts.ts). */
      keys?: readonly string[];
    }
  | {
      kind: "selection-action";
      value: string;
      menu: SwitcherSelectionMenu;
      label: string;
      key: string;
    };

export interface SwitcherGroup {
  /** A stable id for the group. */
  value: string;
  label: string;
  items: SwitcherItem[];
}

export const SWITCHER_PAGES: readonly { page: SwitcherPage; label: string }[] = [
  { page: "activity", label: "Activity" },
  { page: "inbox", label: "Inbox" },
  { page: "tasks", label: "Tasks" },
  { page: "settings", label: "Settings" },
];

export const SWITCHER_ACTIONS: readonly { action: SwitcherAction; label: string }[] = [
  { action: "new-channel", label: "New channel" },
  { action: "browse-channels", label: "Browse channels" },
  { action: "new-task", label: "New task" },
  // Every file you can read on the board, in the Files list (the right panel).
  { action: "files", label: "Files" },
  { action: "new-message", label: "New message" },
  { action: "direct-messages", label: "All direct messages" },
  { action: "change-theme", label: "Change theme" },
  { action: "shortcuts", label: "Keyboard shortcuts" },
];

/** Shown while a task you may change is open, with the key that does the same. */
export const SWITCHER_TASK_ACTIONS: readonly {
  action: SwitcherTaskAction;
  label: string;
  key?: string;
  keys?: readonly string[];
}[] = [
  { action: "task-status", label: "Change status…", key: "S" },
  { action: "task-priority", label: "Set priority…", key: "P" },
  { action: "task-assign", label: "Assign to…", key: "A" },
  { action: "task-assign-me", label: "Assign to me", key: "I" },
  { action: "task-label", label: "Add label…", key: "L" },
  { action: "task-copy-link", label: "Copy task link" },
];

/** Shown with the open task's actions while its panel shows Send to agent (features/tasks/agent-run). */
export const SWITCHER_SEND_ACTION: (typeof SWITCHER_TASK_ACTIONS)[number] = {
  action: "task-send",
  label: "Send to agent…",
  keys: SEND_TO_AGENT_SHORTCUT.keys,
};

/** The open task's actions: Send to agent… after Add label… when the task can be sent. */
export function taskActions(sendable: boolean): (typeof SWITCHER_TASK_ACTIONS)[number][] {
  if (!sendable) return [...SWITCHER_TASK_ACTIONS];
  const at = SWITCHER_TASK_ACTIONS.findIndex((item) => item.action === "task-label") + 1;
  return [
    ...SWITCHER_TASK_ACTIONS.slice(0, at),
    SWITCHER_SEND_ACTION,
    ...SWITCHER_TASK_ACTIONS.slice(at),
  ];
}

/** "Change status of 3 tasks…": shown while tasks are selected, with the key that does the same. */
export function selectionActions(count: number): SwitcherItem[] {
  const tasks = count === 1 ? "1 task" : `${count} tasks`;
  const items: Array<{ menu: SwitcherSelectionMenu; label: string; key: string }> = [
    { menu: "status", label: `Change status of ${tasks}…`, key: "S" },
    { menu: "priority", label: `Set priority of ${tasks}…`, key: "P" },
    { menu: "assignee", label: `Assign ${tasks} to…`, key: "A" },
    { menu: "labels", label: `Add or remove a label on ${tasks}…`, key: "L" },
  ];
  return items.map(({ menu, label, key }) => ({
    kind: "selection-action",
    value: `selection-action:${menu}`,
    menu,
    label,
    key,
  }));
}

const MAX_CHANNELS = 8;
const MAX_PEOPLE = 6;
/** "Message <name>" rows for a typed name. */
const MAX_MESSAGE_PEOPLE = 3;

/** "12" or "#12" is a thread number; anything else is null. */
export function threadNumber(query: string): number | null {
  const match = /^#?(\d{1,9})$/.exec(query.trim());
  if (!match?.[1]) return null;
  const n = Number(match[1]);
  return n > 0 ? n : null;
}

const channelItem = (channel: SidebarChannel): SwitcherItem => ({
  kind: "channel",
  value: `channel:${channel.path}`,
  channel,
});
const pageItem = ({ page, label }: (typeof SWITCHER_PAGES)[number]): SwitcherItem => ({
  kind: "page",
  value: `page:${page}`,
  page,
  label,
});
const actionItem = ({ action, label }: (typeof SWITCHER_ACTIONS)[number]): SwitcherItem => ({
  kind: "action",
  value: `action:${action}`,
  action,
  label,
});
const taskActionItem = ({
  action,
  label,
  key,
  keys,
}: (typeof SWITCHER_TASK_ACTIONS)[number]): SwitcherItem => ({
  kind: "task-action",
  value: `task-action:${action}`,
  action,
  label,
  ...(key ? { key } : {}),
  ...(keys ? { keys } : {}),
});
const personItem = (person: Mentionable): SwitcherItem => ({
  kind: "person",
  value: `person:${person.actor}`,
  person,
});
/**
 * A message that matches, in its thread or task: each match is its own row, as in Slack, so a
 * thread with several matching replies shows each of them, best match first.
 */
const rootItem = (result: SearchResult): SwitcherItem => ({
  kind: "root",
  value: `root:${result.root}:${result.id}`,
  result,
});
/** "Message Maya": opens your conversation with Maya, or New message with her filled in. */
const messageItem = (person: Mentionable): SwitcherItem => ({
  kind: "message",
  value: `message:${person.principal}`,
  person,
});
/** A direct message hit: only yours, from your own conversations (lib/search.ts). */
const directItem = (result: SearchResult): SwitcherItem => ({
  kind: "direct",
  value: `direct:${result.board ?? ""}:${result.id}`,
  result,
});

/**
 * The groups for a query. Empty: recent roots, channels with a mention, the other channels in sidebar order,
 * pages and actions. Typed: the thread for "#12", then matching channels, people and agents, pages,
 * the matching messages in threads and tasks (from the server, each its own row, so a thread can
 * show several) and actions. A page or action named exactly what was typed moves to the front,
 * unless a channel path, a person's handle or an agent profile equals it too.
 * While tasks are selected, their actions come first ("3 selected"); while a task you may
 * change is open, its actions come next ("Task #12"). Empty groups are left out.
 */
export function buildSwitcherGroups({
  query,
  channels,
  people,
  messages,
  recent = [],
  task = null,
  sendable = false,
  selected = 0,
}: {
  query: string;
  channels: readonly SidebarChannel[];
  people: readonly Mentionable[];
  messages: readonly SearchResult[];
  recent?: readonly RecentRoot[];
  /** The open task's number, when you may change it. */
  task?: string | null;
  /** The open task's panel shows Send to agent: its actions include "Send to agent…". */
  sendable?: boolean;
  /** How many tasks are selected on the page (features/tasks/selection). */
  selected?: number;
}): SwitcherGroup[] {
  const text = query.trim();
  const groups: SwitcherGroup[] = [];
  const add = (value: string, label: string, items: SwitcherItem[]) => {
    if (items.length > 0) groups.push({ value, label, items });
  };

  const taskLabel = task ? `Task #${task}` : "";
  const selectionLabel = `${selected} selected`;
  if (!text) {
    if (selected > 0) add("selection", selectionLabel, selectionActions(selected));
    if (task) add("task", taskLabel, taskActions(sendable).map(taskActionItem));
    add(
      "recent",
      "Recent",
      recent.map((root) => ({ kind: "recent", value: `recent:${root.id}`, root })),
    );
    const mentioned = (channel: SidebarChannel) => channel.mentions > 0;
    add("mentions", "Mentions", channels.filter(mentioned).map(channelItem));
    add("channels", "Channels", channels.filter((c) => !mentioned(c)).map(channelItem));
    add("pages", "Go to", SWITCHER_PAGES.map(pageItem));
    add("actions", "Actions", SWITCHER_ACTIONS.map(actionItem));
    return groups;
  }

  if (selected > 0) {
    add(
      "selection",
      selectionLabel,
      matchSorter(selectionActions(selected), text, {
        keys: [(item) => (item.kind === "selection-action" ? item.label : "")],
      }),
    );
  }
  if (task) {
    add(
      "task",
      taskLabel,
      matchSorter(taskActions(sendable), text, { keys: ["label"] }).map(taskActionItem),
    );
  }
  const thread = threadNumber(text);
  if (thread !== null) {
    add("thread", "Jump to", [{ kind: "thread", value: `thread:${thread}`, number: thread }]);
  }
  const channelQuery = text.replace(/^#/, "");
  add(
    "channels",
    "Channels",
    matchSorter([...channels], channelQuery, { keys: ["path"] })
      .slice(0, MAX_CHANNELS)
      .map(channelItem),
  );
  const personQuery = text.replace(/^@/, "");
  add(
    "people",
    "People and agents",
    matchSorter([...people], personQuery, {
      keys: ["handle", "name", (person) => person.profile ?? ""],
    })
      .slice(0, MAX_PEOPLE)
      .map(personItem),
  );
  add("pages", "Go to", matchSorter([...SWITCHER_PAGES], text, { keys: ["label"] }).map(pageItem));
  add("threads", "Threads", messages.filter((result) => result.kind === "thread").map(rootItem));
  add("tasks", "Tasks", messages.filter((result) => result.kind === "task").map(rootItem));
  // Direct messages: "Message <name>" for the people who match, by name or by the row's own
  // words ("Message T"), then your messages that do.
  add("direct", "Direct messages", [
    ...matchSorter(
      people.filter((person) => person.kind === "person"),
      personQuery,
      { keys: ["handle", "name", (person) => `Message ${person.name}`] },
    )
      .slice(0, MAX_MESSAGE_PEOPLE)
      .map(messageItem),
    ...messages.filter((result) => result.kind === "direct").map(directItem),
  ]);
  add(
    "actions",
    "Actions",
    matchSorter([...SWITCHER_ACTIONS], text, { keys: ["label"] }).map(actionItem),
  );
  // "Message Q": a person's Message row that holds every typed word comes first, so Enter opens
  // it, not a thread that only shares the word "message".
  const messageRow = (group: SwitcherGroup) =>
    group.items.some(
      (item) => item.kind === "message" && isMessageCommand(text, `Message ${item.person.name}`),
    );
  if (groups.some(messageRow)) {
    return [...groups.filter(messageRow), ...groups.filter((group) => !messageRow(group))];
  }
  // A page or action named exactly what was typed ("files", "Tasks") comes first, so Enter
  // runs it; match-sorter already puts it first in its own group. A channel or person named just
  // as exactly keeps its place at the front: typing a channel's name still opens the channel.
  const same = (value: string | null | undefined, typed: string) =>
    value?.toLowerCase() === typed.toLowerCase();
  if (
    channels.some((channel) => same(channel.path, channelQuery)) ||
    people.some((person) => same(person.handle, personQuery) || same(person.profile, personQuery))
  ) {
    return groups;
  }
  const named = (group: SwitcherGroup) =>
    group.items.some(
      (item) => (item.kind === "page" || item.kind === "action") && same(item.label, text),
    );
  return [...groups.filter(named), ...groups.filter((group) => !named(group))];
}

/** Words in lower case, split at anything not a letter or a digit. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Whether what is typed asks for this "Message <name>" row: it starts with the word "message",
 * names more than that, and every word is one of the row's (the last may be a word's start), as
 * "Message Q" is for "Message QA Tester".
 */
export function isMessageCommand(query: string, label: string): boolean {
  const typed = words(query);
  if (typed[0] !== "message" || typed.length < 2) return false;
  const own = words(label);
  const last = typed.length - 1;
  return typed.every((word, i) =>
    i === last ? own.some((each) => each.startsWith(word)) : own.includes(word),
  );
}

/**
 * Heights the switcher renders: a group heading and one result row (quick-switcher.tsx). A row
 * can wrap to two lines at phone width (a person's name, handle and role); the list then measures
 * its real rows (SwitcherListLayout).
 */
export const SWITCHER_LABEL_HEIGHT = 36;
export const SWITCHER_ROW_HEIGHT = 32;
/** Room above each group's top rule, so a list cut after a whole group never shows the next rule. */
export const SWITCHER_GROUP_GAP = 8;
/** The list's padding, above its first group and below its last row (CommandList's p-2). */
export const SWITCHER_LIST_PADDING = 16;
/** The line under the list that says the search's hits were cut ("20 of 57 shown"). */
export const SWITCHER_CUT_HEIGHT = 32;

/**
 * What the line under the list says when the server found more messages than it sent: the
 * switcher shows one page, and the app has no full search view to open, so it says how many
 * matched (the line adds how to narrow them). The server counts up to 1,000; `capped` says more
 * match ("1,000+"). Null when every match is shown.
 */
export function searchCutText(shown: number, total: number, capped = false): string | null {
  if (shown <= 0 || (total <= shown && !capped)) return null;
  return `${shown} of ${total.toLocaleString("en-US")}${capped ? "+" : ""} matches shown.`;
}

/** The switcher's list as laid out: each group's heading height and its rows' heights. */
export type SwitcherListLayout = ReadonlyArray<{ label: number; rows: readonly number[] }>;

/**
 * Where the list ends, so its last row shows whole: after a whole group when that leaves less
 * than three rows of room empty, otherwise after the last row that fits, never after a group
 * heading. Worked out from the rows' real heights, so a row that wraps to two lines moves the end
 * with it.
 */
export function switcherListEnd(layout: SwitcherListLayout, maxHeight = 480): number {
  let height = SWITCHER_LIST_PADDING;
  let lastResult = height;
  let lastGroup = height;
  for (const [index, group] of layout.entries()) {
    height += (index > 0 ? SWITCHER_GROUP_GAP : 0) + group.label;
    for (const row of group.rows) {
      height += row;
      if (height > maxHeight) {
        return maxHeight - lastGroup < 3 * SWITCHER_ROW_HEIGHT ? lastGroup : lastResult;
      }
      lastResult = height;
    }
    lastGroup = height;
  }
  return lastResult;
}
