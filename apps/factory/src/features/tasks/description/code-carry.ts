// What the read-only view's code blocks hand over to the description editor when it takes over:
// each block's scroll position, and which block had keyboard focus. The editor draws the same
// blocks in the same order (code-block-view.tsx), so a block is found by its place among them.
// Its code scrolls in its pre, where the read-only view's scrolls in the block's body; both move
// the code alone, so the same scroll offset shows the same code.
// Ours, written for Factory.

/** A code block of either view, the read-only view's or the editor's. */
export const CODE_BLOCK = '[data-streamdown="code-block"]';
/** The elements of a code block that can scroll. */
const SCROLLERS = '[data-streamdown="code-block-body"], pre';

/** The part of an element this file reads and writes. */
export interface Scroller {
  scrollLeft: number;
  scrollTop: number;
}

/** The part of a code block this file reads. */
export interface CodeBlockLike {
  querySelectorAll(selector: string): ArrayLike<Scroller>;
  contains(other: unknown): boolean;
}

/** What the read-only view hands over: each block's scroll, and the focused block's place. */
export interface CodeCarry {
  scroll: { left: number; top: number }[];
  /** The place of the block that had keyboard focus, or null. */
  focus: number | null;
}

/** What the read-only view's code blocks (in their order) hand over; `active` is what has focus. */
export function readCodeCarry(blocks: ArrayLike<CodeBlockLike>, active: unknown): CodeCarry | null {
  const scroll: CodeCarry["scroll"] = [];
  let focus: number | null = null;
  let any = false;
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!;
    let left = 0;
    let top = 0;
    for (const element of Array.from(block.querySelectorAll(SCROLLERS))) {
      left = Math.max(left, element.scrollLeft);
      top = Math.max(top, element.scrollTop);
    }
    scroll.push({ left, top });
    if (left > 0 || top > 0) any = true;
    if (focus === null && active !== null && block.contains(active)) focus = index;
  }
  return any || focus !== null ? { scroll, focus } : null;
}

/**
 * Scrolls the editor's code blocks (their pres, `pres` in the blocks' order) as the read-only
 * view's were, and answers the pre of the block that had focus, or null.
 */
export function applyCodeScroll<P extends Scroller>(
  pres: ArrayLike<P | null>,
  carry: CodeCarry,
): P | null {
  carry.scroll.forEach(({ left, top }, index) => {
    const pre = pres[index];
    if (!pre) return;
    if (pre.scrollLeft !== left) pre.scrollLeft = left;
    if (pre.scrollTop !== top) pre.scrollTop = top;
  });
  return carry.focus === null ? null : (pres[carry.focus] ?? null);
}
