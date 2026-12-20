import { describe, expect, it } from "vitest";

import type { ThreadData } from "~/data/optimistic";
import type { MessageView } from "~/lib/board";

import {
  gapCursor,
  livePages,
  mergeThreadPages,
  openingFor,
  openWindow,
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
      focus: "start",
    });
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

describe("gaps between pages", () => {
  it("fills the gap the newest page leaves as replies arrive", () => {
    const window: ThreadWindow = { ...openWindow(null), older: ["801"] };
    const pages = new Map([["801", page(601, 800)]]);
    // Nothing new: the newest page still starts at 801.
    expect(gapCursor(window, page(801, 1000), pages)).toBeNull();
    // 50 new replies moved the newest page on to 851.
    expect(gapCursor(window, page(851, 1050), pages)).toBe("851");
  });
  it("keeps filling while a filler page does not reach the page below", () => {
    const window: ThreadWindow = { ...openWindow(null), older: ["801", "1301"] };
    const pages = new Map([
      ["801", page(601, 800)],
      ["1301", page(1101, 1300)],
    ]);
    expect(gapCursor(window, page(1301, 1500), pages)).toBe("1101");
    const filled: ThreadWindow = { ...window, older: [...window.older, "1101"] };
    pages.set("1101", page(901, 1100));
    expect(gapCursor(filled, page(1301, 1500), pages)).toBe("901");
  });
  it("waits for pages that are still loading", () => {
    const window: ThreadWindow = { ...openWindow(null), older: ["801", "1301"] };
    expect(gapCursor(window, undefined, new Map())).toBeNull();
    expect(gapCursor(window, page(1301, 1500), new Map([["1301", undefined]]))).toBeNull();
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
