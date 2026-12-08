// Where the thread scrolls after the parent's body is expanded or collapsed, from geometry measured
// after the toggle. The parent stays where it was; a collapsed parent whose top had scrolled out of
// view returns its top to the list's start, so no filler space is left under a short thread.
export interface CollapseGeometry {
  /** The viewport's scrollTop after the toggle. */
  scrollTop: number;
  /** The item's top relative to the viewport, after the toggle. */
  itemTop: number;
  /** The item's top relative to the viewport, before the toggle. */
  previousTop: number;
  /** The list's top padding, where an item aligned to the start sits. */
  paddingTop: number;
  collapsing: boolean;
}

/** The scrollTop to settle on, never below 0. */
export function collapseScrollTop({
  scrollTop,
  itemTop,
  previousTop,
  paddingTop,
  collapsing,
}: CollapseGeometry): number {
  const offset = scrollTop + itemTop;
  return Math.max(0, offset - (collapsing ? Math.max(paddingTop, previousTop) : previousTop));
}
