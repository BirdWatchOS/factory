// The thread panel's replies, 200 at a time. One window of contiguous pages opens at the newest
// reply, the first unread reply or a linked message, and grows both ways as you scroll; a jump
// replaces it. Once you settle, the list shows at most three of its pages while the screen sits
// inside one page, and four while it sits across two: a page far off the other side stops
// showing, keeps its cursor and data, and shows again when you scroll back. At the newest reply,
// no reply leaves the window as new ones arrive. A page that joins the shown ones at an edge
// shows its replies a few at a time, one step a frame, so scrolling on stays smooth while its 200
// rows mount. The rules are pure in thread-pages-model.ts.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useQueries, useQuery } from "@tanstack/react-query";
import { startTransition, useEffect, useMemo, useState } from "react";

import { isPendingId, rowKey, type ThreadData } from "~/data/optimistic";
import { q } from "~/data/queries";
import { useMarkThreadRead } from "~/data/read-state";
import { messageNumber, newAfterMark, newestNumber } from "~/features/chat/timeline/timeline-model";

import {
  gapCursor,
  grewAtEdge,
  growWindow,
  livePages,
  mergeThreadPages,
  openingFor,
  openWindow,
  pinOf,
  REVEAL_STEP,
  REVEAL_WAIT_MS,
  revealGrowth,
  sameScreenEffect,
  shownSpan,
  type ThreadCursor,
  type ThreadWindow,
  trimWindow,
  windowSlots,
} from "./thread-pages-model";

const NONE: ReadonlySet<string> = new Set();
const NO_PAGES: ReadonlyArray<ThreadData | undefined> = [];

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
    pending: results.map((result) => result.isPending),
    refetch: results.map((result) => result.refetch),
  };
}

/** Two shown ranges of message numbers are the same. */
function sameRange(
  a: readonly [number, number] | null,
  b: readonly [number, number] | null,
): boolean {
  // Kept out of the hook: React Compiler 1.0 cannot compile optional chaining in an `||` test, and
  // skipping the hook rebuilt its values on every scroll step.
  if (a === null || b === null) return a === b;
  return a[0] === b[0] && a[1] === b[1];
}

/** Two lists hold the same items in the same order. */
function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/**
 * `list`, or the list kept before while it holds the same items. A page whose read mark moves is
 * a new object with the same replies, so the merge runs again; this keeps its replies list, and
 * the rows built from it, as they were.
 */
function useSameItems<T>(list: readonly T[]): readonly T[] {
  const [kept, setKept] = useState(list);
  const same = kept === list || sameItems(kept, list);
  if (!same) setKept(list);
  return same ? kept : list;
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
  // Your own replies count under the line up to this number: posting moves your mark past your
  // own reply, so one after the mark when the panel opens is there only because you marked
  // unread from it (timeline-model.ts TimelineOptions.ownNewThrough).
  const [ownNewThrough, setOwnNewThrough] = useState<number | null>(null);
  // The last message the window was opened around, so a message that is not in the thread is
  // asked for only once.
  const [openedAt, setOpenedAt] = useState<string | undefined>(highlight);
  if (highlight === undefined && openedAt !== undefined) setOpenedAt(undefined);
  let current = stored;
  if (current === null && ready) {
    current = openWindow(openingFor(headData, highlight));
    setWindow(current);
    setNewAfter(newAfterMark(headData.readThrough, newestIn(headData)));
    setOwnNewThrough(newestIn(headData));
  }

  const slots = current ? windowSlots(current) : [];
  // Pages far from the screen, by slot key: live updates do not refetch them until they come
  // near again. A new page is always fetched.
  const [idle, setIdle] = useState<ReadonlySet<string>>(NONE);
  const { pages, missing, failed, pending, refetch } = useQueries({
    queries: slots.map((slot) => ({
      ...(slot.cursor === null ? q.thread(board, id) : q.threadPage(board, id, slot.cursor)),
      enabled: !idle.has(slot.key),
    })),
    combine: pageStates,
  });
  const opening =
    current === null ? -1 : slots.findIndex((slot) => slot.cursor === current.opening);
  const openingPage = opening === -1 ? undefined : pages[opening];
  // The list renders only the shown pages; the rest of the window waits off screen. The shown
  // pages are kept while they hold the same pages, so the merge is kept and scrolling does not
  // rebuild the rows. `stored` is the window: a window made in this render re-renders at once
  // with it stored.
  const storedSpan = stored === null ? null : shownSpan(stored, windowSlots(stored));
  const shownPages = useSameItems(
    storedSpan === null ? NO_PAGES : pages.slice(storedSpan[0], storedSpan[1] + 1),
  );
  // A page joining the shown ones at an edge (scrolling toward it) mounts 200 rows: all at once,
  // that took one 150ms frame on a long thread. The list shows its replies REVEAL_STEP at a time
  // instead, nearest the replies already shown first, one step a frame, each rendered as a
  // transition that React splits to leave each frame room. `base` is what the list showed before
  // the page joined. Anything else (a reply arriving, a jump, a trim) shows at once.
  const [base, setBase] = useState(shownPages);
  const [revealed, setRevealed] = useState(0);
  const joining = base !== shownPages && grewAtEdge(base, shownPages);
  const full = useMemo(() => mergeThreadPages(shownPages), [shownPages]);
  const before = useMemo(() => mergeThreadPages(base), [base]);
  const partial = joining ? revealGrowth(before, full, revealed) : null;
  const growing = partial !== null;
  if (base !== shownPages && !growing) {
    setBase(shownPages);
    setRevealed(0);
  }
  const merged = partial ?? full;
  useEffect(() => {
    if (!growing) return;
    // The next step, a frame after this one showed. While the reader scrolls, each frame's update
    // restarts the transition, so a step still waiting after REVEAL_WAIT_MS renders at once.
    const next = revealed + REVEAL_STEP;
    const frame = requestAnimationFrame(() => startTransition(() => setRevealed(next)));
    const wait = setTimeout(() => setRevealed(next), REVEAL_WAIT_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(wait);
    };
  }, [growing, revealed]);
  // Moving the read mark makes new page objects with the same replies (useMarkThreadRead).
  const replies = useSameItems(merged.replies);
  const [from, to] = current === null ? [0, -1] : shownSpan(current, slots);
  // A page still showing its replies counts as loading: no other page loads or goes until they
  // all show.
  const loading = pending.slice(from, to + 1).some(Boolean) || growing;
  // A shown page at an edge that failed to load: the panel offers to ask for it again.
  const failedOlder = current !== null && failed[from] === true;
  const failedNewer = current !== null && failed[to] === true;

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
  // Pages far off screen stop showing once the reader settles (thread-view.tsx keeps the screen
  // still while they go).
  const trimmed = current === null || growing ? null : trimWindow(current, pages, visible);
  // The screen's range matters only through the pages it keeps live and the pages it trims, so a
  // scroll step inside the same pages re-renders nothing.
  const showRange = useStableCallback((range: readonly [number, number] | null) => {
    if (sameRange(range, visible)) return;
    if (current !== null && sameScreenEffect(current, pages, visible, range)) return;
    setVisible(range);
  });
  const trim = useStableCallback(() => {
    if (trimmed !== null) setWindow(trimmed);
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
  // One more page at an edge: shown again from the window, or loaded.
  const grow = (side: "older" | "newer") => {
    if (current === null || loading) return;
    const action = growWindow(current, pages, failed, side);
    if (action === null) return;
    if ("retry" in action) retry(action.retry);
    else setWindow(action.window);
  };
  const loadOlder = useStableCallback(() => grow("older"));
  const loadNewer = useStableCallback(() => grow("newer"));
  /** Asks again for the failed page at an edge (the panel's Retry row). */
  const retryEdge = useStableCallback((side: "older" | "newer") => {
    if (current === null) return;
    const [first, last] = shownSpan(current, slots);
    const slot = slots[side === "older" ? first : last];
    if (slot) retry(slot.key);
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
    replies,
    older: merged.older,
    next: merged.next,
    unreadOlder: merged.unreadOlder,
    unreadNewer: merged.unreadNewer,
    loading,
    /** True while the shown page at that edge failed to load; retryEdge asks for it again. */
    failedOlder,
    failedNewer,
    retryEdge,
    /** True while pages far off screen can stop showing; trim() lets them go. */
    canTrim: trimmed !== null,
    trim,
    newAfter,
    ownNewThrough,
    /** "Mark unread from here": the line moves above reply `n`, yours or not, as in Slack. */
    markNewFrom: (n: number) => {
      setNewAfter(n - 1);
      setOwnNewThrough(Math.max(n, newestNumber(replies) ?? 0));
    },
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
