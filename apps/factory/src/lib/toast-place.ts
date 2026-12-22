// Where the app's toasts sit. They stay at the top right on every page, below the top bar. A page
// whose controls fill the space under the top bar (the Tasks page: its toolbar, then the group
// headers with their + buttons and the rows) marks its toolbar here, and while the page is open
// its toasts sit where they cover none of its controls:
// - in the top bar, between the breadcrumb and the page's buttons, when that gap fits a toast;
// - else at the bottom right of the page, left of an inline right panel, over the ends of the
//   lowest rows, which scroll;
// - else (a phone) at the bottom of the window.
// A right panel that is a sheet over the page covers the page, so then both spots end at the
// sheet's left edge, and the bottom one may also cover the dimmed sidebar.
// They move only when that room changes: the window, the page or its buttons are resized (an
// inline panel opens, closes or is dragged), or a sheet opens or closes.
// packages/ui/src/components/toast.tsx reads --toast-top and --toast-right; useToastCorner gives
// the toasts' corner to the ToastProvider (app/providers.tsx).
import type { ToastPosition } from "@birdwatch/factory-ui/src/components/toast";
import { type RefObject, useEffect, useSyncExternalStore } from "react";

/** The space between a toast in the top bar and what it sits beside. */
const GAP_PX = 8;
/** The space between a toast at the bottom and the page's right edge or the panel's left edge. */
const EDGE_PX = 16;
/** The widest a toast gets (max-w-90 in toast.tsx). */
const TOAST_WIDTH_PX = 360;
/** A toast in the top bar starts this far from the window's top. */
const TOP_BAR_TOP_PX = 4;

/** The corners the toasts use: top right on every page, bottom right where the top has no room. */
export type ToastCorner = Extract<ToastPosition, "top-right" | "bottom-right">;

/** Where the page's parts are, in window pixels. */
export interface ToastRoom {
  /** The right edge of the breadcrumb's last item, or null when the top bar shows none. */
  crumbsEnd: number | null;
  /** The left edge of the page's buttons on the right of the top bar, or null without them. */
  actionsStart: number | null;
  /** The page's left and right edges (an inline right panel starts at its right edge). */
  pageLeft: number;
  pageRight: number;
  /** The left edge of the right panel when it is a sheet over the page, else null. */
  sheetLeft: number | null;
  /** The window's width. */
  windowWidth: number;
}

/** Where the toasts go: their corner, and the values of --toast-top and --toast-right (null: none). */
export interface ToastSpot {
  corner: ToastCorner;
  top: string | null;
  right: string | null;
}

/**
 * In the top bar, right beside the page's buttons (or the sheet's left edge), when the gap after
 * the breadcrumb fits a toast with room to spare on both sides; else at the bottom right of the
 * part of the page nothing covers, when a toast fits there; else at the bottom of the window.
 */
export function toastPlace(room: ToastRoom): ToastSpot {
  const sheetLeft = room.sheetLeft ?? Number.POSITIVE_INFINITY;
  if (room.crumbsEnd !== null && room.actionsStart !== null) {
    const end = Math.min(room.actionsStart, sheetLeft);
    if (end - room.crumbsEnd >= TOAST_WIDTH_PX + 2 * GAP_PX) {
      return {
        corner: "top-right",
        top: `${TOP_BAR_TOP_PX}px`,
        right: `${Math.ceil(room.windowWidth - end + GAP_PX)}px`,
      };
    }
  }
  // Under a sheet the sidebar is dimmed too, so the free part starts at the window's left edge.
  const left = room.sheetLeft === null ? room.pageLeft : 0;
  const right = Math.min(room.pageRight, sheetLeft);
  const fits = right - left >= TOAST_WIDTH_PX + 2 * EDGE_PX;
  // A page that reaches the window's right edge keeps the toasts' own inset there.
  const atWindowEdge = right >= room.windowWidth - 1;
  return {
    corner: "bottom-right",
    top: null,
    right: fits && !atWindowEdge ? `${Math.ceil(room.windowWidth - right + EDGE_PX)}px` : null,
  };
}

let corner: ToastCorner = "top-right";
const cornerListeners = new Set<() => void>();

function setToastCorner(next: ToastCorner): void {
  if (next === corner) return;
  corner = next;
  for (const listener of cornerListeners) listener();
}

function subscribeCorner(listener: () => void): () => void {
  cornerListeners.add(listener);
  return () => cornerListeners.delete(listener);
}

/** The toasts' corner: top right, or bottom right while a page's top has no room (toastPlace). */
export function useToastCorner(): ToastCorner {
  return useSyncExternalStore(
    subscribeCorner,
    () => corner,
    () => "top-right",
  );
}

/** The right panel when it is a sheet over the page (shell/right-panel.tsx). */
const PANEL_SHEET = '[data-panel-placement="sheet"]';

/** The left edge of the header's controls: the status when it shows, else the actions. */
function actionsStart(status: Element | null, actions: Element | null): number | null {
  const shown = status?.getBoundingClientRect();
  if (shown && shown.width > 0) return shown.left;
  return actions ? actions.getBoundingClientRect().left : null;
}

/**
 * Keeps the toasts clear of the page's controls while `ref`'s element (the page's toolbar) is on
 * the page (toastPlace): measured when it mounts and again when the page, its buttons or the
 * window change size (a header line that loads, a toolbar that wraps, an inline panel), and when
 * the right panel opens or closes as a sheet (its portal comes and goes under the body).
 */
export function useToastPlace(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const page = element.closest("[data-page]") ?? element;
    const actions = page.querySelector("[data-page-actions]");
    // The uploads' status sits before the actions while it shows.
    const status = page.querySelector("[data-page-status]");
    const place = () => {
      const lastCrumb = page.querySelector("nav ol > li:last-child");
      const sheet = document.querySelector<HTMLElement>(PANEL_SHEET);
      const windowWidth = root.clientWidth;
      const pageBox = page.getBoundingClientRect();
      const spot = toastPlace({
        crumbsEnd: lastCrumb ? lastCrumb.getBoundingClientRect().right : null,
        actionsStart: actionsStart(status, actions),
        pageLeft: pageBox.left,
        pageRight: pageBox.right,
        // The sheet sits at the window's right edge. Its width, unlike its box, does not move
        // while it slides in or out.
        sheetLeft: sheet ? windowWidth - sheet.offsetWidth : null,
        windowWidth,
      });
      setToastCorner(spot.corner);
      for (const [name, value] of [
        ["--toast-top", spot.top],
        ["--toast-right", spot.right],
      ] as const) {
        if (value === null) root.style.removeProperty(name);
        else root.style.setProperty(name, value);
      }
    };
    place();
    let frame = 0;
    const placeSoon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    resizes?.observe(element);
    resizes?.observe(page);
    if (actions) resizes?.observe(actions);
    if (status) resizes?.observe(status);
    // Popups (the sheet, menus, toasts) each add a portal of their own right under the body.
    const portals =
      typeof MutationObserver === "undefined" ? null : new MutationObserver(placeSoon);
    portals?.observe(document.body, { childList: true });
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(frame);
      resizes?.disconnect();
      portals?.disconnect();
      window.removeEventListener("resize", place);
      setToastCorner("top-right");
      root.style.removeProperty("--toast-top");
      root.style.removeProperty("--toast-right");
    };
  }, [ref]);
}
