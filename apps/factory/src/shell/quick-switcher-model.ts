// What the quick switcher lists for a query, in groups. Pure, so it is tested; the dialog in
// quick-switcher.tsx draws the rows and runs the picked one.
import { matchSorter } from "match-sorter";

import type { Mentionable, SidebarChannel } from "~/data/queries";
import type { SearchResult } from "~/features/search/queries";

export type SwitcherPage = "activity" | "inbox" | "tasks" | "settings";
export type SwitcherAction =
  | "new-channel"
  | "browse-channels"
  | "new-task"
  | "change-theme"
  | "shortcuts";

export type SwitcherItem =
  | { kind: "channel"; value: string; channel: SidebarChannel }
  | { kind: "thread"; value: string; number: number }
  | { kind: "page"; value: string; page: SwitcherPage; label: string }
  | { kind: "person"; value: string; person: Mentionable }
  | { kind: "message"; value: string; result: SearchResult }
  | { kind: "action"; value: string; action: SwitcherAction; label: string };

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
  { action: "change-theme", label: "Change theme" },
  { action: "shortcuts", label: "Keyboard shortcuts" },
];

const MAX_CHANNELS = 8;
const MAX_PEOPLE = 6;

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
const personItem = (person: Mentionable): SwitcherItem => ({
  kind: "person",
  value: `person:${person.actor}`,
  person,
});
const messageItem = (result: SearchResult): SwitcherItem => ({
  kind: "message",
  value: `message:${result.id}`,
  result,
});

const isUnread = (channel: SidebarChannel) => channel.unread || channel.mentions > 0;

/**
 * The groups for a query. Empty: unread channels, the other channels, the pages and the
 * actions. Typed: the thread for "#12", then matching channels, people and agents, pages,
 * messages (from the server) and actions. Empty groups are left out.
 */
export function buildSwitcherGroups({
  query,
  channels,
  people,
  messages,
}: {
  query: string;
  channels: readonly SidebarChannel[];
  people: readonly Mentionable[];
  messages: readonly SearchResult[];
}): SwitcherGroup[] {
  const text = query.trim();
  const groups: SwitcherGroup[] = [];
  const add = (value: string, label: string, items: SwitcherItem[]) => {
    if (items.length > 0) groups.push({ value, label, items });
  };

  if (!text) {
    const unread = channels
      .filter(isUnread)
      .toSorted((a, b) => b.mentions - a.mentions || (a.path < b.path ? -1 : 1));
    add("unread", "Unread", unread.map(channelItem));
    add("channels", "Channels", channels.filter((c) => !isUnread(c)).map(channelItem));
    add("pages", "Go to", SWITCHER_PAGES.map(pageItem));
    add("actions", "Actions", SWITCHER_ACTIONS.map(actionItem));
    return groups;
  }

  const thread = threadNumber(text);
  if (thread !== null) {
    add("thread", "Thread", [{ kind: "thread", value: `thread:${thread}`, number: thread }]);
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
  add("messages", "Messages", messages.map(messageItem));
  add(
    "actions",
    "Actions",
    matchSorter([...SWITCHER_ACTIONS], text, { keys: ["label"] }).map(actionItem),
  );
  return groups;
}
