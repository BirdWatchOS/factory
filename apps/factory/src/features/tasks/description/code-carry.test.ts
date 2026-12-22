import { describe, expect, it } from "vitest";

import { applyCodeScroll, CODE_BLOCK_BUTTONS, readCodeCarry, type Scroller } from "./code-carry";

/** A code block of the read-only view: its body scrolls; Download and Copy are its buttons. */
function block(left: number, top = 0) {
  const body: Scroller = { scrollLeft: left, scrollTop: top };
  const pre: Scroller = { scrollLeft: 0, scrollTop: 0 };
  const download: Scroller = { scrollLeft: 0, scrollTop: 0 };
  const copy: Scroller = { scrollLeft: 0, scrollTop: 0 };
  return {
    body,
    copy,
    querySelectorAll: (selector: string) =>
      selector === CODE_BLOCK_BUTTONS ? [download, copy] : [body, pre],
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
      focus: { block: 1, button: null },
    });
  });

  it("keep a focused Download or Copy as that button, not as the code", () => {
    const blocks = [block(0), block(40)];
    expect(readCodeCarry(blocks, blocks[1]!.copy)?.focus).toEqual({ block: 1, button: 1 });
    // Focus elsewhere in the page is no block's.
    expect(readCodeCarry(blocks, { scrollLeft: 0, scrollTop: 0 })?.focus).toBeNull();
  });

  it("hand over nothing when no block is scrolled or focused", () => {
    expect(readCodeCarry([block(0), block(0)], null)).toBeNull();
    expect(readCodeCarry([], null)).toBeNull();
  });

  it("scroll the editor's code as it was", () => {
    const pres: Scroller[] = [
      { scrollLeft: 0, scrollTop: 0 },
      { scrollLeft: 0, scrollTop: 0 },
    ];
    applyCodeScroll(pres, {
      scroll: [
        { left: 0, top: 0 },
        { left: 80, top: 0 },
      ],
      focus: { block: 1, button: null },
    });
    expect(pres[1]!.scrollLeft).toBe(80);
    // A block the editor does not have is left out.
    expect(() =>
      applyCodeScroll([null], { scroll: [{ left: 5, top: 0 }], focus: null }),
    ).not.toThrow();
  });
});
