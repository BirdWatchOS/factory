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
 * loaded above it (`before` cursors) and below it (`after` cursors). The newest page moves as
 * replies arrive; `fill` holds the `after` cursors of the pages that close the gap it leaves above
 * itself, and `pinned` the first reply it held when the window opened, which stays in the list.
 * A jump replaces the window and bumps `generation`, which gives the list a fresh scroller.
 */
export interface ThreadWindow {
  generation: number;
  opening: ThreadCursor | null;
  older: string[];
  newer: string[];
  fill: string[];
  /** The newest page's first reply when the window opened; null until that page loads. */
  pinned: number | null;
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
    fill: [],
    pinned: null,
    focus,
  };
}

/**
 * The reply a window at the newest page keeps from its first load: the page's first stored
 * reply, or the first reply to come when the page has none.
 */
export function pinOf(head: ThreadData): number {
  return pageRange(head)?.[0] ?? (messageNumber(head.root) ?? 0) + 1;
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

/** The window's pages oldest first: before pages, fill pages, the opening page, after pages. */
export function windowSlots(window: ThreadWindow): PageSlot[] {
  const slot = (cursor: ThreadCursor | null): PageSlot => ({
    key: cursor === null ? "head" : Object.entries(cursor)[0]!.join(":"),
    cursor,
  });
  return [
    ...window.older.toSorted(byNumber).map((before) => slot({ before })),
    ...window.fill.toSorted(byNumber).map((after) => ({ key: `fill:${after}`, cursor: { after } })),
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
 * An `after` cursor for a page that closes a gap, or null. Only the newest page moves: as replies
 * arrive its first reply moves on, past the replies the window must keep showing. Those run up
 * to the highest of the pinned reply and the before cursors (each before page ends right under
 * its cursor, a reply). Fill pages cover them from there, each one starting after the last reply
 * of the one before it, so the window gains about one page per 200 new replies and never two
 * pages over the same replies. `fills` are the fill pages by cursor.
 */
export function gapCursor(
  window: ThreadWindow,
  opening: ThreadData | undefined,
  fills: ReadonlyMap<string, ThreadData | undefined>,
): string | null {
  if (window.opening !== null || !opening || opening.older === null) return null;
  const keep = Math.max(window.pinned ?? 0, ...window.older.map(Number));
  if (keep <= 0) return null;
  // Every reply up to `reach` is in the window.
  let reach = keep - 1;
  for (const cursor of window.fill.toSorted(byNumber)) {
    if (Number(cursor) > reach) break;
    const fill = fills.get(cursor);
    if (!fill) return null;
    const range = pageRange(fill);
    if (range === null) return null;
    reach = Math.max(reach, range[1]);
  }
  return Number(opening.older) > reach + 1 ? String(reach) : null;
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
 * screen. `visible` is the lowest and highest message number on screen (the root's number when
 * only the opening post shows); null, before the screen is known, keeps every page live. When no
 * loaded page holds those numbers, the nearest one counts as shown.
 */
export function livePages(
  pages: ReadonlyArray<ThreadData | undefined>,
  visible: readonly [number, number] | null,
): boolean[] {
  if (visible === null) return pages.map(() => true);
  const [low, high] = visible;
  const ranges = pages.map((page) => (page ? pageRange(page) : null));
  const distance = (range: [number, number] | null) =>
    range === null ? Infinity : Math.max(0, range[0] - high, low - range[1]);
  const nearest = Math.min(...ranges.map(distance));
  if (nearest === Infinity) return pages.map(() => true);
  const shown = ranges.flatMap((range, index) => (distance(range) === nearest ? [index] : []));
  const from = Math.min(...shown) - 1;
  const to = Math.max(...shown) + 1;
  return pages.map(
    (page, index) => page === undefined || page.next === null || (index >= from && index <= to),
  );
}
