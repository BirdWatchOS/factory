// A row's hover toolbar floats over the gap above the row, or over the row above, so the way from
// the row's text up to it can leave the row: a diagonal path from a reply's text to its toolbar
// crosses the "N replies" divider, or the reply above. The row would lose its hover there, and
// its toolbar with it, before the pointer arrives. So a row that the pointer leaves while heading
// for the row's toolbar keeps the toolbar a moment (REACH_MS), and the rows the pointer crosses on
// the way wait, as a menu waits for a pointer heading into its submenu. The wait ends at once when
// the pointer turns away, so moving on to another row stays quick.
//
// One pointer, so one toolbar is being reached at a time: the state is the module's.

/** How long a toolbar the pointer heads for stays after the pointer left its row, at most. */
export const REACH_MS = 400;
/** How near the toolbar the pointer's course must pass. */
const SLACK_PX = 8;

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Whether a pointer that moved from `from` to `to` heads for `box`: it is in it already, or the
 * line from `to` on in the direction it moved passes within SLACK_PX of it.
 */
export function headsFor(from: Point, to: Point, box: Box): boolean {
  const near = {
    left: box.left - SLACK_PX,
    top: box.top - SLACK_PX,
    right: box.right + SLACK_PX,
    bottom: box.bottom + SLACK_PX,
  };
  if (to.x >= near.left && to.x <= near.right && to.y >= near.top && to.y <= near.bottom) {
    return true;
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return false;
  // Where the line enters and leaves each band of the box, as multiples of the move.
  let enter = 0;
  let leave = Number.POSITIVE_INFINITY;
  for (const [start, step, low, high] of [
    [to.x, dx, near.left, near.right],
    [to.y, dy, near.top, near.bottom],
  ] as const) {
    if (step === 0) {
      if (start < low || start > high) return false;
      continue;
    }
    const a = (low - start) / step;
    const b = (high - start) / step;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return false;
  }
  return true;
}

interface Reach {
  row: Element;
  /** The last point inside the row: the course is measured from there. */
  from: Point;
  box: Box;
  /** Hides the row's toolbar. */
  hide: () => void;
  timer: ReturnType<typeof setTimeout>;
  /** Rows the pointer crossed meanwhile: each shows its toolbar if the pointer is still on it. */
  waiting: Map<Element, () => void>;
}

let reach: Reach | null = null;

function onMove(event: PointerEvent) {
  const current = reach;
  if (!current || event.pointerType === "touch") return;
  if (!headsFor(current.from, { x: event.clientX, y: event.clientY }, current.box)) {
    end("missed");
  }
}

/**
 * Ends the reach. "missed": the toolbar hides and the rows that waited show theirs. "reached":
 * the pointer is on the toolbar, which stays; the rows it crossed stay as they are. "gone": the
 * row unmounted, and the rows that waited show theirs.
 */
function end(how: "missed" | "reached" | "gone") {
  const current = reach;
  if (!current) return;
  reach = null;
  clearTimeout(current.timer);
  window.removeEventListener("pointermove", onMove, { capture: true });
  if (how === "reached") return;
  if (how === "missed") current.hide();
  for (const show of current.waiting.values()) show();
}

/**
 * The pointer left `row` at `to`, having last moved inside it at `from`. When it heads for the
 * row's toolbar (`box`), the toolbar stays until the pointer reaches it, turns away, or REACH_MS
 * pass, and true is returned; `hide` runs then. Otherwise false, and the caller hides it at once.
 */
export function keepWhileReaching(
  row: Element,
  from: Point,
  to: Point,
  box: Box,
  hide: () => void,
): boolean {
  end("missed");
  // Leaving the toolbar itself is no way to it.
  const inside =
    from.x >= box.left && from.x <= box.right && from.y >= box.top && from.y <= box.bottom;
  if (inside || !headsFor(from, to, box)) return false;
  reach = {
    row,
    from,
    box,
    hide,
    timer: setTimeout(() => end("missed"), REACH_MS),
    waiting: new Map(),
  };
  window.addEventListener("pointermove", onMove, { capture: true, passive: true });
  return true;
}

/** The pointer came back to `row` (its toolbar is inside it): true when it kept its toolbar. */
export function reached(row: Element): boolean {
  if (reach?.row !== row) return false;
  end("reached");
  return true;
}

/**
 * Another row's toolbar is being reached: `row` waits, and `show` runs once that ends without
 * the pointer arriving. True while it waits.
 */
export function waitForReach(row: Element, show: () => void): boolean {
  if (!reach || reach.row === row) return false;
  reach.waiting.set(row, show);
  return true;
}

// A tooltip opened from inside a row is a popup outside it, and the pointer can move onto it: from
// the time down toward the text, or up from a mention. The row would lose its hover there, and its
// toolbar with it, so the toolbar stays while the pointer is on the tooltip, and goes once the
// pointer moves on anywhere but back to the row.

/** The shared tooltip's popup (vendor/t3code/components/ui/tooltip.tsx). */
const TOOLTIP_POPUP = '[data-slot="tooltip-popup"]';

let onTooltip: { row: Element; hide: () => void } | null = null;

function inTooltip(target: EventTarget | null): boolean {
  const element = target as Partial<Element> | null;
  return typeof element?.closest === "function" && element.closest(TOOLTIP_POPUP) !== null;
}

function onTooltipMove(event: PointerEvent) {
  const current = onTooltip;
  if (!current || event.pointerType === "touch") return;
  const target = event.target;
  if (inTooltip(target)) return;
  // Back on the row, which shows its toolbar on its own; anywhere else, the toolbar goes.
  leaveTooltip(!current.row.contains(target as Node | null));
}

function leaveTooltip(hide: boolean) {
  const current = onTooltip;
  if (!current) return;
  onTooltip = null;
  window.removeEventListener("pointermove", onTooltipMove, { capture: true });
  if (hide) current.hide();
}

/**
 * The pointer left `row` for `next`. When `next` is in a tooltip, the row's toolbar stays until
 * the pointer moves off the tooltip to somewhere outside the row, and true is returned; `hide`
 * runs then. Otherwise false. Only the tooltip of the trigger under the pointer is open, so a
 * tooltip the pointer moves onto straight from the row is one of the row's own.
 */
export function keepWhileOnTooltip(row: Element, next: EventTarget | null, hide: () => void) {
  leaveTooltip(true);
  if (!inTooltip(next)) return false;
  onTooltip = { row, hide };
  window.addEventListener("pointermove", onTooltipMove, { capture: true, passive: true });
  return true;
}

/** A row that unmounts drops its reach, its wait for another's, and its tooltip's hold. */
export function forgetReach(row: Element): void {
  reach?.waiting.delete(row);
  if (reach?.row === row) end("gone");
  if (onTooltip?.row === row) leaveTooltip(false);
}
