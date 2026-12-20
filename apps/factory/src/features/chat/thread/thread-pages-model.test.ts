import { describe, expect, it } from "vitest";

import type { ThreadData } from "~/data/optimistic";
import type { MessageView } from "~/lib/board";

import {
  gapCursor,
  livePages,
  mergeThreadPages,
  openingFor,
  openWindow,
  pinOf,
  type ThreadWindow,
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
    rights: { post: true, react: true, label: true, manage: false, owner: false },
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
