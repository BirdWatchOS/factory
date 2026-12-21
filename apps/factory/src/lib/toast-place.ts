// Where the app's toasts sit. They stay at the top right on every page, below the top bar, and
// never move while they show. A page whose toolbar sits right under the top bar (the Tasks
// page's Filter and Display buttons) marks the toolbar here, and top toasts sit below it while
// the page is open (--toast-clear-top in packages/ui/src/components/toast.tsx).
import { type RefObject, useEffect } from "react";

/** The space between the marked element's bottom edge and the toasts. */
const GAP_PX = 8;

/** The CSS value of --toast-clear-top for an element whose bottom edge is at `bottom` px. */
export function toastClearTop(bottom: number): string {
  return `${Math.ceil(bottom) + GAP_PX}px`;
}

/**
 * Keeps top toasts below `ref`'s element while it is on the page: measured when it mounts and
 * again when its size or the window's changes (a header line that loads, a toolbar that wraps).
 */
export function useToastsBelow(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const place = () =>
      root.style.setProperty(
        "--toast-clear-top",
        toastClearTop(element.getBoundingClientRect().bottom),
      );
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(element);
    window.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      root.style.removeProperty("--toast-clear-top");
    };
  }, [ref]);
}
