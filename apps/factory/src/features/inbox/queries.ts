// The Inbox: blocked tasks that wait on you, mentions of you, and tasks assigned to you. The
// server sends three lists; the page shows them as tabs, or all together newest first.
import { convexQuery } from "@convex-dev/react-query";
import type { FunctionReturnType } from "convex/server";

import { api } from "~/lib/api";

export type InboxData = FunctionReturnType<typeof api.board.inbox>;
export type InboxThread = InboxData["needsYou"][number];
export type InboxMention = InboxData["mentions"][number];

export function inboxQuery(board: string) {
  return convexQuery(api.board.inbox, { board });
}

export const INBOX_TABS = ["unread", "needs", "mentions", "assigned"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

export interface InboxSearch {
  /** Unread, Needs you, Mentions or Assigned. Everything when left out. */
  tab?: InboxTab;
}

export function validateInboxSearch(raw: Record<string, unknown>): InboxSearch {
  const tab = raw.tab;
  return typeof tab === "string" && (INBOX_TABS as readonly string[]).includes(tab)
    ? { tab: tab as InboxTab }
    : {};
}

export type InboxItem =
  | { kind: "needs"; key: string; root: string; at: number; unread: boolean; thread: InboxThread }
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

function needsItem(thread: InboxThread): InboxItem {
  return {
    kind: "needs",
    key: `needs-${thread.root.id}`,
    root: thread.root.id,
    at: thread.root.task?.hold?.at ?? thread.lastActivityAt,
    unread: thread.unread === true,
    thread,
  };
}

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

/**
 * The rows for a tab. "All" puts what needs you first, then mentions and assignments, newest
 * first, with each thread once: a mention in a task that needs you shows as needing you.
 */
export function inboxItems(inbox: InboxData, tab: InboxTab | undefined): InboxItem[] {
  const needs = inbox.needsYou.map(needsItem);
  const mentions = inbox.mentions.map(mentionItem).sort((a, b) => b.at - a.at);
  const assigned = inbox.assigned.map(assignedItem).sort((a, b) => b.at - a.at);
  if (tab === "needs") return needs;
  if (tab === "mentions") return mentions;
  if (tab === "assigned") return assigned;
  const seen = new Set(needs.map((item) => item.root));
  const rest: InboxItem[] = [];
  for (const item of [...mentions, ...assigned].sort((a, b) => b.at - a.at)) {
    if (seen.has(item.root)) continue;
    seen.add(item.root);
    rest.push(item);
  }
  const all = [...needs, ...rest];
  return tab === "unread" ? all.filter((item) => item.unread) : all;
}

/** Unread counts for each tab and for the deduplicated All list. */
export function inboxCounts(inbox: InboxData) {
  const unread = (list: readonly { unread?: boolean | undefined }[]) =>
    list.filter((item) => item.unread === true).length;
  return {
    needs: unread(inbox.needsYou),
    mentions: unread(inbox.mentions),
    mentionsUnread: unread(inbox.mentions),
    assigned: unread(inbox.assigned),
    unread:
      inbox.unreadCount ??
      new Set([
        ...inbox.needsYou.filter((t) => t.unread).map((t) => t.root.id),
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
