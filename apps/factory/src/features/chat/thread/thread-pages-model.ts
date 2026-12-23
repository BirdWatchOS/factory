// The thread panel's window of reply pages as pure data: where a thread opens, which pages it
// holds and which of them it shows, how they merge, where gaps need filling, which pages stay
// live, and when scrolling loads the next page. No React here, so the rules are unit-tested
// (thread-pages-model.test.ts). use-thread-pages.ts and thread-view.tsx run them.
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
 * `shown` is the run of pages the list renders, by slot key: once settled, at most SHOWN_PAGES
 * while the screen sits inside one page, and one more while it sits across two (trimWindow).
 * The other pages stay in the window with their cursors and data, and show again when the reader
 * scrolls back to them.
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
  /** The first and last shown page's slot keys; null shows every page. */
  shown: { first: string; last: string } | null;
}

/**
 * How many pages (200 replies each) the list keeps rendered once the reader settles inside one
 * page. A screen across two pages keeps one more, so at most four pages stay rendered.
 */
export const SHOWN_PAGES = 3;

/** How close (px) an edge of the shown replies must come before the next page loads. */
export const LOAD_MARGIN_PX = 800;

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
    shown: null,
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
 * Whether the shown pages went from `before` to `after` only by gaining loaded pages at an edge:
 * a page shown again from the window, or a page landing in the slot that waited for it, with
 * every page that showed before still there, unchanged and in order. Not a window's first page, a
 * jump, a trim, or a page whose replies changed (a reply arriving, a read mark moving).
 * useThreadPages shows such a page's replies a few at a time (revealGrowth), rather than all of
 * them in one long frame.
 */
export function grewAtEdge(
  before: ReadonlyArray<ThreadData | undefined>,
  after: ReadonlyArray<ThreadData | undefined>,
): boolean {
  const loaded = (pages: ReadonlyArray<ThreadData | undefined>) =>
    pages.filter((page) => page !== undefined).length;
  const extra = after.length - before.length;
  if (loaded(before) === 0 || extra < 0 || loaded(after) <= loaded(before)) return false;
  return [0, extra].some((offset) =>
    before.every((page, index) => page === undefined || page === after[index + offset]),
  );
}

/** How many of a joining page's replies each step shows: 200 at once took a 150ms frame. */
export const REVEAL_STEP = 50;

/**
 * How long a step may wait to render on its own, in milliseconds, before it renders at once.
 * While the reader scrolls, the list re-renders every frame and a step rendering in the
 * background starts over each time, so without this a step waited about 5 seconds.
 */
export const REVEAL_WAIT_MS = 150;

/**
 * What the list shows while pages join at an edge (grewAtEdge), from what it showed `before` to
 * all of `after`: the replies it showed, and the `revealed` new ones nearest them on each side.
 * New replies between replies it showed (a page filling a gap) show at once. The edges and the
 * unread counts stay those of `before` until the last new reply shows, so no page loads past
 * replies that are not drawn yet. Null once every new reply shows, or when `after` keeps none of
 * the replies shown before.
 */
export function revealGrowth(
  before: MergedThread,
  after: MergedThread,
  revealed: number,
): MergedThread | null {
  const had = new Set(before.replies.map(rowKey));
  const first = after.replies.findIndex((reply) => had.has(rowKey(reply)));
  const last = after.replies.findLastIndex((reply) => had.has(rowKey(reply)));
  if (first === -1) return null;
  const above = first;
  const below = after.replies.length - 1 - last;
  if (revealed >= Math.max(above, below)) return null;
  return {
    ...before,
    replies: after.replies.slice(Math.max(0, first - revealed), last + 1 + revealed),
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

/** The first and last shown slot's index in windowSlots order. */
export function shownSpan(window: ThreadWindow, slots: readonly PageSlot[]): [number, number] {
  const last = slots.length - 1;
  if (window.shown === null) return [0, last];
  const { first, last: end } = window.shown;
  const from = slots.findIndex((slot) => slot.key === first);
  const to = slots.findIndex((slot) => slot.key === end);
  return [from === -1 ? 0 : from, to === -1 ? last : to];
}

/** The window with `from`..`to` (slot indices) shown. */
function showSpan(
  window: ThreadWindow,
  slots: readonly PageSlot[],
  from: number,
  to: number,
): ThreadWindow {
  return { ...window, shown: { first: slots[from]!.key, last: slots[to]!.key } };
}

/** What reaching an edge of the shown pages does. */
export type GrowAction = { window: ThreadWindow } | { retry: string } | null;

/**
 * One more page on `side` of the shown pages: the next page the window already holds (shown again
 * from its cached data), else a new page from the edge page's cursor. A failed edge page is asked
 * for again instead; one still loading, or an edge at the thread's end, does nothing.
 * `pages` and `failed` follow windowSlots order.
 */
export function growWindow(
  window: ThreadWindow,
  pages: ReadonlyArray<ThreadData | undefined>,
  failed: readonly boolean[],
  side: "older" | "newer",
): GrowAction {
  const slots = windowSlots(window);
  const [from, to] = shownSpan(window, slots);
  const edge = side === "older" ? from : to;
  const page = pages[edge];
  if (page === undefined) return failed[edge] === true ? { retry: slots[edge]!.key } : null;
  const cursor = side === "older" ? page.older : page.next;
  if (cursor === null) return null;
  const neighbour = side === "older" ? from - 1 : to + 1;
  if (neighbour >= 0 && neighbour < slots.length) {
    return {
      window:
        side === "older"
          ? showSpan(window, slots, neighbour, to)
          : showSpan(window, slots, from, neighbour),
    };
  }
  const grown: ThreadWindow =
    side === "older"
      ? { ...window, older: [...window.older, cursor] }
      : { ...window, newer: [...window.newer, cursor] };
  if (window.shown === null) return { window: grown };
  const key = `${side === "older" ? "before" : "after"}:${cursor}`;
  return {
    window: {
      ...grown,
      shown: side === "older" ? { ...window.shown, first: key } : { ...window.shown, last: key },
    },
  };
}

/**
 * The window with far pages no longer shown, or null when nothing should go. Once every shown page
 * has loaded and the screen is known, while more than `max` pages show, the page farthest from
 * the screen goes, from the side with more pages beyond the screen. A side keeps at least one page
 * between the screen and its edge, so letting a page go never brings an edge near. So a screen
 * inside one page keeps `max` pages, and a screen across two pages keeps `max + 1`: the two it
 * sits on and one beyond each.
 */
export function trimWindow(
  window: ThreadWindow,
  pages: ReadonlyArray<ThreadData | undefined>,
  visible: readonly [number, number] | null,
  max: number = SHOWN_PAGES,
): ThreadWindow | null {
  if (visible === null) return null;
  const slots = windowSlots(window);
  const [from, to] = shownSpan(window, slots);
  if (to - from + 1 <= max) return null;
  const shown = pages.slice(from, to + 1);
  if (shown.some((page) => page === undefined)) return null;
  const onScreen = screenPages(shown as ThreadData[], visible);
  if (onScreen === null) return null;
  let above = onScreen[0];
  let below = shown.length - 1 - onScreen[1];
  let top = 0;
  let bottom = 0;
  while (shown.length - top - bottom > max) {
    if (above >= 2 && above >= below) {
      top++;
      above--;
    } else if (below >= 2) {
      bottom++;
      below--;
    } else break;
  }
  return top === 0 && bottom === 0 ? null : showSpan(window, slots, from + top, to - bottom);
}

/** Two trims show the same pages, or neither trims. */
function sameTrim(a: ThreadWindow | null, b: ThreadWindow | null): boolean {
  if (a === null || b === null) return a === b;
  return a.shown?.first === b.shown?.first && a.shown?.last === b.shown?.last;
}

/**
 * Whether the screen's range moving from `previous` to `next` changes nothing the window does
 * with it: the same pages stay live, and the same pages would stop showing. A scroll step inside
 * the same pages then sets no state, so the panel does not render again for it.
 */
export function sameScreenEffect(
  window: ThreadWindow,
  pages: ReadonlyArray<ThreadData | undefined>,
  previous: readonly [number, number] | null,
  next: readonly [number, number] | null,
): boolean {
  if (previous === null || next === null) return previous === next;
  const before = livePages(pages, previous);
  const after = livePages(pages, next);
  return (
    before.every((live, index) => live === after[index]) &&
    sameTrim(trimWindow(window, pages, previous), trimWindow(window, pages, next))
  );
}

/** The first and last of `pages` holding the screen's replies (the nearest when none does). */
function screenPages(
  pages: readonly ThreadData[],
  visible: readonly [number, number],
): [number, number] | null {
  const [low, high] = visible;
  const distance = (range: [number, number] | null) =>
    range === null ? Infinity : Math.max(0, range[0] - high, low - range[1]);
  const distances = pages.map((page) => distance(pageRange(page)));
  const nearest = Math.min(...distances);
  if (nearest === Infinity) return null;
  return [distances.indexOf(nearest), distances.lastIndexOf(nearest)];
}

/**
 * The scroll position the edge rule last saw: how far (px) the shown replies run above and below
 * the screen, whether each edge already loaded a page on this approach (spent), and whether an
 * approach to it is still waiting for its page (armed: the screen came near while a shown page was
 * loading, or before the page there could be asked for).
 */
export interface EdgeWatch {
  top: number;
  bottom: number;
  topSpent: boolean;
  bottomSpent: boolean;
  topArmed: boolean;
  bottomArmed: boolean;
}

/** Where the screen is: px of content above it and below it. */
export interface ScrollSample {
  top: number;
  bottom: number;
}

/** Which edges have more replies to show, with no shown page still loading. */
export interface EdgeRoom {
  older: boolean;
  newer: boolean;
}

/**
 * The edge rule, run on each scroll: a page loads only when the screen moves toward an edge and
 * is within `margin` of it, at most once per approach. An edge that loaded stays spent until the
 * screen is farther than `margin` from it again, which a landed page does by pushing the edge away.
 * An approach that finds no room (a shown page still loading) stays armed while the screen stays
 * within `margin`, and loads its page as soon as there is room: on a later scroll, or when the
 * panel settles (`settled`, run when the loading page lands). Settling never arms an edge, so a page
 * landing never loads one on its own, and an open panel left alone never loads a page.
 * `prev` null starts watching from `sample`.
 */
export function watchEdges(
  prev: EdgeWatch | null,
  sample: ScrollSample,
  room: EdgeRoom,
  { margin = LOAD_MARGIN_PX, settled = false }: { margin?: number; settled?: boolean } = {},
): { watch: EdgeWatch; load: "older" | "newer" | null } {
  if (prev === null) {
    return {
      watch: {
        ...sample,
        topSpent: false,
        bottomSpent: false,
        topArmed: false,
        bottomArmed: false,
      },
      load: null,
    };
  }
  const nearTop = sample.top <= margin;
  const nearBottom = sample.bottom <= margin;
  let topSpent = prev.topSpent && nearTop;
  let bottomSpent = prev.bottomSpent && nearBottom;
  let topArmed = prev.topArmed && nearTop && !topSpent;
  let bottomArmed = prev.bottomArmed && nearBottom && !bottomSpent;
  if (!settled && !topSpent && nearTop && sample.top < prev.top) topArmed = true;
  if (!settled && !bottomSpent && nearBottom && sample.bottom < prev.bottom) bottomArmed = true;
  let load: "older" | "newer" | null = null;
  if (topArmed && room.older) {
    load = "older";
    topSpent = true;
    topArmed = false;
  } else if (bottomArmed && room.newer) {
    load = "newer";
    bottomSpent = true;
    bottomArmed = false;
  }
  return { watch: { ...sample, topSpent, bottomSpent, topArmed, bottomArmed }, load };
}

/**
 * The watch after the edge page on `side` failed to load: that approach is no longer spent, so the
 * next scroll toward the edge asks for the page again. The failure itself never asks again, so a
 * page that keeps failing never loops.
 */
export function reopenEdge(prev: EdgeWatch | null, side: "older" | "newer"): EdgeWatch | null {
  if (prev === null) return null;
  return side === "older" ? { ...prev, topSpent: false } : { ...prev, bottomSpent: false };
}

/**
 * The watch after the panel moved the list itself (letting a page go and keeping the screen
 * still): the new distances, and an edge that this left near counts as spent, so the move never
 * loads a page. No approach stays armed: an armed edge is near, and a near edge is now spent.
 */
export function rebaseEdges(
  prev: EdgeWatch | null,
  sample: ScrollSample,
  margin: number = LOAD_MARGIN_PX,
): EdgeWatch {
  return {
    ...sample,
    topSpent: (prev?.topSpent ?? false) || sample.top <= margin,
    bottomSpent: (prev?.bottomSpent ?? false) || sample.bottom <= margin,
    topArmed: false,
    bottomArmed: false,
  };
}
