import { describe, expect, it } from "vitest";

import type { ThreadData } from "~/data/optimistic";
import type { MessageView } from "~/lib/board";

import {
  type EdgeWatch,
  gapCursor,
  grewAtEdge,
  growWindow,
  LOAD_MARGIN_PX,
  livePages,
  sameScreenEffect,
  mergeThreadPages,
  openingFor,
  REVEAL_STEP,
  revealGrowth,
  openWindow,
  pinOf,
  rebaseEdges,
  reopenEdge,
  SHOWN_PAGES,
  shownSpan,
  type ThreadCursor,
  type ThreadWindow,
  trimWindow,
  watchEdges,
  windowSlots,
} from "./thread-pages-model";

function message(id: string, over: Partial<MessageView> = {}): MessageView {
  return {
    id,
    board: "main",
    channel: "general",
    re: "1",
    replyTo: null,
    text: `message ${id}`,
    author: { actor: "user:ana", principal: "user:ana", profile: null },
    labels: {},
    reactions: {},
    mentions: [],
    createdAt: 1,
    editedAt: null,
    deleted: false,
    ...over,
  } as MessageView;
}

/** A page of replies from..to (message numbers), with its edges. */
function page(from: number, to: number, over: Partial<ThreadData> = {}): ThreadData {
  const replies = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) =>
    message(String(from + i)),
  );
  return {
    root: message("1", { re: null }),
    replies,
    needs: [],
    dependents: [],
    links: [],
    rights: { post: true, react: true, label: true, manage: false },
    cursor: "main:1",
    readThrough: null,
    older: String(from),
    next: null,
    replyCount: 1000,
    firstUnread: null,
    unreadOlder: 0,
    unreadNewer: 0,
    ...over,
  };
}

describe("where a thread opens", () => {
  const head = page(801, 1000);
  it("opens a short thread at its newest page, whatever is linked or unread", () => {
    const whole = page(2, 100, { older: null, firstUnread: "5" });
    expect(openingFor(whole, undefined)).toBeNull();
    expect(openingFor(whole, "1")).toBeNull();
    expect(openingFor(whole, "50")).toBeNull();
  });
  it("opens a link to the root at the first page", () => {
    expect(openingFor(head, "1")).toEqual({ after: "1" });
  });
  it("opens a linked reply on the newest page there, and any other around it", () => {
    expect(openingFor(head, "900")).toBeNull();
    expect(openingFor(head, "300")).toEqual({ around: "300" });
  });
  it("opens around the first unread reply when it is older than the newest page", () => {
    expect(openingFor({ ...head, firstUnread: "700" }, undefined)).toEqual({ around: "700" });
    expect(openingFor({ ...head, firstUnread: "850" }, undefined)).toBeNull();
    expect(openingFor(head, undefined)).toBeNull();
  });
  it("lets a linked reply win over the first unread one", () => {
    expect(openingFor({ ...head, firstUnread: "700" }, "950")).toBeNull();
  });
});

describe("the window's pages", () => {
  it("orders before pages, the opening page and after pages oldest first", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "500" }),
      older: ["400", "200"],
      newer: ["700", "599"],
    };
    expect(windowSlots(window).map((slot) => slot.key)).toEqual([
      "before:200",
      "before:400",
      "around:500",
      "after:599",
      "after:700",
    ]);
    expect(windowSlots(openWindow(null))[0]).toEqual({ key: "head", cursor: null });
  });
  it("starts a new generation on each jump", () => {
    const first = openWindow(null);
    const next = openWindow({ after: "1" }, "start", { ...first, older: ["4"] });
    expect(next).toEqual({
      generation: 1,
      opening: { after: "1" },
      older: [],
      newer: [],
      fill: [],
      pinned: null,
      focus: "start",
      shown: null,
    });
  });
  it("puts fill pages between the before pages and the newest page", () => {
    const window: ThreadWindow = { ...openWindow(null), older: ["801"], fill: ["1000", "800"] };
    expect(windowSlots(window)).toEqual([
      { key: "before:801", cursor: { before: "801" } },
      { key: "fill:800", cursor: { after: "800" } },
      { key: "fill:1000", cursor: { after: "1000" } },
      { key: "head", cursor: null },
    ]);
  });
  it("pins the newest page's first reply, or the first reply to come", () => {
    expect(pinOf(page(801, 1000))).toBe(801);
    expect(pinOf(page(2, 1, { older: null }))).toBe(2);
  });
});

describe("merging pages", () => {
  it("keeps each row once, oldest first, with the edges and counts of the end pages", () => {
    const pending = message("pending:k", { clientKey: "k" });
    const stored = message("601", { clientKey: "k" });
    const merged = mergeThreadPages([
      page(201, 400, { older: "201", next: "400", unreadOlder: 3, unreadNewer: 9 }),
      page(401, 600, { older: "401", next: "600" }),
      { ...page(601, 601, { older: "601", next: null, unreadNewer: 0 }), replies: [stored] },
      undefined,
    ]);
    expect(merged.replies).toHaveLength(401);
    expect(merged.replies[0]?.id).toBe("201");
    expect(merged.replies.at(-1)?.id).toBe("601");
    expect(merged).toMatchObject({ older: "201", next: null, unreadOlder: 3, unreadNewer: 0 });
    const both = mergeThreadPages([
      { ...page(601, 600), replies: [pending] },
      { ...page(601, 600), replies: [stored] },
    ]);
    expect(both.replies.map((r) => r.id)).toEqual(["601"]);
  });
  it("has no rows and no edges before any page loads", () => {
    expect(mergeThreadPages([undefined])).toEqual({
      replies: [],
      older: null,
      next: null,
      unreadOlder: 0,
      unreadNewer: 0,
    });
  });
});

/**
 * The server for a thread whose replies are numbered 2 to `newest`: the newest page, and the
 * page after a cursor, 200 replies each.
 */
function server(newest: number) {
  return {
    head: () => page(Math.max(2, newest - 199), newest, newest > 201 ? {} : { older: null }),
    after: (cursor: string) =>
      page(Number(cursor) + 1, Math.min(Number(cursor) + 200, newest), {
        older: String(Number(cursor) + 1),
        next: Number(cursor) + 200 < newest ? String(Number(cursor) + 200) : null,
      }),
  };
}

/** Adds fill pages, as use-thread-pages does, until the window has no gap. */
function fillGaps(window: ThreadWindow, newest: number): ThreadWindow {
  const at = server(newest);
  const fill = [...window.fill];
  for (;;) {
    const current = { ...window, fill };
    const fills = new Map(fill.map((cursor) => [cursor, at.after(cursor)]));
    const gap = gapCursor(current, at.head(), fills);
    if (gap === null || fill.includes(gap)) return current;
    fill.push(gap);
  }
}

describe("a page joining the shown ones", () => {
  const a = page(2, 201);
  const b = page(202, 401);
  const c = page(402, 601);
  const d = page(602, 801);

  it("counts a page shown again or landing at either edge, with the others unchanged", () => {
    // Scrolling down: the page below shows again from the window.
    expect(grewAtEdge([a, b, c], [a, b, c, d])).toBe(true);
    // Scrolling up: the page above.
    expect(grewAtEdge([b, c, d], [a, b, c, d])).toBe(true);
    // A new page lands in the slot that waited for it, below or above.
    expect(grewAtEdge([a, b, c, undefined], [a, b, c, d])).toBe(true);
    expect(grewAtEdge([undefined, b, c, d], [a, b, c, d])).toBe(true);
  });

  it("does not count a window's first page, a jump, a trim, a slot still waiting or a changed page", () => {
    expect(grewAtEdge([], [d])).toBe(false);
    expect(grewAtEdge([undefined], [d])).toBe(false);
    expect(grewAtEdge([a, b], [c, d])).toBe(false);
    expect(grewAtEdge([a, b, c, d], [b, c, d])).toBe(false);
    expect(grewAtEdge([a, b, c], [a, b, c, undefined])).toBe(false);
    expect(grewAtEdge([a, b, c], [a, b, c])).toBe(false);
    // A reply arrived on the newest page as the next one joined: it shows at once.
    expect(grewAtEdge([a, b, c], [a, b, page(402, 602), d])).toBe(false);
    // Pages in another order are another window.
    expect(grewAtEdge([a, b], [b, a, c])).toBe(false);
  });

  const numbers = (merged: { replies: MessageView[] } | null) =>
    merged === null
      ? null
      : [merged.replies[0]!.id, merged.replies.at(-1)!.id, merged.replies.length];

  it("shows a page joining below a few replies at a time, nearest the replies shown first", () => {
    const before = mergeThreadPages([a, b, c]);
    const after = mergeThreadPages([a, b, c, d]);
    expect(numbers(revealGrowth(before, after, 0))).toEqual(["2", "601", 600]);
    expect(numbers(revealGrowth(before, after, REVEAL_STEP))).toEqual(["2", "651", 650]);
    expect(numbers(revealGrowth(before, after, 150))).toEqual(["2", "751", 750]);
    // The last step: every reply shows, and the list is the joined pages'.
    expect(revealGrowth(before, after, 200)).toBeNull();
    // The rows shown keep their reply objects, so they do not render again.
    expect(revealGrowth(before, after, REVEAL_STEP)!.replies[0]).toBe(after.replies[0]);
  });

  it("shows a page joining above from the replies nearest the ones shown", () => {
    const before = mergeThreadPages([b, c, d]);
    const after = mergeThreadPages([a, b, c, d]);
    expect(numbers(revealGrowth(before, after, REVEAL_STEP))).toEqual(["152", "801", 650]);
    expect(revealGrowth(before, after, 200)).toBeNull();
  });

  it("keeps the edges and unread counts of what showed until the last step", () => {
    const before = mergeThreadPages([page(2, 201, { older: null, next: "201", unreadNewer: 9 })]);
    const after = mergeThreadPages([
      page(2, 201, { older: null, next: "201", unreadNewer: 9 }),
      page(202, 401, { older: "202", next: "401", unreadNewer: 4 }),
    ]);
    const step = revealGrowth(before, after, REVEAL_STEP)!;
    expect([step.older, step.next, step.unreadNewer]).toEqual([null, "201", 9]);
  });

  it("shows replies filling a gap between shown ones at once, and a list with none shown before", () => {
    const before = mergeThreadPages([a, c]);
    const after = mergeThreadPages([a, b, c]);
    expect(revealGrowth(before, after, 0)).toBeNull();
    expect(revealGrowth(mergeThreadPages([a]), mergeThreadPages([c, d]), 0)).toBeNull();
  });
});

describe("gaps between pages", () => {
  it("fills the gap above the newest page from the page above it", () => {
    const window: ThreadWindow = { ...openWindow(null), pinned: 801, older: ["801"] };
    const fills = new Map<string, ThreadData>();
    // Nothing new: the newest page still starts at 801.
    expect(gapCursor(window, page(801, 1000), fills)).toBeNull();
    // 50 new replies moved the newest page on to 851: one page from 801 covers them.
    expect(gapCursor(window, page(851, 1050), fills)).toBe("800");
    const filled = { ...window, fill: ["800"] };
    fills.set("800", page(801, 1000, { next: "1000" }));
    expect(gapCursor(filled, page(851, 1050), fills)).toBeNull();
    // 250 new replies: the next fill page starts after the last reply of the first one.
    expect(gapCursor(filled, page(1051, 1250), fills)).toBe("1000");
  });
  it("keeps the newest page's first reply when no page above is loaded", () => {
    const window: ThreadWindow = { ...openWindow(null), pinned: 801 };
    expect(gapCursor(window, page(801, 1000), new Map())).toBeNull();
    expect(gapCursor(window, page(802, 1001), new Map())).toBe("800");
  });
  it("waits for pages that are still loading, and leaves other openings alone", () => {
    const window: ThreadWindow = { ...openWindow(null), pinned: 801, fill: ["800"] };
    expect(gapCursor(window, undefined, new Map())).toBeNull();
    expect(gapCursor(window, page(1051, 1250), new Map([["800", undefined]]))).toBeNull();
    expect(gapCursor({ ...openWindow(null), older: [] }, page(851, 1050), new Map())).toBeNull();
    const around: ThreadWindow = { ...openWindow({ around: "500" }), pinned: 801 };
    expect(gapCursor(around, page(851, 1050), new Map())).toBeNull();
  });
  it("keeps the window and its live pages bounded while replies arrive", () => {
    // 1,000 replies; the reader loaded the page above the newest one and reads replies 700-720.
    let window: ThreadWindow = { ...openWindow(null), pinned: 802, older: ["802"] };
    for (let newest = 1001; newest <= 1400; newest++) {
      window = fillGaps(window, newest);
      const slots = windowSlots(window);
      const at = server(newest);
      const pages = slots.map((slot) =>
        slot.cursor === null
          ? at.head()
          : "before" in slot.cursor
            ? page(602, 801, { next: "801" })
            : at.after((slot.cursor as { after: string }).after),
      );
      // One page per 200 new replies at most, never one per reply.
      expect(window.fill.length).toBeLessThanOrEqual(Math.ceil((newest - 1000) / 200));
      expect(livePages(pages, [700, 720]).filter(Boolean).length).toBeLessThanOrEqual(3);
      // Every reply from the page above to the newest is in the window.
      const merged = mergeThreadPages(pages);
      expect(merged.replies.length).toBe(newest - 602 + 1);
    }
  });
});

describe("which pages stay live", () => {
  const pages = [
    page(1, 200, { next: "200" }),
    page(201, 400, { next: "400" }),
    page(401, 600, { next: "600" }),
    page(601, 800, { next: "800" }),
    page(801, 1000, { next: null }),
  ];
  it("keeps every page live until the screen is known", () => {
    expect(livePages(pages, null)).toEqual([true, true, true, true, true]);
  });
  it("counts the nearest page as shown when only the opening post is on screen", () => {
    expect(livePages(pages, [1, 1])).toEqual([true, true, false, false, true]);
  });
  it("keeps the pages on screen, one each side, and the newest page live", () => {
    expect(livePages(pages, [210, 230])).toEqual([true, true, true, false, true]);
    expect(livePages(pages, [10, 20])).toEqual([true, true, false, false, true]);
  });
  it("keeps a page that has not loaded live", () => {
    expect(livePages([undefined, ...pages.slice(1)], [810, 820])).toEqual([
      true,
      false,
      false,
      true,
      true,
    ]);
  });
});

/**
 * The server for a thread whose replies are numbered 2 to `newest`, 200 a page, with each cursor
 * kind: the newest page, before, after and around a reply.
 */
function longThread(newest: number) {
  const span = (from: number, to: number) => {
    const lo = Math.max(2, from);
    const hi = Math.min(newest, to);
    return page(lo, hi, {
      older: lo > 2 ? String(lo) : null,
      next: hi < newest ? String(hi) : null,
    });
  };
  return (cursor: ThreadCursor | null): ThreadData => {
    if (cursor === null) return span(newest - 199, newest);
    if ("before" in cursor) return span(Number(cursor.before) - 200, Number(cursor.before) - 1);
    if ("after" in cursor) return span(Number(cursor.after) + 1, Number(cursor.after) + 200);
    return span(Number(cursor.around) - 100, Number(cursor.around) + 99);
  };
}

/** Every page of the window, loaded. */
function loadAll(window: ThreadWindow, read: (cursor: ThreadCursor | null) => ThreadData) {
  return windowSlots(window).map((slot) => read(slot.cursor));
}

/** The shown pages' replies, merged. */
function shownReplies(window: ThreadWindow, pages: ReadonlyArray<ThreadData | undefined>) {
  const [from, to] = shownSpan(window, windowSlots(window));
  return mergeThreadPages(pages.slice(from, to + 1));
}

/** The numbers of the replies, checked to run one after another with none twice or missing. */
function contiguous(replies: readonly MessageView[]): [number, number] {
  const numbers = replies.map((reply) => Number(reply.id));
  numbers.forEach((n, i) => {
    if (i > 0) expect(n).toBe(numbers[i - 1]! + 1);
  });
  return [numbers[0]!, numbers.at(-1)!];
}

function shownCount(window: ThreadWindow): number {
  const [from, to] = shownSpan(window, windowSlots(window));
  return to - from + 1;
}

const NONE_FAILED: boolean[] = [];

describe("the shown pages", () => {
  const read = longThread(5001);
  it("adds a page at an edge, and keeps showing every page until it trims", () => {
    const window = openWindow({ around: "4700" });
    const older = growWindow(window, loadAll(window, read), NONE_FAILED, "older");
    expect(older).toEqual({ window: { ...window, older: ["4600"] } });
    const newer = growWindow(window, loadAll(window, read), NONE_FAILED, "newer");
    expect(newer).toEqual({ window: { ...window, newer: ["4799"] } });
  });
  it("shows a page the window already holds again, with no new cursor", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "4700" }),
      newer: ["4799", "4999"],
      shown: { first: "around:4700", last: "after:4799" },
    };
    const action = growWindow(window, loadAll(window, read), NONE_FAILED, "newer");
    expect(action).toEqual({
      window: { ...window, shown: { first: "around:4700", last: "after:4999" } },
    });
  });
  it("moves the shown edge onto a new page", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "4700" }),
      newer: ["4799"],
      shown: { first: "around:4700", last: "after:4799" },
    };
    const action = growWindow(window, loadAll(window, read), NONE_FAILED, "older");
    expect(action).toEqual({
      window: { ...window, older: ["4600"], shown: { first: "before:4600", last: "after:4799" } },
    });
  });
  it("asks again for a failed edge page, waits for a loading one and stops at the ends", () => {
    const window: ThreadWindow = { ...openWindow({ around: "4700" }), older: ["4600"] };
    const pages = loadAll(window, read);
    expect(growWindow(window, [undefined, pages[1]], [true, false], "older")).toEqual({
      retry: "before:4600",
    });
    expect(growWindow(window, [undefined, pages[1]], [false, false], "older")).toBeNull();
    const head = openWindow(null);
    expect(growWindow(head, loadAll(head, read), NONE_FAILED, "newer")).toBeNull();
    const start = openWindow({ after: "1" });
    expect(growWindow(start, loadAll(start, read), NONE_FAILED, "older")).toBeNull();
  });
  it("lets the farthest page go once more than three show, never the screen's or its neighbour", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "4700" }),
      older: ["4600", "4400"],
      newer: ["4799"],
    };
    const pages = loadAll(window, read);
    // Pages 4200-4399, 4400-4599, 4600-4799, 4800-4999; the reader is in the newest of them.
    const trimmed = trimWindow(window, pages, [4850, 4870]);
    expect(trimmed?.shown).toEqual({ first: "before:4600", last: "after:4799" });
    expect(trimmed?.older).toEqual(["4600", "4400"]);
    // In the oldest one: the newest goes.
    expect(trimWindow(window, pages, [4250, 4270])?.shown).toEqual({
      first: "before:4400",
      last: "around:4700",
    });
    // Across the middle two: one page each side stays, so nothing goes yet.
    expect(trimWindow(window, pages, [4590, 4610])).toBeNull();
  });
  it("keeps four pages while the screen sits across two, and three once it is inside one", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "4700" }),
      older: ["4600", "4400"],
      newer: ["4799"],
    };
    const pages = loadAll(window, read);
    // The reader stopped where pages 4400-4599 and 4600-4799 meet: the bound is one more page.
    expect(trimWindow(window, pages, [4590, 4610])).toBeNull();
    expect(shownCount(window)).toBe(SHOWN_PAGES + 1);
    // Scrolling on into 4600-4799 lets the oldest page (4200-4399) go.
    const trimmed = trimWindow(window, pages, [4650, 4670]);
    expect(trimmed?.shown).toEqual({ first: "before:4600", last: "after:4799" });
    expect(trimWindow(trimmed!, pages, [4650, 4670])).toBeNull();
    // Five pages (4000-4999) with the screen across 4200-4399 and 4400-4599: the far one goes.
    const five: ThreadWindow = { ...window, older: ["4600", "4400", "4200"] };
    const fivePages = loadAll(five, read);
    const fiveTrimmed = trimWindow(five, fivePages, [4390, 4410]);
    expect(fiveTrimmed?.shown).toEqual({ first: "before:4200", last: "around:4700" });
    expect(shownCount(fiveTrimmed!)).toBe(SHOWN_PAGES + 1);
  });
  it("tells a scroll step inside the same pages from one that changes what is live or trimmed", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "4700" }),
      older: ["4600", "4400"],
      newer: ["4799"],
    };
    const pages = loadAll(window, read);
    // Inside 4800-4999 the whole way: the same pages stay live and the same one would go.
    expect(sameScreenEffect(window, pages, [4850, 4870], [4880, 4900])).toBe(true);
    // Into 4600-4799: the far page stays live no longer, and the trim changes.
    expect(sameScreenEffect(window, pages, [4850, 4870], [4650, 4670])).toBe(false);
    // Across two pages, where nothing trims, then inside one, where a page goes.
    expect(sameScreenEffect(window, pages, [4590, 4610], [4650, 4670])).toBe(false);
    // The screen becoming known, or unknown, always counts.
    expect(sameScreenEffect(window, pages, null, [4850, 4870])).toBe(false);
    expect(sameScreenEffect(window, pages, [4850, 4870], null)).toBe(false);
    expect(sameScreenEffect(window, pages, null, null)).toBe(true);
  });
  it("trims nothing before the screen is known, while a page loads, or at three pages", () => {
    const window: ThreadWindow = {
      ...openWindow({ around: "4700" }),
      older: ["4600", "4400"],
      newer: ["4799"],
    };
    const pages = loadAll(window, read);
    expect(trimWindow(window, pages, null)).toBeNull();
    expect(trimWindow(window, [undefined, ...pages.slice(1)], [4850, 4870])).toBeNull();
    const three: ThreadWindow = { ...window, newer: [] };
    expect(trimWindow(three, loadAll(three, read), [4650, 4670])).toBeNull();
  });
  it("scrolls a 5,000-reply thread end to end with three pages shown once settled in one", () => {
    let window = openWindow(null);
    let up = 0;
    // Up from the newest reply to the opening post, one page per approach to the top.
    for (;;) {
      const pages = loadAll(window, read);
      const first = shownReplies(window, pages).replies[0]!;
      const visible: [number, number] = [Number(first.id), Number(first.id) + 8];
      window = trimWindow(window, pages, visible) ?? window;
      expect(shownCount(window)).toBeLessThanOrEqual(SHOWN_PAGES);
      contiguous(shownReplies(window, pages).replies);
      const action = growWindow(window, pages, NONE_FAILED, "older");
      if (action === null) break;
      expect("window" in action).toBe(true);
      window = (action as { window: ThreadWindow }).window;
      expect(shownCount(window)).toBeLessThanOrEqual(SHOWN_PAGES + 1);
      up++;
    }
    expect(up).toBe(24);
    let pages = loadAll(window, read);
    expect(contiguous(shownReplies(window, pages).replies)[0]).toBe(2);
    expect(shownReplies(window, pages).older).toBeNull();
    // Back down to the newest reply: every page shows again from the window, none is asked for.
    const cursors = window.older.length + window.newer.length;
    for (;;) {
      pages = loadAll(window, read);
      const last = shownReplies(window, pages).replies.at(-1)!;
      const visible: [number, number] = [Number(last.id) - 8, Number(last.id)];
      window = trimWindow(window, pages, visible) ?? window;
      expect(shownCount(window)).toBeLessThanOrEqual(SHOWN_PAGES);
      const action = growWindow(window, pages, NONE_FAILED, "newer");
      if (action === null) break;
      window = (action as { window: ThreadWindow }).window;
    }
    expect(window.older.length + window.newer.length).toBe(cursors);
    pages = loadAll(window, read);
    const shown = shownReplies(window, pages);
    expect(contiguous(shown.replies)[1]).toBe(5001);
    expect(shown.next).toBeNull();
  });
});

describe("loading a page only when the reader scrolls toward an edge", () => {
  const both = { older: true, newer: true };
  const start = (top: number, bottom: number) => watchEdges(null, { top, bottom }, both).watch;
  /** Runs samples through the rule, returning the watch and the loads asked for. */
  function run(watch: EdgeWatch, samples: Array<[number, number]>, room = both) {
    const loads: string[] = [];
    let current = watch;
    for (const [top, bottom] of samples) {
      const step = watchEdges(current, { top, bottom }, room);
      current = step.watch;
      if (step.load !== null) loads.push(step.load);
    }
    return { watch: current, loads };
  }

  it("loads nothing in a panel left alone, even right at an edge", () => {
    // Opened at the first unread reply 300 from the end, and at the newest reply, scrolled to the
    // bottom: the same position, sample after sample.
    for (const [top, bottom] of [
      [5600, 7200],
      [23440, 0],
      [0, 9000],
    ] as const) {
      const still = Array.from({ length: 50 }, (): [number, number] => [top, bottom]);
      expect(run(start(top, bottom), still).loads).toEqual([]);
    }
  });
  it("never loads as pages land, whether or not the screen kept its place (the old cascade)", () => {
    // The reader came within the margin of the top once: one page. Then pages land above. With
    // the screen kept in place the edge moves away; without it the screen stays near the top.
    // Neither loads again without the reader moving.
    const near = run(start(2000, 9000), [[600, 10400]]);
    expect(near.loads).toEqual(["older"]);
    const kept = run(near.watch, [
      [14200, 10400],
      [14200, 10400],
      [27800, 10400],
    ]);
    expect(kept.loads).toEqual([]);
    const notKept = run(
      near.watch,
      Array.from({ length: 20 }, (): [number, number] => [600, 10400 + 13600]),
    );
    expect(notKept.loads).toEqual([]);
  });
  it("loads one page per approach to the top, and again after the edge moved away", () => {
    const { watch, loads } = run(start(3000, 9000), [
      [1500, 10500],
      [700, 11300],
      [300, 11700],
      [0, 12000],
    ]);
    expect(loads).toEqual(["older"]);
    // The page lands and the screen keeps its place: the edge is far again, so the next approach
    // loads the next page.
    const again = run(watch, [
      [13600, 12000],
      [1000, 24600],
      [790, 24810],
    ]);
    expect(again.loads).toEqual(["older"]);
  });
  it("loads at the bottom the same way, and not while moving away from an edge", () => {
    expect(run(start(9000, 2000), [[10500, 500]]).loads).toEqual(["newer"]);
    expect(run(start(500, 9000), [[700, 8800]]).loads).toEqual([]);
    expect(run(start(9000, 500), [[8800, 700]]).loads).toEqual([]);
  });
  it("loads by a jump that lands near an edge, such as Home or End", () => {
    expect(run(start(30000, 9000), [[0, 39000]]).loads).toEqual(["older"]);
    expect(run(start(9000, 30000), [[39000, 0]]).loads).toEqual(["newer"]);
  });
  it("loads nothing where there is nothing more, and does not spend the approach", () => {
    const blocked = run(start(2000, 9000), [[600, 10400]], { older: false, newer: true });
    expect(blocked.loads).toEqual([]);
    expect(run(blocked.watch, [[400, 10600]]).loads).toEqual(["older"]);
  });
  it("never loads for the panel's own move that keeps the screen still", () => {
    // A page above stopped showing: the content above the screen shrank by a page.
    const watch = rebaseEdges(start(14000, 9000), { top: 600, bottom: 9000 });
    expect(watch.topSpent).toBe(true);
    expect(run(watch, [[600, 9000]]).loads).toEqual([]);
    // Only after scrolling away and back.
    expect(
      run(watch, [
        [LOAD_MARGIN_PX + 1, 8700],
        [700, 8900],
      ]).loads,
    ).toEqual(["older"]);
  });
  it("loads a page for an approach made while another page loaded, once it lands", () => {
    // The reader pressed End, then Home while the newer page was still loading: no room above.
    const busy = { older: false, newer: false };
    const blocked = run(start(3000, 9000), [[0, 12000]], busy);
    expect(blocked.loads).toEqual([]);
    // At the very top no scroll comes; the newer page landing settles the panel with room again.
    const settle = (watch: EdgeWatch, room = both) =>
      watchEdges(watch, { top: 0, bottom: 21000 }, room, { settled: true });
    const landed = settle(blocked.watch);
    expect(landed.load).toBe("older");
    // Once only: settling again, or staying put, loads nothing more.
    expect(settle(landed.watch).load).toBeNull();
    expect(run(landed.watch, [[0, 21000]]).loads).toEqual([]);
    // Still loading: it keeps waiting.
    expect(settle(blocked.watch, busy).load).toBeNull();
    expect(settle(settle(blocked.watch, busy).watch).load).toBe("older");
  });
  it("forgets a waiting approach once the reader moves away from that edge", () => {
    const blocked = run(start(3000, 9000), [[200, 11800]], { older: false, newer: true });
    const away = run(blocked.watch, [[LOAD_MARGIN_PX + 1, 11000]], { older: false, newer: true });
    expect(away.loads).toEqual([]);
    const settled = watchEdges(
      away.watch,
      { top: LOAD_MARGIN_PX + 1, bottom: 11000 },
      { older: true, newer: true },
      { settled: true },
    );
    expect(settled.load).toBeNull();
  });
  it("never loads by settling alone, even right at an edge", () => {
    for (const [top, bottom] of [
      [0, 9000],
      [9000, 0],
    ] as const) {
      const watch = start(top, bottom);
      expect(watchEdges(watch, { top, bottom }, both, { settled: true }).load).toBeNull();
    }
  });
  it("asks again for a failed edge page on the next approach, never by itself", () => {
    const near = run(start(2000, 9000), [[0, 11000]]);
    expect(near.loads).toEqual(["older"]);
    // The page failed: the reader is still at the top, and nothing asks again on its own.
    const reopened = reopenEdge(near.watch, "older")!;
    expect(
      watchEdges(reopened, { top: 0, bottom: 11000 }, both, { settled: true }).load,
    ).toBeNull();
    expect(run(reopened, [[0, 11000]]).loads).toEqual([]);
    // A small scroll up from just below the top asks again, with no trip away first.
    expect(
      run(reopened, [
        [300, 10700],
        [100, 10900],
      ]).loads,
    ).toEqual(["older"]);
    // Without the failure, the same scroll loads nothing: the approach was spent.
    expect(
      run(near.watch, [
        [300, 10700],
        [100, 10900],
      ]).loads,
    ).toEqual([]);
    expect(reopenEdge(null, "newer")).toBeNull();
  });
});
