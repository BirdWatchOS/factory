import { describe, expect, it } from "vitest";

import { applyCodeScroll, readCodeCarry, type Scroller } from "./code-carry";

/** A code block of the read-only view: its body scrolls. */
function block(left: number, top = 0) {
  const body: Scroller = { scrollLeft: left, scrollTop: top };
  const pre: Scroller = { scrollLeft: 0, scrollTop: 0 };
  return {
    body,
    querySelectorAll: () => [body, pre],
    contains: (other: unknown) => other === body || other === pre,
  };
}

describe("the read-only view's code blocks handed to the editor", () => {
  it("keep each block's scroll and which one had focus", () => {
    const blocks = [block(0), block(80), block(0, 12)];
    expect(readCodeCarry(blocks, blocks[1]!.body)).toEqual({
      scroll: [
        { left: 0, top: 0 },
        { left: 80, top: 0 },
        { left: 0, top: 12 },
      ],
      focus: 1,
    });
  });

  it("hand over nothing when no block is scrolled or focused", () => {
    expect(readCodeCarry([block(0), block(0)], null)).toBeNull();
    expect(readCodeCarry([], null)).toBeNull();
  });

  it("scroll the editor's code as it was, and name the block to focus", () => {
    const pres: Scroller[] = [
      { scrollLeft: 0, scrollTop: 0 },
      { scrollLeft: 0, scrollTop: 0 },
    ];
    const focus = applyCodeScroll(pres, {
      scroll: [
        { left: 0, top: 0 },
        { left: 80, top: 0 },
      ],
      focus: 1,
    });
    expect(pres[1]!.scrollLeft).toBe(80);
    expect(focus).toBe(pres[1]);
    // A block the editor does not have is left out.
    expect(applyCodeScroll([null], { scroll: [{ left: 5, top: 0 }], focus: 0 })).toBeNull();
  });
});
