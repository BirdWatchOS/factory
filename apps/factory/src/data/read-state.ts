// Read marks: how far the signed-in person has read each channel and thread. Marking is
// optimistic, so a channel's bold text and mention pill clear the moment it opens. Calls that
// would not move a mark are dropped here, so screens can call these on every update.
import { useQueryClient } from "@tanstack/react-query";

import { useBoardMutation } from "~/data/mutations";
import {
  channelMarkChanges,
  inboxWithRead,
  type SidebarData,
  type ThreadData,
  sidebarWithChannelMark,
  sidebarWithMentionsRead,
  threadMarkChanges,
  threadReadThrough,
  threadWithReadMark,
  timelineWithThreadMark,
} from "~/data/optimistic";
import { q } from "~/data/queries";
import { api } from "~/lib/api";

export interface ChannelMark {
  board: string;
  channel: string;
  /** The newest root message number read; with unread, the first root to show as new. */
  through: number;
  /** "Mark unread from here": the mark moves back to just before `through`. */
  unread?: boolean;
  /**
   * A "Mark as read" the person asked for (not reading by scrolling): an open timeline drops its
   * New line. Listeners hear it even when the mark does not move.
   */
  explicit?: boolean;
}

export interface ThreadMark {
  board: string;
  /** The thread's root message number. */
  root: number;
  /** The newest message number read in the thread; with unread, the first one to show as new. */
  through: number;
  /** "Mark unread from here": the mark moves back to just before `through`. */
  unread?: boolean;
}

// Browser memory of the marks already sent, so repeated calls with the same number are free.
// Only event handlers and effects call these, so this never runs on the server.
const sentChannelMarks = new Map<string, number>();
const sentThreadMarks = new Map<string, number>();

function alreadySent(sent: Map<string, number>, key: string, through: number): boolean {
  const last = sent.get(key);
  return last !== undefined && last >= through;
}

// Who wants to hear about explicit "Mark as read" (the open timeline, to drop its New line).
// Browser only: marks are sent from event handlers and effects.
const explicitChannelReadListeners = new Set<(board: string, channel: string) => void>();

/** Calls `listener(board, channel)` on every explicit Mark as read. Returns the unsubscribe. */
export function subscribeExplicitChannelRead(
  listener: (board: string, channel: string) => void,
): () => void {
  explicitChannelReadListeners.add(listener);
  return () => {
    explicitChannelReadListeners.delete(listener);
  };
}

function notifyExplicitChannelRead(board: string, channel: string): void {
  for (const listener of explicitChannelReadListeners) listener(board, channel);
}

/** Returns markChannelRead({ board, channel, through, unread? }). */
export function useMarkChannelRead(): (mark: ChannelMark) => void {
  const queryClient = useQueryClient();
  const { mutate } = useBoardMutation(
    api.board.markChannelRead,
    (store, args) => {
      const through = Number(args.through);
      for (const { args: key, value } of store.getAllQueries(api.board.sidebar)) {
        if (!value || key.board !== args.board) continue;
        const next = sidebarWithChannelMark(value, args.channel, through, args.unread === true);
        if (next !== value) store.setQuery(api.board.sidebar, key, next);
      }
    },
    {
      errorToast: false,
      // Reading is no change: Mod+Z still undoes the latest task change.
      boardChange: false,
      onError: (_error, args) => sentChannelMarks.delete(`${args.board}\u0000${args.channel}`),
    },
  );
  return (mark) => {
    const key = `${mark.board}\u0000${mark.channel}`;
    if (mark.explicit && !mark.unread) notifyExplicitChannelRead(mark.board, mark.channel);
    if (!mark.unread) {
      // The loaded sidebar knows the mark (and already shows any mark in flight); without it,
      // fall back to what this tab has sent.
      const sidebar = queryClient.getQueryData<SidebarData>(q.sidebar(mark.board).queryKey);
      const moves = sidebar
        ? channelMarkChanges(sidebar, mark.channel, mark.through)
        : !alreadySent(sentChannelMarks, key, mark.through);
      if (!moves) return;
      sentChannelMarks.set(key, Math.max(sentChannelMarks.get(key) ?? 0, mark.through));
    } else {
      sentChannelMarks.delete(key);
    }
    mutate({
      board: mark.board,
      channel: mark.channel,
      through: mark.through,
      ...(mark.unread ? { unread: true } : {}),
    });
  };
}

/** Returns markThreadRead({ board, root, through, unread? }). */
export function useMarkThreadRead(): (mark: ThreadMark) => void {
  const queryClient = useQueryClient();
  const { mutate } = useBoardMutation(
    api.board.markThreadRead,
    (store, args) => {
      const root = String(args.root);
      // The open thread shows the mark at once, so repeated calls see the mark in flight.
      const loaded: ThreadData[] = [];
      for (const { args: key, value } of store.getAllQueries(api.board.thread)) {
        if (!value || key.board !== args.board || value.root.id !== root) continue;
        loaded.push(value);
        const next = threadWithReadMark(value, Number(args.through), args.unread === true);
        if (next !== value) store.setQuery(api.board.thread, key, next);
      }
      // The thread's topic card says how many replies are new, as Slack's cards do.
      for (const { args: key, value } of store.getAllQueries(api.board.threads)) {
        if (!value || key.board !== args.board) continue;
        const next = timelineWithThreadMark(
          value,
          root,
          Number(args.through),
          args.unread === true,
          loaded,
        );
        if (next !== value) store.setQuery(api.board.threads, key, next);
      }
      if (args.unread) return;
      let cleared = 0;
      for (const { args: key, value } of store.getAllQueries(api.board.inbox)) {
        if (!value || key.board !== args.board) continue;
        const next = inboxWithRead(value, root);
        if (next.inbox === value) continue;
        cleared = Math.max(cleared, next.mentionsCleared);
        store.setQuery(api.board.inbox, key, next.inbox);
      }
      if (cleared === 0) return;
      for (const { args: key, value } of store.getAllQueries(api.board.sidebar)) {
        if (!value || key.board !== args.board) continue;
        store.setQuery(api.board.sidebar, key, sidebarWithMentionsRead(value, cleared));
      }
    },
    {
      errorToast: false,
      // Reading is no change: Mod+Z still undoes the latest task change.
      boardChange: false,
      onError: (_error, args) => sentThreadMarks.delete(`${args.board}\u0000${args.root}`),
    },
  );
  return (mark) => {
    const key = `${mark.board}\u0000${mark.root}`;
    if (!mark.unread) {
      // The loaded thread knows the mark (and shows any mark in flight), so a thread marked
      // unread on another device is marked read again here. Without it, fall back to what this
      // tab has sent.
      const thread = queryClient.getQueryData(q.thread(mark.board, String(mark.root)).queryKey);
      const moves =
        threadReadThrough(thread) !== undefined
          ? threadMarkChanges(thread, mark.through)
          : !alreadySent(sentThreadMarks, key, mark.through);
      if (!moves) return;
      sentThreadMarks.set(key, Math.max(sentThreadMarks.get(key) ?? 0, mark.through));
    } else {
      sentThreadMarks.delete(key);
    }
    mutate({
      board: mark.board,
      root: mark.root,
      through: mark.through,
      ...(mark.unread ? { unread: true } : {}),
    });
  };
}

/** Returns markInboxRead(board): every inbox thread read ("Mark all read"). */
export function useMarkInboxRead(): (board: string) => void {
  const { mutate } = useBoardMutation(
    api.board.markInboxRead,
    (store, args) => {
      for (const { args: key, value } of store.getAllQueries(api.board.inbox)) {
        if (!value || key.board !== args.board) continue;
        const next = inboxWithRead(value, null);
        if (next.inbox !== value) store.setQuery(api.board.inbox, key, next.inbox);
      }
      for (const { args: key, value } of store.getAllQueries(api.board.sidebar)) {
        if (!value || key.board !== args.board) continue;
        const next = sidebarWithMentionsRead(value, "all");
        if (next !== value) store.setQuery(api.board.sidebar, key, next);
      }
    },
    // Reading is no change: Mod+Z still undoes the latest task change.
    { boardChange: false },
  );
  return (board) => mutate({ board });
}
