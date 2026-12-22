// What the read-only view's code blocks hand over to the description editor when it takes over:
// each block's scroll position, and which block had keyboard focus: on its code (one of the
// elements that scroll) or on one of its header buttons (Download, Copy). The editor draws the
// same blocks in the same order (code-block-view.tsx), with the same buttons, so a block is found
// by its place among them and a button by its place in the block. Its code scrolls in its pre,
// where the read-only view's scrolls in the block's body; both move the code alone, so the same
// scroll offset shows the same code.
// Ours, written for Factory.

/** A code block of either view, the read-only view's or the editor's. */
export const CODE_BLOCK = '[data-streamdown="code-block"]';
/** The elements of a code block that can scroll. */
const SCROLLERS = '[data-streamdown="code-block-body"], pre';
/** A code block's buttons (Download, Copy), in the same order in both views. */
export const CODE_BLOCK_BUTTONS = "button";

/** The part of an element this file reads and writes. */
export interface Scroller {
  scrollLeft: number;
  scrollTop: number;
}

/** The part of a code block this file reads. */
export interface CodeBlockLike {
  querySelectorAll(selector: string): ArrayLike<Scroller>;
}

/** Where keyboard focus was in a code block. */
export interface CodeFocus {
  /** The block's place. */
  block: number;
  /** The place of the focused button in the block, or null: the focus was on its code. */
  button: number | null;
}

/** What the read-only view hands over: each block's scroll, and where focus was. */
export interface CodeCarry {
  scroll: { left: number; top: number }[];
  /** Where keyboard focus was, or null: on no block's code or button. */
  focus: CodeFocus | null;
}

/** What the read-only view's code blocks (in their order) hand over; `active` is what has focus. */
export function readCodeCarry(blocks: ArrayLike<CodeBlockLike>, active: unknown): CodeCarry | null {
  const scroll: CodeCarry["scroll"] = [];
  let focus: CodeFocus | null = null;
  let any = false;
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!;
    let left = 0;
    let top = 0;
    const scrollers = Array.from(block.querySelectorAll(SCROLLERS));
    for (const element of scrollers) {
      left = Math.max(left, element.scrollLeft);
      top = Math.max(top, element.scrollTop);
    }
    scroll.push({ left, top });
    if (left > 0 || top > 0) any = true;
    if (focus !== null || active === null) continue;
    if (scrollers.some((element) => element === active)) {
      focus = { block: index, button: null };
      continue;
    }
    const button = Array.from(block.querySelectorAll(CODE_BLOCK_BUTTONS)).findIndex(
      (element) => element === active,
    );
    if (button !== -1) focus = { block: index, button };
  }
  return any || focus !== null ? { scroll, focus } : null;
}

/**
 * Scrolls the editor's code blocks (their pres, `pres` in the blocks' order) as the read-only
 * view's were.
 */
export function applyCodeScroll(pres: ArrayLike<Scroller | null>, carry: CodeCarry): void {
  carry.scroll.forEach(({ left, top }, index) => {
    const pre = pres[index];
    if (!pre) return;
    if (pre.scrollLeft !== left) pre.scrollLeft = left;
    if (pre.scrollTop !== top) pre.scrollTop = top;
  });
}
