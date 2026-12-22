import { describe, expect, it } from "vitest";

import { CONTEXT_STRIP_PX } from "./label-nudge";
import {
  openingScrollTop,
  openingScrollTopWithoutParent,
  type OpeningGeometry,
} from "./opening-scroll";

const base: OpeningGeometry = {
  parentTop: 12,
  parentEnd: 40,
  openingBottom: 60,
  anchorTop: 250,
  anchorBottom: 300,
  latestBottom: 300,
  height: 500,
  maxScroll: 800,
  linked: false,
};

describe("thread opening position", () => {
  it("keeps the parent and first unread reply together when they fit", () => {
    expect(openingScrollTop(base)).toBe(0);
  });
  it("puts distant unread replies a third of the way down", () => {
    expect(openingScrollTop({ ...base, anchorTop: 900, anchorBottom: 940 })).toBe(733);
  });
  it("keeps unread positioning when the anchor fits but the newest reply does not", () => {
    expect(openingScrollTop({ ...base, latestBottom: 600, maxScroll: 148 })).toBe(83);
  });
  it("reaches the end when the remaining unread replies fit below the New line", () => {
    expect(
      openingScrollTop({
        ...base,
        anchorTop: 450,
        anchorBottom: 490,
        latestBottom: 600,
        maxScroll: 148,
      }),
    ).toBe(148);
  });
  it("does not restore a near-edge parent if doing so would hide later replies", () => {
    expect(
      openingScrollTop({
        ...base,
        anchorTop: 180,
        anchorBottom: 220,
        latestBottom: 600,
        maxScroll: 148,
      }),
    ).toBe(40);
  });
  it("keeps the newest reply clear of the bottom mask when deciding whether everything fits", () => {
    expect(openingScrollTop({ ...base, latestBottom: 495, bottomInset: 12, maxScroll: 43 })).toBe(
      43,
    );
  });
  it("opens read threads at the end", () => {
    expect(openingScrollTop({ ...base, anchorTop: null, anchorBottom: null })).toBe(800);
  });
  it("never leaves half an author line at the top when opening at the end", () => {
    expect(openingScrollTop({ ...base, anchorTop: null, anchorBottom: null, maxScroll: 30 })).toBe(
      0,
    );
  });
  it("scrolls the whole task block above the fade when keeping it would hide the anchor", () => {
    expect(openingScrollTop({ ...base, parentEnd: 650, anchorTop: 660, anchorBottom: 700 })).toBe(
      650,
    );
  });
  it("keeps a short thread at its top when the linked reply already shows there", () => {
    expect(openingScrollTop({ ...base, linked: true })).toBe(0);
  });
  it("keeps the task brief visible when maxScroll would land inside its details", () => {
    expect(
      openingScrollTop({
        ...base,
        task: true,
        parentTop: 14,
        parentEnd: 230,
        openingBottom: 230,
        anchorTop: null,
        anchorBottom: null,
        latestBottom: 784,
        bottomInset: 12,
        height: 741,
        maxScroll: 59,
      }),
    ).toBe(0);
  });
  it("opens a short task panel at the latest reply when the strip covers the rest of its details", () => {
    expect(
      openingScrollTop({
        ...base,
        task: true,
        parentTop: 12,
        parentEnd: 220,
        openingBottom: 220,
        anchorTop: null,
        anchorBottom: null,
        latestBottom: 708,
        bottomInset: 12,
        height: 541,
        maxScroll: 215,
      }),
    ).toBe(215);
  });
  it("puts a distant linked reply in the middle of what shows under the strip, as Slack does", () => {
    // 500px tall, the strip's 36px on top: the reply's middle lands at 268px, the middle of 36-500.
    expect(openingScrollTop({ ...base, linked: true, anchorTop: 600, anchorBottom: 640 })).toBe(
      352,
    );
  });
  it("starts a linked reply taller than the screen 12px under the strip", () => {
    expect(openingScrollTop({ ...base, linked: true, anchorTop: 600, anchorBottom: 1200 })).toBe(
      600 - 12 - CONTEXT_STRIP_PX,
    );
  });
  it("clamps a distant linked reply near the end to the maximum scroll", () => {
    expect(
      openingScrollTop({
        ...base,
        linked: true,
        anchorTop: 600,
        anchorBottom: 640,
        maxScroll: 300,
      }),
    ).toBe(300);
  });
  it("keeps the opening in sight when a linked reply right under it shows anyway", () => {
    expect(
      openingScrollTop({
        ...base,
        linked: true,
        openingBottom: 120,
        anchorTop: 80,
        anchorBottom: 120,
      }),
    ).toBe(0);
  });
  it.each([false, true])(
    "opens a linked root at zero even with distant replies (task=%s)",
    (task) => {
      expect(
        openingScrollTop({
          ...base,
          task,
          linked: true,
          anchorTop: base.parentTop,
          anchorBottom: task ? 1200 : 300,
          parentEnd: task ? 1200 : base.parentEnd,
          openingBottom: task ? 1200 : base.openingBottom,
          maxScroll: 5000,
          latestBottom: 5400,
        }),
      ).toBe(0);
    },
  );
  it("keeps a linked parent at the top", () => {
    expect(openingScrollTop({ ...base, linked: true, anchorTop: 12, anchorBottom: 300 })).toBe(0);
  });
  it("keeps the top of a linked task root visible when its details exceed the panel height", () => {
    expect(
      openingScrollTop({
        ...base,
        parentTop: 24,
        parentEnd: 900,
        anchorTop: 24,
        anchorBottom: 900,
        linked: true,
      }),
    ).toBe(0);
  });
});

describe("thread opening position without the opening post", () => {
  const geometry = { anchorTop: 900, height: 600, maxScroll: 2000, linked: false };
  it("puts a linked message in the middle of what shows under the context strip", () => {
    expect(openingScrollTopWithoutParent({ ...geometry, anchorHeight: 40, linked: true })).toBe(
      900 - CONTEXT_STRIP_PX - (600 - CONTEXT_STRIP_PX - 40) / 2,
    );
  });
  it("puts the first unread reply a third of the way down", () => {
    expect(openingScrollTopWithoutParent(geometry)).toBe(700);
  });
  it("opens at the end with nothing to show", () => {
    expect(openingScrollTopWithoutParent({ ...geometry, anchorTop: null })).toBe(2000);
  });
  it("stays within the list", () => {
    expect(openingScrollTopWithoutParent({ ...geometry, anchorTop: 20, linked: true })).toBe(0);
    expect(openingScrollTopWithoutParent({ ...geometry, anchorTop: 5000 })).toBe(2000);
  });
});
