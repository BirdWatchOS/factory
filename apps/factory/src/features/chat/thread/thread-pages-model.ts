// The thread panel's window of reply pages as pure data: where a thread opens, which pages it
// holds, how they merge, where gaps need filling and which pages stay live. No React here, so the
// rules are unit-tested (thread-pages-model.test.ts). use-thread-pages.ts runs them.
import { rowKey, type ThreadData } from "~/data/optimistic";
import type { MessageView } from "~/lib/board";

import { messageNumber, orderMessages } from "~/features/chat/timeline/timeline-model";

/** A page of a thread that is not the newest one (q.threadPage). */
export type ThreadCursor = { before: string } | { after: string } | { around: string };

/** Where the panel lands once a window's opening page is shown. */
export type ThreadFocus = "auto" | "latest" | "start";

/**
 * The pages the panel holds: the opening page (null: the newest page, q.thread), the pages
 * loaded above it (`before` cursors) and below it (`after` cursors). A jump replaces the window
 * and bumps `generation`, which gives the list a fresh scroller.
 */
export interface ThreadWindow {
  generation: number;
  opening: ThreadCursor | null;
  older: string[];
  newer: string[];
  focus: ThreadFocus;
}

/** A fresh window at `opening`, after `previous` when it replaces one. */
export function openWindow(
  opening: ThreadCursor | null,
  focus: ThreadFocus = "auto",
  previous?: ThreadWindow,
): ThreadWindow {
  return {
    generation: previous ? previous.generation + 1 : 0,
    opening,
    older: [],
    newer: [],
    focus,
  };
}

/**
 * Where a thread opens, from its newest page. A link to the root opens at the first page; a
 * linked reply on the newest page opens there, any other around it. Otherwise the first unread
 * reply, when it is older than the newest page; else the newest page.
 */
export function openingFor(head: ThreadData, highlight: string | undefined): ThreadCursor | null {
  const whole = head.older === null;
  if (highlight !== undefined) {
    if (whole || head.replies.some((reply) => reply.id === highlight)) return null;
    return highlight === head.root.id ? { after: head.root.id } : { around: highlight };
  }
  const first = head.replies[0];
  const unread = head.firstUnread === null ? null : Number(head.firstUnread);
  if (!whole && unread !== null && first && unread < Number(first.id)) {
    return { around: head.firstUnread! };
  }
  return null;
}

/** One page in the window, in thread order, and the query that reads it. */
export interface PageSlot {
  /** "head", or the cursor ("before:42"), unique in the window. */
  key: string;
  cursor: ThreadCursor | null;
}

const byNumber = (a: string, b: string) => Number(a) - Number(b);

/** The window's pages oldest first: before pages, the opening page, after pages. */
export function windowSlots(window: ThreadWindow): PageSlot[] {
  const slot = (cursor: ThreadCursor | null): PageSlot => ({
    key: cursor === null ? "head" : Object.entries(cursor)[0]!.join(":"),
    cursor,
  });
  return [
    ...window.older.toSorted(byNumber).map((before) => slot({ before })),
    slot(window.opening),
    ...window.newer.toSorted(byNumber).map((after) => slot({ after })),
  ];
}

/** What the panel shows from the pages it has loaded. */
export interface MergedThread {
  /** Every loaded reply once, oldest first. */
  replies: MessageView[];
  /** Pass as before to load the page above; null once the first reply is loaded. */
  older: string | null;
  /** Pass as after to load the page below; null once the newest reply is loaded. */
  next: string | null;
  /** Your unread replies above the window, and below it. */
  unreadOlder: number;
  unreadNewer: number;
}

/**
 * Merges the window's pages (in windowSlots order; undefined while loading). Rows are
 * deduplicated by row key, so a pending reply and the stored one never both show. The edges come
 * from the end pages that have loaded.
 */
export function mergeThreadPages(pages: ReadonlyArray<ThreadData | undefined>): MergedThread {
  const loaded = pages.filter((page): page is ThreadData => page !== undefined);
  const first = loaded[0];
  const last = loaded.at(-1);
  const seen = new Map<string, MessageView>();
  for (const page of loaded) for (const reply of page.replies) seen.set(rowKey(reply), reply);
  return {
    replies: orderMessages([...seen.values()]),
    older: first?.older ?? null,
    next: last?.next ?? null,
    unreadOlder: first?.unreadOlder ?? 0,
    unreadNewer: last?.unreadNewer ?? 0,
  };
}

/**
 * A before cursor that closes a gap, or null. Only the newest page moves: as replies arrive its
 * first reply moves on, leaving a gap above the page that was loaded before it. Each page's
 * `older` must meet the page below it; where it does not, a page before that `older` fills in.
 * `opening` is the opening page and `pages` the before pages by cursor.
 */
export function gapCursor(
  window: ThreadWindow,
  opening: ThreadData | undefined,
  pages: ReadonlyMap<string, ThreadData | undefined>,
): string | null {
  let above = opening;
  for (const cursor of window.older.toSorted(byNumber).toReversed()) {
    if (!above) return null;
    if (above.older !== null && Number(above.older) > Number(cursor)) return above.older;
    above = pages.get(cursor);
  }
  return null;
}

/** The numbers of a page's first and last stored reply, or null for an empty page. */
function pageRange(page: ThreadData): [number, number] | null {
  let lo: number | null = null;
  let hi: number | null = null;
  for (const reply of page.replies) {
    const n = messageNumber(reply);
    if (n === null) continue;
    lo = lo === null ? n : Math.min(lo, n);
    hi = hi === null ? n : Math.max(hi, n);
  }
  return lo === null || hi === null ? null : [lo, hi];
}

/**
 * Which pages stay live (their queries enabled, so live updates refetch them): pages not loaded
 * yet, the page at the newest reply, and the pages within one of those holding the replies on
 * screen. `visible` is the lowest and highest reply number on screen; null keeps every page live.
 */
export function livePages(
  pages: ReadonlyArray<ThreadData | undefined>,
  visible: readonly [number, number] | null,
): boolean[] {
  if (visible === null) return pages.map(() => true);
  const [low, high] = visible;
  const shown = pages.flatMap((page, index) => {
    const range = page ? pageRange(page) : null;
    return range && range[0] <= high && range[1] >= low ? [index] : [];
  });
  if (shown.length === 0) return pages.map(() => true);
  const from = Math.min(...shown) - 1;
  const to = Math.max(...shown) + 1;
  return pages.map(
    (page, index) => page === undefined || page.next === null || (index >= from && index <= to),
  );
}
