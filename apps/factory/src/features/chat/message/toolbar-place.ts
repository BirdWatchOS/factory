// Where a row's hover toolbar floats, as in Slack: above the row when it fits there, otherwise at
// the row's top right, always whole inside the list's visible area (under the thread's context
// strip) and never over the row's own name line and time, nor over the small controls of its
// text (a code block's Download and Copy) when it can move a short way past them. The row
// measures when the toolbar mounts, before paint; while the toolbar shows, a scroll of the list
// moves it on from the scroll offset alone, with no layout read.

/**
 * Where the toolbar floats, at the row's top right:
 * - "above": over the row above, or the gap above the row, so it never covers the row's own name
 *   line or text. Its lower 2px overlap the row, so the pointer moves onto it without leaving the
 *   row.
 * - a number: that many pixels down from the row's top (negative: up, over the gap above it).
 * - "hidden": only a sliver of the row shows under the list's covered top, too short for the
 *   toolbar, and the toolbar would cover the next row's name line and time. It stays mounted but
 *   unseen until the row scrolls back into sight.
 */
export type ToolbarPlace = "above" | "hidden" | number;

/** How much of the "above" toolbar overlaps the row (bottom-[calc(100%-2px)]). */
const ABOVE_OVERLAP_PX = 2;
/** The gap between the toolbar and the list's covered top, or what it must stay clear of. */
const GAP_PX = 2;
/**
 * How far the toolbar moves down past what it must keep clear of, at most. Past that it stays at
 * the highest place in sight, as close to the row's top as it can be.
 */
export const MAX_DROP_PX = 64;
/**
 * Where the first row of a list floats it until it is measured: 12px above the row's top, on the
 * list's top padding.
 */
export const FIRST_ROW_PLACE = -12;
/**
 * The small controls inside a message's text that the toolbar keeps clear of: a code block's or
 * a diagram's buttons, and a table's Copy. Images, file cards and their hover actions are not
 * among them: they are large, or hidden until hovered.
 */
const CLEAR_CONTROLS = [
  '[data-streamdown="code-block-actions"]',
  '[data-streamdown="mermaid-block-actions"]',
  '[data-streamdown="table-controls"]',
]
  .map((area) => `${area} :is(button, [role="button"])`)
  .join(", ");

/** A band of the row, in pixels from its top, that the toolbar must not cover. */
export interface Band {
  top: number;
  bottom: number;
}

export interface ToolbarRoom {
  /** The row's top on screen. */
  rowTop: number;
  rowHeight: number;
  toolbarHeight: number;
  /** The highest point on screen the toolbar may reach: the list's top, under what covers it. */
  edge: number;
  /** The lowest point on screen the toolbar may reach: the list's bottom. */
  bottom: number;
  /** The row's name line and small controls under the toolbar's span, from the row's top. */
  keepClear: Band[];
  /** The next row's name line under the toolbar's span, from this row's top, if it has one. */
  nextHeader: Band | null;
  /** Focus is in the toolbar or one of its popups is open: it must not be hidden. */
  held: boolean;
}

/** The highest place that keeps the whole toolbar in sight and clear of what it must not cover. */
export function chooseToolbarPlace({
  rowTop,
  rowHeight,
  toolbarHeight,
  edge,
  bottom,
  keepClear,
  nextHeader,
  held,
}: ToolbarRoom): ToolbarPlace {
  if (rowTop + ABOVE_OVERLAP_PX - toolbarHeight >= edge) return "above";
  const highest = edge - rowTop + GAP_PX;
  // Only a sliver of the row shows: the toolbar hangs past the row's bottom wherever it goes.
  if (rowHeight - highest < toolbarHeight) {
    const coversNext = nextHeader !== null && highest + toolbarHeight > nextHeader.top - GAP_PX;
    return coversNext && !held ? "hidden" : highest;
  }
  let top = highest;
  for (const band of [...keepClear].sort((a, b) => a.top - b.top)) {
    if (top < band.bottom + GAP_PX && top + toolbarHeight > band.top - GAP_PX) {
      top = band.bottom + GAP_PX;
    }
  }
  // Too far from the row's top, out of sight, or over the next row's name line: the highest
  // place it is, even over what it should keep clear of.
  if (top - highest > MAX_DROP_PX) return highest;
  if (rowTop + top + toolbarHeight > bottom) return highest;
  if (nextHeader !== null && top + toolbarHeight > nextHeader.top - GAP_PX) return highest;
  return top;
}

export interface ToolbarMeasure {
  room: ToolbarRoom;
  /** The list, for its scroll events while the toolbar shows. */
  port: HTMLElement;
  toolbar: HTMLElement;
  /** The list's scroll offset when measured. */
  scrollTop: number;
  /** The list's top on screen, which its scrolling does not move. */
  listTop: number;
}

/** The room as it is after the list scrolled on from `measure`, read from the scroll offset only. */
export function roomAfterScroll({
  room,
  port,
  toolbar,
  scrollTop,
  listTop,
}: ToolbarMeasure): ToolbarRoom {
  // thread-view.tsx sets the covered band inline as the context strip shows and hides: reading the
  // inline style restyles nothing.
  const inline = port.style.scrollPaddingTop;
  const covered = inline === "" ? null : Number.parseFloat(inline) || 0;
  return {
    ...room,
    rowTop: room.rowTop - (port.scrollTop - scrollTop),
    edge: covered === null ? room.edge : listTop + covered,
    held: toolbarHeld(toolbar),
  };
}

/** Focus is in the toolbar, or one of its popups is open. Reads no layout. */
function toolbarHeld(toolbar: HTMLElement): boolean {
  return (
    toolbar.contains(toolbar.ownerDocument.activeElement) ||
    toolbar.querySelector("[data-popup-open]") !== null
  );
}

function overlapsAcross(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right + GAP_PX && b.left < a.right + GAP_PX;
}

/** The band of a name line, from `top`, when its name or time runs under the toolbar's span. */
function headerBand(header: HTMLElement | null, span: DOMRect, top: number): Band | null {
  if (!header) return null;
  // The name line runs across the row; what counts is where its name and time end.
  const parts = Array.from(header.children, (child) => child.getBoundingClientRect());
  if (!parts.some((part) => overlapsAcross(part, span))) return null;
  const line = header.getBoundingClientRect();
  return { top: line.top - top, bottom: line.bottom - top };
}

/**
 * Reads the room around a row whose toolbar just mounted. Run it in a layout effect or an
 * animation frame, never in render. The list's scroll padding is the band that covers its top (thread-view.tsx sets it to
 * the context strip's height), so focus scrolling stops under that band too. Null outside a
 * message list, or before the toolbar is there.
 */
export function measureToolbarPlace(row: HTMLElement): ToolbarMeasure | null {
  const port = row.closest<HTMLElement>('[data-slot="message-scroller-viewport"]');
  const toolbar = row.querySelector<HTMLElement>(':scope > [role="toolbar"]');
  if (!port || !toolbar) return null;
  const box = row.getBoundingClientRect();
  const span = toolbar.getBoundingClientRect();
  const list = port.getBoundingClientRect();
  const style = getComputedStyle(port);
  const keepClear: Band[] = [];
  const header = headerBand(row.querySelector<HTMLElement>("[data-row-header]"), span, box.top);
  if (header) keepClear.push(header);
  for (const control of row.querySelectorAll<HTMLElement>(CLEAR_CONTROLS)) {
    const rect = control.getBoundingClientRect();
    if (rect.height > 0 && overlapsAcross(rect, span)) {
      keepClear.push({ top: rect.top - box.top, bottom: rect.bottom - box.top });
    }
  }
  const item = row.closest('[data-slot="message-scroller-item"]');
  const nextHeader = headerBand(
    item?.nextElementSibling?.querySelector<HTMLElement>("[data-row-header]") ?? null,
    span,
    box.top,
  );
  return {
    room: {
      rowTop: box.top,
      rowHeight: box.height,
      toolbarHeight: toolbar.offsetHeight,
      edge: list.top + (Number.parseFloat(style.scrollPaddingTop) || 0),
      bottom: list.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0),
      keepClear,
      nextHeader,
      held: toolbarHeld(toolbar),
    },
    port,
    toolbar,
    scrollTop: port.scrollTop,
    listTop: list.top,
  };
}
