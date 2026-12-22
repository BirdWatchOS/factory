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
              const plain = anchorTop - LINKED_GAP_PX;
              // Same rule as the strip: it shows once what is left of the opening would sit under it.
              const covered = plain + CONTEXT_STRIP_PX >= openingBottom;
              return clamp(plain - (covered ? CONTEXT_STRIP_PX : 0));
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
 * page): a linked message just under the context strip, an unread reply a third of the way down,
 * else the end.
 */
export function openingScrollTopWithoutParent(geometry: {
  anchorTop: number | null;
  height: number;
  maxScroll: number;
  linked: boolean;
}): number {
  const { anchorTop, height, maxScroll, linked } = geometry;
  if (anchorTop === null) return maxScroll;
  const top = linked
    ? anchorTop - LINKED_GAP_PX - CONTEXT_STRIP_PX
    : anchorTop - Math.round(height / 3);
  return Math.max(0, Math.min(top, maxScroll));
}
