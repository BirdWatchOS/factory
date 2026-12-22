// Where a row's hover toolbar floats, as in Slack: above the row when it fits there, otherwise at
// the row's top right, always whole inside the list's visible area (under the thread's context
// strip) and never over the row's own name line and time, nor over the small controls of its
// text and files (a code block's Download and Copy, an image's Copy link) when it can move a
// short way past them. A thread's opening post keeps its toolbar on its top edge instead, as Slack
// does, so it never comes down over the post's name line, text or controls: on the name line's
// empty right side while any of the name line shows, or above the name line when its name or time
// runs under the toolbar's span. The row measures when
// the toolbar mounts, before paint; while the toolbar shows, a scroll of the list moves it on from
// the scroll offset alone, with no layout read.

/**
 * Where the toolbar floats, at the row's top right:
 * - "above": over the row above, or the gap above the row, so it never covers the row's own name
 *   line or text. Its lower 2px overlap the row, so the pointer moves onto it without leaving the
 *   row.
 * - a number: that many pixels down from the row's top (negative: up, over the gap above it).
 * - "hidden": only a sliver of the row shows under the list's covered top, too short for the
 *   toolbar, and the toolbar would cover the next row's name line and time; or the opening
 *   post's name line has scrolled out of sight (or, when its name or time runs under the
 *   toolbar's span, less than half of the toolbar would show above the post). It stays mounted
 *   but unseen until the row scrolls back into sight.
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
 * The room the row that starts a list (a thread's opening post) leaves above itself, on top of
 * the list's 12px top padding (thread-view.tsx), so its hover toolbar rises above it there as on
 * any other row and never covers its name line, time or text: the toolbar is 34px tall on phones
 * and 30px from the sm breakpoint, 2px of it over the row, and 4px stay clear under the list's
 * top edge. The row carries FIRST_ROW_ATTRIBUTE, so the toolbar knows to stay on its top edge.
 */
export const FIRST_ROW_ROOM_CLASS = "mt-6 sm:mt-5";
/** Marks the row that starts its list (message-row.tsx), read when its toolbar is placed. */
export const FIRST_ROW_ATTRIBUTE = "data-first-row";

/**
 * The small controls inside a message that the toolbar keeps clear of: a code block's or a
 * diagram's buttons, a table's Copy, and the hover actions of an image or file card (Download,
 * Open, Copy link to message). Those show only while the attachment is hovered, but they are laid
 * out all the time, so they are measured as if shown: the pointer on the image shows them.
 */
export const CLEAR_CONTROLS = [
  '[data-streamdown="code-block-actions"]',
  '[data-streamdown="mermaid-block-actions"]',
  '[data-streamdown="table-controls"]',
  "[data-attachment-actions]",
]
  .map((area) => `${area} :is(button, a, [role="button"])`)
  .join(", ");

/** A band of the row, in pixels from its top, that the toolbar must not cover. */
export interface Band {
  top: number;
  bottom: number;
}

/** The row's name line, for the opening post's toolbar and for where its tooltips open. */
export interface NameLineRoom {
  /** The name line, from the row's top. */
  band: Band;
  /** Its name, time and marks all end before the toolbar's span begins: its right side is empty. */
  clear: boolean;
  /** The top of its time (its tooltips' triggers), from the row's top. */
  tipTop: number;
  /** Where its name starts and its last part ends, on screen. */
  start: number;
  end: number;
  /** The toolbar's left edge, on screen. */
  toolbarLeft: number;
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
  /** The row's name line (its name and time) when it runs under the toolbar's span. */
  nameLine: Band | null;
  /** The row's small controls under the toolbar's span, from the row's top. */
  keepClear: Band[];
  /** The next row's name line under the toolbar's span, from this row's top, if it has one. */
  nextHeader: Band | null;
  /** Focus is in the toolbar or one of its popups is open: it must not be hidden. */
  held: boolean;
  /** The row starts its list (a thread's opening post): it has no row above it. */
  first?: boolean;
  /** The row's name line, when it has one. */
  header?: NameLineRoom | null;
}

/**
 * The highest place that keeps the whole toolbar in sight and clear of what it must not cover.
 * The name line comes first: when the toolbar cannot also clear the small controls within a short
 * drop, it still clears the name and time, and covers a control instead.
 *
 * The opening post is the exception: below it come its name line, its text and its controls,
 * with no row above to cover instead. So its toolbar stays on its top edge, as in Slack
 * (firstRowPlace). Not while focus is in the toolbar or one of its popups is open: then it stays
 * in sight like any other row's.
 */
export function chooseToolbarPlace({
  rowTop,
  rowHeight,
  toolbarHeight,
  edge,
  bottom,
  nameLine,
  keepClear,
  nextHeader,
  held,
  first = false,
  header = null,
}: ToolbarRoom): ToolbarPlace {
  if (rowTop + ABOVE_OVERLAP_PX - toolbarHeight >= edge) return "above";
  if (first && !held) return firstRowPlace({ rowTop, toolbarHeight, edge, header });
  const highest = edge - rowTop + GAP_PX;
  // Only a sliver of the row shows: the toolbar hangs past the row's bottom wherever it goes.
  if (rowHeight - highest < toolbarHeight) {
    const coversNext = nextHeader !== null && highest + toolbarHeight > nextHeader.top - GAP_PX;
    return coversNext && !held ? "hidden" : highest;
  }
  const clearOf = (bands: Band[]): number | null => {
    let top = highest;
    for (const band of [...bands].sort((a, b) => a.top - b.top)) {
      if (top < band.bottom + GAP_PX && top + toolbarHeight > band.top - GAP_PX) {
        top = band.bottom + GAP_PX;
      }
    }
    // Too far from the row's top, out of sight, or over the next row's name line.
    if (top - highest > MAX_DROP_PX) return null;
    if (rowTop + top + toolbarHeight > bottom) return null;
    if (nextHeader !== null && top + toolbarHeight > nextHeader.top - GAP_PX) return null;
    return top;
  };
  const name = nameLine === null ? [] : [nameLine];
  // Past that, the highest place it is, even over what it should keep clear of.
  return clearOf([...name, ...keepClear]) ?? clearOf(name) ?? highest;
}

/**
 * The opening post's toolbar once the room above the post is too short for all of it. When the
 * name line's right side is empty, the toolbar sits there, at the top right of what shows of the
 * post: just under the list's top edge while it fits above the first text line, then with its
 * bottom on the name line's bottom and the list's top edge cutting off the rest, until the name
 * line has scrolled out of sight. It covers the name line's empty side only, never the name, the
 * time, the text or a control. When the name or time runs under the toolbar's span (a narrow
 * panel, a phone), the only place that covers nothing is above the name line: the toolbar stays
 * there while at least half of it shows (a thinner strip is too short to click).
 */
function firstRowPlace({
  rowTop,
  toolbarHeight,
  edge,
  header,
}: Pick<ToolbarRoom, "rowTop" | "toolbarHeight" | "edge"> & {
  header: NameLineRoom | null;
}): ToolbarPlace {
  if (header?.clear) {
    const covered = edge - rowTop;
    if (header.band.bottom <= covered) return "hidden";
    return Math.min(covered + GAP_PX, header.band.bottom - toolbarHeight);
  }
  return rowTop + ABOVE_OVERLAP_PX - edge >= toolbarHeight / 2 ? "above" : "hidden";
}

/**
 * The side the tooltips inside a row open on (its time, "via …", "(edited)", a mention, a label):
 * away from the row's hover toolbar, which shows whenever the pointer is on the row. A tooltip
 * over the toolbar would stand in the pointer's way up there and cover its buttons. The toolbar
 * sits on the row's top edge ("above", or a place that starts above the row's top) or out of
 * sight, so they open below; when it moved down past the name line, they open above, as the
 * name line's must. The name line's own tooltips open by nameLineTip instead.
 */
export function rowTooltipSide(place: ToolbarPlace): "top" | "bottom" {
  return typeof place === "number" && place > 0 ? "top" : "bottom";
}

/** Where a name line's tooltip opens (its time's, "via …"'s, "(edited)"'s). */
export interface TipPlacement {
  side: "top" | "left";
  align: "end";
  /** Pixels between the trigger and the tooltip, when more than the tooltip's 4px. */
  sideOffset?: number;
}

/** About the widest name line tooltip: the time's full date and number (311px measured). */
const TIP_WIDTH_PX = 320;
/** A one-line tooltip's height (27px measured). */
const TIP_HEIGHT_PX = 28;
/** The tooltip's gap from its trigger, and the room it keeps from the window's edge. */
const TIP_OFFSET_PX = 4;
const TIP_EDGE_PX = 8;

/**
 * Where the name line's tooltips open, as in Slack: above the time, never over the message's text
 * (below it) nor over the row's toolbar. A tooltip above ends at the name line's end
 * (align "end"), so it stretches away from the toolbar at the row's right. When it would still
 * reach the toolbar (a narrow panel, where the toolbar's span runs over the time), it opens beside
 * the time instead, on the name's side, its bottom on the time's bottom so it stays off the text
 * below; and where the window leaves no room there either (a phone), it opens above the toolbar.
 */
/** The name line's tooltips before the toolbar is placed: above, ending at the name line's end. */
export const NAME_TIP_ABOVE: TipPlacement = { side: "top", align: "end" };

/** Where the toolbar floats and where the name line's tooltips open, from one measure. */
export interface RowPlacement {
  place: ToolbarPlace;
  tip: TipPlacement;
}

export function placeRow(room: ToolbarRoom): RowPlacement {
  const place = chooseToolbarPlace(room);
  return { place, tip: nameLineTip(place, room) };
}

/** Whether two placements put everything in the same place, so a scroll need not render. */
export function samePlacement(a: RowPlacement | null, b: RowPlacement): boolean {
  return (
    a !== null &&
    a.place === b.place &&
    a.tip.side === b.tip.side &&
    a.tip.sideOffset === b.tip.sideOffset
  );
}

export function nameLineTip(
  place: ToolbarPlace,
  { header = null, toolbarHeight }: Pick<ToolbarRoom, "header" | "toolbarHeight">,
): TipPlacement {
  const above = NAME_TIP_ABOVE;
  if (place === "hidden" || header === null) return above;
  // The toolbar's band and the band a tooltip above the time takes, from the row's top.
  const toolbarTop = place === "above" ? ABOVE_OVERLAP_PX - toolbarHeight : place;
  const tipBottom = header.tipTop - TIP_OFFSET_PX;
  const level = toolbarTop < tipBottom && toolbarTop + toolbarHeight > tipBottom - TIP_HEIGHT_PX;
  // Where the tooltip above ends: at the name line's end, or further right when the window's
  // left edge pushes it over.
  const tipRight = Math.max(header.end, TIP_EDGE_PX + TIP_WIDTH_PX);
  if (!level || header.toolbarLeft >= tipRight + GAP_PX) return above;
  if (header.start - TIP_OFFSET_PX - TIP_EDGE_PX >= TIP_WIDTH_PX)
    return { side: "left", align: "end" };
  return { ...above, sideOffset: header.tipTop - toolbarTop + GAP_PX };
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

/** The row's name line against the toolbar's span (NameLineRoom), or null when it has none. */
function nameLineRoom(header: HTMLElement | null, span: DOMRect, top: number): NameLineRoom | null {
  if (!header) return null;
  const parts = Array.from(header.children, (child) => child.getBoundingClientRect());
  if (parts.length === 0) return null;
  const line = header.getBoundingClientRect();
  const time = header.querySelector("time")?.getBoundingClientRect() ?? line;
  return {
    band: { top: line.top - top, bottom: line.bottom - top },
    // Touching is not covering: the toolbar may begin where the time ends.
    clear: parts.every((part) => part.right <= span.left || part.left >= span.right),
    tipTop: time.top - top,
    start: Math.min(...parts.map((part) => part.left)),
    end: Math.max(...parts.map((part) => part.right)),
    toolbarLeft: span.left,
  };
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
  for (const control of row.querySelectorAll<HTMLElement>(CLEAR_CONTROLS)) {
    const rect = control.getBoundingClientRect();
    if (rect.height > 0 && overlapsAcross(rect, span)) {
      keepClear.push({ top: rect.top - box.top, bottom: rect.bottom - box.top });
    }
  }
  const header = row.querySelector<HTMLElement>("[data-row-header]");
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
      nameLine: headerBand(header, span, box.top),
      keepClear,
      nextHeader,
      held: toolbarHeld(toolbar),
      first: row.hasAttribute(FIRST_ROW_ATTRIBUTE),
      header: nameLineRoom(header, span, box.top),
    },
    port,
    toolbar,
    scrollTop: port.scrollTop,
    listTop: list.top,
  };
}
