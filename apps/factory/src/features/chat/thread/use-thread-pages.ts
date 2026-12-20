// The thread panel's replies, 200 at a time. One window of contiguous pages opens at the newest
// reply, the first unread reply or a linked message, and grows both ways as you scroll; a jump
// replaces it. At the newest reply, no reply leaves the list as new ones arrive. The rules are pure in thread-pages-model.ts.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { isPendingId, rowKey, type ThreadData } from "~/data/optimistic";
import { q } from "~/data/queries";
import { useMarkThreadRead } from "~/data/read-state";
import { messageNumber, newAfterMark, newestNumber } from "~/features/chat/timeline/timeline-model";

import {
  gapCursor,
  livePages,
  mergeThreadPages,
  openingFor,
  openWindow,
  pinOf,
  type ThreadCursor,
  type ThreadWindow,
  windowSlots,
} from "./thread-pages-model";

const NONE: ReadonlySet<string> = new Set();

/** The pages' data and states, for useQueries' combine: kept while nothing in them changes. */
function pageStates(
  results: ReadonlyArray<{
    data: ThreadData | null | undefined;
    isPending: boolean;
    isError: boolean;
    refetch: () => unknown;
  }>,
) {
  return {
    pages: results.map((result) => result.data ?? undefined),
    /** null: the server found no such thread or message. */
    missing: results.map((result) => result.data === null),
    failed: results.map((result) => result.isError && result.data === undefined),
    loading: results.some((result) => result.isPending),
    refetch: results.map((result) => result.refetch),
  };
}

/** The newest message number in a page: its root or its last stored reply. */
function newestIn(page: ThreadData): number | null {
  return Math.max(messageNumber(page.root) ?? 0, newestNumber(page.replies) ?? 0) || null;
}

export function useThreadPages({
  board,
  id,
  highlight,
  me,
}: {
  board: string;
  /** The root message number, as the panel was opened. */
  id: string;
  /** A message to open at (?message=). */
  highlight: string | undefined;
  /** The reader's actor. */
  me: string;
}) {
  const markThreadRead = useMarkThreadRead();
  // The newest page: the header, rights and links come from it, and it opens the window.
  const head = useQuery(q.thread(board, id));
  const headData = head.data ?? undefined;
  const ready = headData !== undefined && headData.root.id === id;

  const [stored, setWindow] = useState<ThreadWindow | null>(null);
  // The "New" line: your mark when the panel opened. It stays put while you read and across
  // jumps; "Mark unread from here" moves it.
  const [newAfter, setNewAfter] = useState<number | null>(null);
  // The last message the window was opened around, so a message that is not in the thread is
  // asked for only once.
  const [openedAt, setOpenedAt] = useState<string | undefined>(highlight);
  if (highlight === undefined && openedAt !== undefined) setOpenedAt(undefined);
  let current = stored;
  if (current === null && ready) {
    current = openWindow(openingFor(headData, highlight));
    setWindow(current);
    setNewAfter(newAfterMark(headData.readThrough, newestIn(headData)));
  }

  const slots = current ? windowSlots(current) : [];
  // Pages far from the screen, by slot key: live updates do not refetch them until they come
  // near again. A new page is always fetched.
  const [idle, setIdle] = useState<ReadonlySet<string>>(NONE);
  const { pages, missing, failed, loading, refetch } = useQueries({
    queries: slots.map((slot) => ({
      ...(slot.cursor === null ? q.thread(board, id) : q.threadPage(board, id, slot.cursor)),
      enabled: !idle.has(slot.key),
    })),
    combine: pageStates,
  });
  const opening =
    current === null ? -1 : slots.findIndex((slot) => slot.cursor === current.opening);
  const openingPage = opening === -1 ? undefined : pages[opening];
  const merged = useMemo(() => mergeThreadPages(pages), [pages]);

  // A page that could not open (a linked message that is not in this thread) opens the newest.
  if (
    current !== null &&
    current.opening !== null &&
    opening !== -1 &&
    (failed[opening] === true || missing[opening] === true)
  ) {
    setWindow(openWindow(null, current.focus, current));
  }

  // At the newest page, keep its first reply in the list, and fill the gap the page leaves above
  // itself as replies arrive.
  if (current !== null && current.opening === null && openingPage !== undefined) {
    if (current.pinned === null) {
      setWindow({ ...current, pinned: pinOf(openingPage) });
    } else {
      const fills = new Map<string, ThreadData | undefined>();
      slots.forEach((slot, index) => {
        if (slot.key.startsWith("fill:") && slot.cursor && "after" in slot.cursor) {
          fills.set(slot.cursor.after, pages[index]);
        }
      });
      const gap = gapCursor(current, openingPage, fills);
      if (gap !== null && !current.fill.includes(gap)) {
        setWindow({ ...current, fill: [...current.fill, gap] });
      }
    }
  }

  // Keep only the pages near the screen live.
  const [visible, setVisible] = useState<readonly [number, number] | null>(null);
  const liveNow = livePages(pages, visible);
  const idleNow = slots.filter((_, index) => !liveNow[index]).map((slot) => slot.key);
  if (idleNow.join() !== [...idle].join()) setIdle(idleNow.length === 0 ? NONE : new Set(idleNow));
  const showRange = useStableCallback((range: readonly [number, number] | null) => {
    if (range?.[0] !== visible?.[0] || range?.[1] !== visible?.[1]) setVisible(range);
  });

  const replace = (cursor: ThreadCursor | null, focus: ThreadWindow["focus"] = "auto") => {
    if (current === null) return;
    setIdle(NONE);
    setVisible(null);
    setWindow(openWindow(cursor, focus, current));
  };
  // A page that failed to load is asked for again when its edge comes near.
  const retry = (key: string) => {
    const index = slots.findIndex((slot) => slot.key === key);
    if (index !== -1 && failed[index] === true) void refetch[index]?.();
  };
  const loadOlder = useStableCallback(() => {
    const cursor = merged.older;
    if (current === null || cursor === null || loading) return;
    if (current.older.includes(cursor)) retry(`before:${cursor}`);
    else setWindow({ ...current, older: [...current.older, cursor] });
  });
  const loadNewer = useStableCallback(() => {
    const cursor = merged.next;
    if (current === null || cursor === null || loading) return;
    if (current.newer.includes(cursor)) retry(`after:${cursor}`);
    else setWindow({ ...current, newer: [...current.newer, cursor] });
  });
  /** The newest replies, marked read through the newest one (skipped replies too, as in Slack). */
  const jumpToLatest = useStableCallback(() => {
    replace(null, "latest");
    const through = headData ? newestIn(headData) : null;
    const root = headData ? messageNumber(headData.root) : null;
    if (through !== null && root !== null) markThreadRead({ board, root, through });
  });
  /** The first unread reply, with the "New" line above it. */
  const jumpToUnread = useStableCallback(() => {
    const unread = headData?.firstUnread ?? null;
    if (unread === null) return;
    const inHead = headData?.replies.some((reply) => reply.id === unread) ?? false;
    replace(inHead ? null : { around: unread });
  });
  /** The opening post: the first page, scrolled to the top. */
  const jumpToStart = useStableCallback(() => {
    if (headData) replace({ after: headData.root.id }, "start");
  });
  /** Opens the window at a message that is not loaded (a new ?message=). */
  const openAt = useStableCallback((message: string) => {
    if (!headData || message === openedAt) return;
    setOpenedAt(message);
    const inHead = headData.replies.some((reply) => reply.id === message);
    replace(
      inHead && (message !== headData.root.id || headData.older === null)
        ? null
        : message === headData.root.id
          ? { after: message }
          : { around: message },
    );
  });

  // Your own reply goes to the newest page: when the window is elsewhere, it jumps there.
  const headLast = headData?.replies.at(-1);
  const ownPending =
    headLast && isPendingId(headLast.id) && headLast.author.actor === me ? rowKey(headLast) : null;
  const awayFromLatest = merged.next !== null;
  useEffect(() => {
    if (ownPending !== null && awayFromLatest) jumpToLatest();
  }, [ownPending, awayFromLatest, jumpToLatest]);

  return {
    head,
    /** The window, once the newest page has loaded; null before. */
    window: current,
    /** True once the window's opening page has loaded. */
    ready: current !== null && openingPage !== undefined,
    replies: merged.replies,
    older: merged.older,
    next: merged.next,
    unreadOlder: merged.unreadOlder,
    unreadNewer: merged.unreadNewer,
    loading,
    newAfter,
    setNewAfter,
    showRange,
    loadOlder,
    loadNewer,
    jumpToLatest,
    jumpToUnread,
    jumpToStart,
    openAt,
  };
}

export type ThreadPages = ReturnType<typeof useThreadPages>;
