// Where a row's hover toolbar floats, from the room above the row on screen, as in Slack: above
// the row when it fits there, otherwise at or inside the row's top right. The room ends at the
// list's top edge, under anything that covers it (the thread's context strip): a toolbar placed
// above the topmost reply on screen was clipped by the list or hidden under the strip.

/**
 * Where the toolbar floats, at the row's top right:
 * - "above": over the row above, or the gap above the row, so it never covers the row's own name
 *   line or text (a follow-on reply has no name line: its text starts 2px under its top). Its
 *   lower 2px overlap the row, so the pointer moves onto it without leaving the row.
 * - "top": 12px above the row's top, over the right end of its name line: the first row of its
 *   list, on the list's top padding, or a row with only a little room above it.
 * - a number: that many pixels down from the row's top, inside the row, just under the covered
 *   band: a row whose top sits at the list's top edge or under the strip.
 */
export type ToolbarPlace = "above" | "top" | number;

/** How much of the "above" toolbar overlaps the row (bottom-[calc(100%-2px)]). */
const ABOVE_OVERLAP_PX = 2;
/** How far "top" rises over the row's top (-top-3). */
const TOP_RISE_PX = 12;
/** The gap between the covered band and a toolbar placed inside the row. */
const INSIDE_GAP_PX = 2;

export interface ToolbarRoom {
  /** The row's top on screen. */
  rowTop: number;
  rowHeight: number;
  toolbarHeight: number;
  /** The highest point on screen the toolbar may reach: the list's top, under what covers it. */
  edge: number;
}

/** The highest place that keeps the whole toolbar in sight. */
export function chooseToolbarPlace({
  rowTop,
  rowHeight,
  toolbarHeight,
  edge,
}: ToolbarRoom): ToolbarPlace {
  const room = rowTop - edge;
  if (room >= toolbarHeight - ABOVE_OVERLAP_PX) return "above";
  if (room >= TOP_RISE_PX) return "top";
  return Math.max(
    INSIDE_GAP_PX,
    Math.min(edge - rowTop + INSIDE_GAP_PX, rowHeight - toolbarHeight),
  );
}

/**
 * Reads the room above a row whose toolbar just mounted. Run it in an animation frame, never in
 * render. The list's scroll padding is the band that covers its top (thread-view.tsx sets it to
 * the context strip's height), so focus scrolling stops under that band too. Null outside a
 * message list, or before the toolbar is there.
 */
export function measureToolbarPlace(row: HTMLElement): ToolbarPlace | null {
  const port = row.closest<HTMLElement>('[data-slot="message-scroller-viewport"]');
  const toolbar = row.querySelector<HTMLElement>(':scope > [role="toolbar"]');
  if (!port || !toolbar) return null;
  const box = row.getBoundingClientRect();
  const covered = Number.parseFloat(getComputedStyle(port).scrollPaddingTop) || 0;
  return chooseToolbarPlace({
    rowTop: box.top,
    rowHeight: box.height,
    toolbarHeight: toolbar.offsetHeight,
    edge: port.getBoundingClientRect().top + covered,
  });
}
