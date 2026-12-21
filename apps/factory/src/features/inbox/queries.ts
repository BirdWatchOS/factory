// The Inbox: mentions of you and tasks assigned to you, newest first, and the count the
// sidebar badge, the tab title and the floating sidebar button show.
import { boardQuery } from "~/data/board-query";
import type { Sidebar } from "~/data/queries";
import { api, type FunctionReturnType } from "~/lib/api";

export type InboxData = FunctionReturnType<typeof api.board.inbox>;
export type InboxThread = InboxData["assigned"][number];
export type InboxMention = InboxData["mentions"][number];

/**
 * What needs you in the Inbox: unread mentions, unread assigned tasks, and unread run ends and
 * runs waiting for you. One count for every place that shows it.
 */
export function inboxBadgeCount(
  sidebar: Pick<Sidebar, "unreadMentions" | "unreadAssigned" | "unreadRuns">,
): number {
  return sidebar.unreadMentions + sidebar.unreadAssigned + sidebar.unreadRuns;
}

export function inboxQuery(board: string) {
  return boardQuery(api.board.inbox, { board });
}

export const INBOX_TABS = ["unread", "mentions", "assigned"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

export interface InboxSearch {
  /** Unread, Mentions or Assigned. Everything when left out. */
  tab?: InboxTab;
}

export function validateInboxSearch(raw: Record<string, unknown>): InboxSearch {
  const tab = raw.tab;
  return typeof tab === "string" && (INBOX_TABS as readonly string[]).includes(tab)
    ? { tab: tab as InboxTab }
    : {};
}

export type InboxItem =
  | {
      kind: "mention";
      key: string;
      root: string;
      at: number;
      unread: boolean;
      mention: InboxMention;
    }
  | {
      kind: "assigned";
      key: string;
      root: string;
      at: number;
      unread: boolean;
      thread: InboxThread;
    };

function mentionItem(mention: InboxMention): InboxItem {
  return {
    kind: "mention",
    key: `mention-${mention.message}`,
    root: mention.thread.root.id,
    at: mention.at,
    unread: mention.unread === true,
    mention,
  };
}

function assignedItem(thread: InboxThread): InboxItem {
  return {
    kind: "assigned",
    key: `assigned-${thread.root.id}`,
    root: thread.root.id,
    at: thread.root.task?.updatedAt ?? thread.lastActivityAt,
    unread: thread.unread === true,
    thread,
  };
}

/** Mentions and assignments, newest first, with each thread once in All. */
export function inboxItems(inbox: InboxData, tab: InboxTab | undefined): InboxItem[] {
  const mentions = inbox.mentions.map(mentionItem).sort((a, b) => b.at - a.at);
  const assigned = inbox.assigned.map(assignedItem).sort((a, b) => b.at - a.at);
  if (tab === "mentions") return mentions;
  if (tab === "assigned") return assigned;
  const seen = new Set<string>();
  const rest: InboxItem[] = [];
  for (const item of [...mentions, ...assigned].sort((a, b) => b.at - a.at)) {
    if (seen.has(item.root)) continue;
    seen.add(item.root);
    rest.push(item);
  }
  const all = rest;
  return tab === "unread" ? all.filter((item) => item.unread) : all;
}

/** Unread counts for each tab and for the deduplicated All list. */
export function inboxCounts(inbox: InboxData) {
  const unread = (list: readonly { unread?: boolean | undefined }[]) =>
    list.filter((item) => item.unread === true).length;
  return {
    mentions: unread(inbox.mentions),
    mentionsUnread: unread(inbox.mentions),
    assigned: unread(inbox.assigned),
    unread:
      inbox.unreadCount ??
      new Set([
        ...inbox.mentions.filter((m) => m.unread).map((m) => m.thread.root.id),
        ...inbox.assigned.filter((t) => t.unread).map((t) => t.root.id),
      ]).size,
  };
}

/** The newest message number in an item's thread, for "Mark read". */
export function newestInThread(item: InboxItem): number {
  const summary = item.kind === "mention" ? item.mention.thread : item.thread;
  const last = Number(summary.last?.id ?? summary.root.id);
  const mention = item.kind === "mention" ? Number(item.mention.message) : 0;
  return Math.max(last, mention, Number(summary.root.id));
}
