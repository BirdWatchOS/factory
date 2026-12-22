// Opening offsets leave the parent author a little room under the panel header.
import { CONTEXT_STRIP_PX } from "./label-nudge";

const LINKED_GAP_PX = 12;

export interface OpeningGeometry {
  parentTop: number;
  /** The author line's bottom, or the whole details block's bottom for a task. */
  parentEnd: number;
  /** The opening post's bottom, the same edge the context strip uses. */
  openingBottom: number;
  anchorTop: number | null;
  anchorBottom: number | null;
  /** The newest reply's bottom, so keeping the opening never conceals later replies. */
  latestBottom: number;
  /** Keep the newest reply above the viewport's bottom mask. */
  bottomInset?: number;
  height: number;
  maxScroll: number;
  linked: boolean;
  task?: boolean;
}

/**
 * Where a linked message (a search result, a link to a reply) puts the list: the message in the
 * middle of what shows under `covered`, as Slack's jump does. One taller than that starts 12px
 * under `covered` instead, so its first line shows.
 */
function linkedTop(anchorTop: number, size: number, shown: number, covered: number): number {
  const room = shown - covered;
  if (size >= room - 2 * LINKED_GAP_PX) return anchorTop - LINKED_GAP_PX - covered;
  return anchorTop - covered - Math.round((room - size) / 2);
}

export function openingScrollTop(geometry: OpeningGeometry): number {
  const {
    parentTop,
    parentEnd,
    openingBottom,
    anchorTop,
    anchorBottom,
    latestBottom,
    bottomInset = 0,
    height,
    maxScroll,
    linked,
    task = false,
  } = geometry;
  const clamp = (top: number) => Math.max(0, Math.min(top, maxScroll));
  if (linked && anchorTop === parentTop) return 0;
  const parentPosition = clamp(parentTop - 24);
  const latestFits = latestBottom <= parentPosition + height - bottomInset;
  let top =
    anchorTop === null
      ? maxScroll
      : !linked && anchorBottom !== null && anchorBottom <= parentPosition + height && latestFits
        ? parentPosition
        : linked
          ? (() => {
              const size = anchorBottom === null ? 0 : anchorBottom - anchorTop;
              const plain = linkedTop(anchorTop, size, height - bottomInset, 0);
              // Same rule as the strip: it shows once what is left of the opening would sit under it.
              const covered = plain + CONTEXT_STRIP_PX >= openingBottom;
              return clamp(
                covered
                  ? linkedTop(anchorTop, size, height - bottomInset, CONTEXT_STRIP_PX)
                  : plain,
              );
            })()
          : clamp(anchorTop - Math.round(height / 3));
  // A parent near the top edge either stays fully visible or leaves its entire author above it.
  if (top > parentTop - 24 && top < parentEnd) {
    top =
      (anchorBottom === null || anchorBottom <= parentPosition + height) && latestFits
        ? parentPosition
        : clamp(parentEnd);
    // A task panel never stops inside its details with no context strip above them: past the
    // strip's reach (it covers what is left of the details), keep the brief whole instead.
    if (task && top < parentEnd && top + CONTEXT_STRIP_PX < openingBottom) top = parentPosition;
  }
  return top;
}

/**
 * Where a thread opens while its opening post is not loaded (a long thread, opened past its first
 * page): a linked message in the middle of what shows under the context strip, an unread reply a
 * third of the way down, else the end.
 */
export function openingScrollTopWithoutParent(geometry: {
  anchorTop: number | null;
  /** The linked message's height. */
  anchorHeight?: number;
  height: number;
  /** Keep the message above the viewport's bottom mask. */
  bottomInset?: number;
  maxScroll: number;
  linked: boolean;
}): number {
  const { anchorTop, anchorHeight = 0, height, bottomInset = 0, maxScroll, linked } = geometry;
  if (anchorTop === null) return maxScroll;
  const top = linked
    ? linkedTop(anchorTop, anchorHeight, height - bottomInset, CONTEXT_STRIP_PX)
    : anchorTop - Math.round(height / 3);
  return Math.max(0, Math.min(top, maxScroll));
}
