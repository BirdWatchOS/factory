// Which images the full-screen viewer shows: a tiny zustand store, so any image tile (a message,
// a topic card, a task) opens the one viewer host in the board shell without importing it. The
// viewer's keys and swipes are pure functions here, so tests can check them without a browser.
// After t3code@cba2f06 apps/web/src/components/chat/ExpandedImageDialog.tsx (the preview store
// outside the view, and focus returned to the opener when the viewer closes).
import { create } from "zustand";

import type { FileView } from "./file-urls";

export interface ViewerItem {
  file: FileView;
  /** Who shared it: the message's author actor. */
  author: string;
  /** When it was shared. */
  at: number;
}

export interface ViewerState {
  open: {
    /** The gallery: the images of one message (or of a task's chat), in order. */
    items: ViewerItem[];
    index: number;
    /** The tile that opened the viewer; focus goes back to it on close. */
    opener: FocusTarget | null;
  } | null;
}

/** What focus can return to: an element, or a stand-in in tests. */
export interface FocusTarget {
  readonly isConnected: boolean;
  focus: (options?: FocusOptions) => void;
}

export const useMediaViewer = create<ViewerState>(() => ({ open: null }));

/** Opens the viewer on `items[index]`. */
export function openViewer(
  items: ViewerItem[],
  index: number,
  opener: FocusTarget | null = null,
): void {
  if (items.length === 0) return;
  const at = Math.min(Math.max(0, index), items.length - 1);
  useMediaViewer.setState({ open: { items, index: at, opener } });
}

/**
 * Closes the viewer and puts focus back on the tile that opened it, when it is still there. The
 * viewer passes flushSync as `run`, so the dialog has left the page before focus moves.
 */
export function closeViewer(run: (change: () => void) => void = (change) => change()): void {
  const opener = useMediaViewer.getState().open?.opener ?? null;
  run(() => useMediaViewer.setState({ open: null }));
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}

/** Moves to the previous (-1) or next (1) image, wrapping around at the ends. */
export function stepViewer(direction: -1 | 1): void {
  useMediaViewer.setState((state) => {
    if (!state.open) return state;
    const count = state.open.items.length;
    return { open: { ...state.open, index: (state.open.index + direction + count) % count } };
  });
}

export type ViewerAction = "prev" | "next" | "zoomIn" | "zoomOut" | "fit" | "close";

/** The viewer's keys: ← → move, + or = zoom in, - zoom out, 0 fit, Esc close. */
export function viewerKeyAction(
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">,
): ViewerAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  switch (event.key) {
    case "ArrowLeft":
      return "prev";
    case "ArrowRight":
      return "next";
    case "+":
    case "=":
      return "zoomIn";
    case "-":
    case "_":
      return "zoomOut";
    case "0":
      return "fit";
    case "Escape":
      return "close";
    default:
      return null;
  }
}

/** How far a finger must travel for a swipe, in CSS pixels. */
export const SWIPE_SIDEWAYS = 50;
export const SWIPE_DOWN = 80;

/**
 * A finished touch drag as a viewer action, when the image is not zoomed: left shows the next
 * image, right the previous one, down closes. A zoomed image pans instead.
 */
export function swipeAction(drag: {
  dx: number;
  dy: number;
  zoomed: boolean;
}): ViewerAction | null {
  if (drag.zoomed) return null;
  const { dx, dy } = drag;
  if (Math.abs(dx) >= SWIPE_SIDEWAYS && Math.abs(dx) > Math.abs(dy)) {
    return dx < 0 ? "next" : "prev";
  }
  if (dy >= SWIPE_DOWN && dy > Math.abs(dx)) return "close";
  return null;
}

/** What the viewer's live region says: "Image 3 of 5, chart.png". */
export function viewerAnnouncement(index: number, count: number, name: string): string {
  return count > 1 ? `Image ${index + 1} of ${count}, ${name}` : `Image, ${name}`;
}
