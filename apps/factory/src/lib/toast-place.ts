// Where the app's toasts sit. They stay at the top right on every page, below the top bar. A page
// whose controls fill the space under the top bar (the Tasks page: its toolbar, then the group
// headers with their + buttons and the rows) marks its toolbar here, and while the page is open
// its top toasts sit where they cover no control:
// - in the top bar, between the breadcrumb and the page's buttons, when the gap fits a toast;
// - else below the toolbar (a narrow window, or a wide right panel beside the page).
// They move only when that room changes (the window or the right panel is resized, or the panel
// opens or closes). packages/ui/src/components/toast.tsx reads --toast-top, --toast-right and
// --toast-clear-top.
import { type RefObject, useEffect } from "react";

/** The space between a toast and what it sits beside. */
const GAP_PX = 8;
/** The widest a toast gets (max-w-90 in toast.tsx). */
const TOAST_WIDTH_PX = 360;
/** A toast in the top bar starts this far from the window's top. */
const TOP_BAR_TOP_PX = 4;

/** The CSS value of --toast-clear-top for an element whose bottom edge is at `bottom` px. */
export function toastClearTop(bottom: number): string {
  return `${Math.ceil(bottom) + GAP_PX}px`;
}

/** Where the page's parts are, in window pixels. */
export interface ToastRoom {
  /** The right edge of the breadcrumb's last item. */
  crumbsEnd: number;
  /** The left edge of the page's buttons on the right of the top bar. */
  actionsStart: number;
  /** The window's width. */
  windowWidth: number;
  /** The bottom edge of the page's toolbar. */
  toolbarBottom: number;
}

/** The toast variables to set on the root element; null removes one. */
export type ToastVars = Record<
  "--toast-top" | "--toast-right" | "--toast-clear-top",
  string | null
>;

/**
 * In the top bar, right beside the page's buttons, when the gap after the breadcrumb fits a
 * toast with room to spare on both sides; else below the toolbar.
 */
export function toastPlace(room: ToastRoom): ToastVars {
  const gap = room.actionsStart - room.crumbsEnd;
  if (gap >= TOAST_WIDTH_PX + 2 * GAP_PX) {
    return {
      "--toast-top": `${TOP_BAR_TOP_PX}px`,
      "--toast-right": `${Math.ceil(room.windowWidth - room.actionsStart + GAP_PX)}px`,
      "--toast-clear-top": null,
    };
  }
  return {
    "--toast-top": null,
    "--toast-right": null,
    "--toast-clear-top": toastClearTop(room.toolbarBottom),
  };
}

/**
 * Keeps top toasts clear of the page's controls while `ref`'s element (the page's toolbar) is on
 * the page (toastPlace): measured when it mounts and again when the page, its buttons or the
 * window change size (a header line that loads, a toolbar that wraps, the right panel opening).
 */
export function useToastsBelow(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const page = element.closest("[data-page]");
    const actions = page?.querySelector("[data-page-actions]") ?? null;
    const crumbs = () => page?.querySelector("nav ol > li:last-child") ?? null;
    const place = () => {
      const toolbarBottom = element.getBoundingClientRect().bottom;
      const lastCrumb = crumbs();
      const vars =
        actions && lastCrumb
          ? toastPlace({
              crumbsEnd: lastCrumb.getBoundingClientRect().right,
              actionsStart: actions.getBoundingClientRect().left,
              windowWidth: root.clientWidth,
              toolbarBottom,
            })
          : toastPlace({ crumbsEnd: 0, actionsStart: 0, windowWidth: 0, toolbarBottom });
      for (const [name, value] of Object.entries(vars)) {
        if (value === null) root.style.removeProperty(name);
        else root.style.setProperty(name, value);
      }
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(element);
    if (page) observer?.observe(page);
    if (actions) observer?.observe(actions);
    window.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      for (const name of ["--toast-top", "--toast-right", "--toast-clear-top"]) {
        root.style.removeProperty(name);
      }
    };
  }, [ref]);
}
