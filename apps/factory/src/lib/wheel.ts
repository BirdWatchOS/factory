// A mouse wheel over a bar that overlays a list (a thread's context strip, its "N unread replies
// above" bar) scrolls the list under it, as anywhere else in the list. The browser scrolls the
// element the pointer is in or one of its ancestors, and the bar sits beside the list, not in it,
// so the bar hands the wheel on.

/** A line's height for a wheel that counts in lines (Firefox's mouse wheel). */
const LINE_PX = 16;

/** How far a wheel step scrolls a list `pageHeight` tall, down positive, in pixels. */
export function wheelDelta(
  { deltaY, deltaMode }: Pick<WheelEvent, "deltaY" | "deltaMode">,
  pageHeight: number,
): number {
  if (deltaMode === 1) return deltaY * LINE_PX;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}

/**
 * Scrolls `list` by a wheel step heard over a bar on top of it. Ctrl with the wheel zooms the page
 * and Shift scrolls sideways, so those are left alone.
 */
export function passWheel(
  event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey" | "shiftKey">,
  list: HTMLElement | null,
): void {
  if (!list || event.ctrlKey || event.shiftKey || event.deltaY === 0) return;
  list.scrollBy({ top: wheelDelta(event, list.clientHeight) });
}
