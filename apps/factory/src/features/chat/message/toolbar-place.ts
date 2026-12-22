// Where a row's hover toolbar floats, as in Slack: above the row when it fits there, otherwise at
// the row's top right, always whole inside the list's visible area (under the thread's context
// strip) and never over the row's own name line and time, nor over a button in its way (a code
// block's Download and Copy). The row measures once, when the toolbar mounts; while the toolbar
// shows, a scroll of the list moves it on from the scroll offset alone, with no layout read.

/**
 * Where the toolbar floats, at the row's top right:
 * - "above": over the row above, or the gap above the row, so it never covers the row's own name
 *   line or text. Its lower 2px overlap the row, so the pointer moves onto it without leaving the
 *   row.
 * - a number: that many pixels down from the row's top (negative: up, over the gap above it).
 */
export type ToolbarPlace = "above" | number;

/** How much of the "above" toolbar overlaps the row (bottom-[calc(100%-2px)]). */
const ABOVE_OVERLAP_PX = 2;
/** The gap between the toolbar and the list's covered top, or what it must stay clear of. */
const GAP_PX = 2;
/**
 * Where the first row of a list floats it until it is measured: 12px above the row's top, on the
 * list's top padding.
 */
export const FIRST_ROW_PLACE = -12;

/** A band of the row, in pixels from its top, that the toolbar must not cover. */
export interface Band {
  top: number;
  bottom: number;
}

export interface ToolbarRoom {
  /** The row's top on screen. */
  rowTop: number;
  toolbarHeight: number;
  /** The highest point on screen the toolbar may reach: the list's top, under what covers it. */
  edge: number;
  /** The lowest point on screen the toolbar may reach: the list's bottom. */
  bottom: number;
  /** The row's name line and buttons under the toolbar's span, from the row's top. */
  keepClear: Band[];
}

/** The highest place that keeps the whole toolbar in sight and clear of what it must not cover. */
export function chooseToolbarPlace({
  rowTop,
  toolbarHeight,
  edge,
  bottom,
  keepClear,
}: ToolbarRoom): ToolbarPlace {
  if (rowTop + ABOVE_OVERLAP_PX - toolbarHeight >= edge) return "above";
  const highest = edge - rowTop + GAP_PX;
  let top = highest;
  for (const band of [...keepClear].sort((a, b) => a.top - b.top)) {
    if (top < band.bottom + GAP_PX && top + toolbarHeight > band.top - GAP_PX) {
      top = band.bottom + GAP_PX;
    }
  }
  // Moving down past them would take it out of sight: in sight comes first.
  return rowTop + top + toolbarHeight <= bottom ? top : highest;
}

export interface ToolbarMeasure {
  room: ToolbarRoom;
  /** The list, for its scroll events while the toolbar shows. */
  port: HTMLElement;
  /** The list's scroll offset when measured. */
  scrollTop: number;
  /** The list's top on screen, which its scrolling does not move. */
  listTop: number;
}

/** The room as it is after the list scrolled on from `measure`, read from the scroll offset only. */
export function roomAfterScroll({ room, port, scrollTop, listTop }: ToolbarMeasure): ToolbarRoom {
  // thread-view.tsx sets the covered band inline as the context strip shows and hides: reading the
  // inline style restyles nothing.
  const inline = port.style.scrollPaddingTop;
  const covered = inline === "" ? null : Number.parseFloat(inline) || 0;
  return {
    ...room,
    rowTop: room.rowTop - (port.scrollTop - scrollTop),
    edge: covered === null ? room.edge : listTop + covered,
  };
}

function overlapsAcross(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right + GAP_PX && b.left < a.right + GAP_PX;
}

/**
 * Reads the room around a row whose toolbar just mounted. Run it in an animation frame, never in
 * render. The list's scroll padding is the band that covers its top (thread-view.tsx sets it to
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
  const header = row.querySelector<HTMLElement>("[data-row-header]");
  // The name line runs across the row; what counts is where its name and time end.
  const parts = header ? Array.from(header.children, (child) => child.getBoundingClientRect()) : [];
  if (parts.some((part) => overlapsAcross(part, span))) {
    const line = header!.getBoundingClientRect();
    keepClear.push({ top: line.top - box.top, bottom: line.bottom - box.top });
  }
  for (const control of row.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    if (toolbar.contains(control)) continue;
    const rect = control.getBoundingClientRect();
    if (rect.height > 0 && overlapsAcross(rect, span)) {
      keepClear.push({ top: rect.top - box.top, bottom: rect.bottom - box.top });
    }
  }
  return {
    room: {
      rowTop: box.top,
      toolbarHeight: toolbar.offsetHeight,
      edge: list.top + (Number.parseFloat(style.scrollPaddingTop) || 0),
      bottom: list.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0),
      keepClear,
    },
    port,
    scrollTop: port.scrollTop,
    listTop: list.top,
  };
}
