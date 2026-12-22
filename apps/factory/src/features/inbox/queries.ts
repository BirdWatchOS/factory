// The Inbox: mentions of you, tasks assigned to you, and task runs (a run you sent, or one on a
// task assigned to you, ended: "Run ended"; a run asked you a question: "Waiting for you"), newest
// first, and the count the sidebar badge, the tab title and the floating sidebar button show.
import { boardQuery } from "~/data/board-query";
import type { Sidebar } from "~/data/queries";
import { api, type FunctionReturnType } from "~/lib/api";

export type InboxData = FunctionReturnType<typeof api.board.inbox>;
export type InboxThread = InboxData["assigned"][number];
export type InboxMention = InboxData["mentions"][number];
export type InboxRun = InboxData["runs"][number];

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
    }
  | {
      kind: "run";
      key: string;
      root: string;
      at: number;
      unread: boolean;
      run: InboxRun;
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

function runItem(run: InboxRun): InboxItem {
  return {
    kind: "run",
    key: `run-${run.reason}-${run.run.id}`,
    root: run.thread.root.id,
    at: run.run.endedAt ?? run.run.startedAt ?? run.thread.lastActivityAt,
    unread: run.unread,
    run,
  };
}

/**
 * A "Waiting for you" item: it stays until you reply to the agent, so it has no Mark read, E
 * skips it and Mark all read leaves it.
 */
export function clearsOnReply(item: InboxItem): boolean {
  return item.kind === "run" && item.run.reason === "waiting";
}

/**
 * How many of the `unread` threads (inboxCounts) Mark all read clears: all but those whose only
 * unread item is a "Waiting for you".
 */
export function markableCount(inbox: InboxData, unread: number): number {
  const others = new Set([
    ...inbox.mentions.filter((m) => m.unread).map((m) => m.thread.root.id),
    ...inbox.assigned.filter((t) => t.unread).map((t) => t.root.id),
    ...inbox.runs.filter((r) => r.unread && r.reason !== "waiting").map((r) => r.thread.root.id),
  ]);
  const waitingOnly = new Set(
    inbox.runs
      .filter((r) => r.unread && r.reason === "waiting" && !others.has(r.thread.root.id))
      .map((r) => r.thread.root.id),
  );
  return Math.max(0, unread - waitingOnly.size);
}

/**
 * Mentions, assignments and runs, newest first. All and Unread show each thread once: a run item
 * stands for its task (it says the most), else the newest item. Runs show in All and Unread only.
 */
export function inboxItems(inbox: InboxData, tab: InboxTab | undefined): InboxItem[] {
  const mentions = inbox.mentions.map(mentionItem).sort((a, b) => b.at - a.at);
  const assigned = inbox.assigned.map(assignedItem).sort((a, b) => b.at - a.at);
  if (tab === "mentions") return mentions;
  if (tab === "assigned") return assigned;
  const runs = inbox.runs.map(runItem);
  const chosen = new Map<string, InboxItem>();
  for (const item of [...runs, ...mentions, ...assigned]) {
    const held = chosen.get(item.root);
    if (!held) chosen.set(item.root, item);
    else if (held.kind !== "run" && (item.kind === "run" || item.at > held.at)) {
      chosen.set(item.root, item);
    }
  }
  // A run item keeps the newest time of its thread's items, so it sorts where the thread did.
  const newest = new Map<string, number>();
  for (const item of [...runs, ...mentions, ...assigned]) {
    newest.set(item.root, Math.max(newest.get(item.root) ?? 0, item.at));
  }
  const all = [...chosen.values()].sort(
    (a, b) => (newest.get(b.root) ?? b.at) - (newest.get(a.root) ?? a.at),
  );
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
        ...inbox.runs.filter((r) => r.unread).map((r) => r.thread.root.id),
      ]).size,
  };
}

/** The newest message number in an item's thread, for "Mark read". */
export function newestInThread(item: InboxItem): number {
  const summary =
    item.kind === "mention"
      ? item.mention.thread
      : item.kind === "run"
        ? item.run.thread
        : item.thread;
  const last = Number(summary.last?.id ?? summary.root.id);
  const mention = item.kind === "mention" ? Number(item.mention.message) : 0;
  return Math.max(last, mention, Number(summary.root.id));
}
