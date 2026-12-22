// Spares a long thread's list the scroller's work on every scroll event.
//
// The message scroller (@shadcn/react's message-scroller, through packages/ui) handles each scroll
// of its viewport by measuring the list: the box of every item, to find where the content ends
// (for its "can scroll to the start / end" state), then the box of each item from the top until
// one shows (for its own restore when items are added above). With 600 replies loaded, in the
// middle of the list, that is some 950 box reads per scroll event, in every frame of a scroll.
// Measured on a static page with @shadcn/react 0.3.1's own scroller and 600 plain 100px items in
// headless Chrome (2026-12-22): 5-8 ms per scroll event at the median and 10-16 ms at the 90th
// percentile without the gate; with it, no box reads and 0.1 ms, and one catch-up of about 1,000
// reads after the scrolling stops. The scroller's other per-frame work, its animation frame
// callback that reads the list's box for the items on screen, is not changed by the gate.
//
// What it learns there changes only near the list's ends: its start and end state flip within its
// scroll edge threshold of them, and the restore it measures for is off in the thread
// (preserveScrollOnPrepend={false}; keep-on-prepend.tsx does that job). Its list of the items on
// screen comes from its IntersectionObserver, not from the scroll. So the gate lets a scroll event
// through to the scroller only when it can change something there:
// - the list is within the threshold plus EDGE_MARGIN_PX of its start or its end, or its start or
//   end state (worked out from scrollTop, scrollHeight and clientHeight alone) differs from the
//   last one let through;
// - the scroller's spacer shows (after a jump to a reply near the end), which those three values
//   do not account for;
// - a popup is open: Floating UI repositions an open tooltip, menu or anchored toast on its
//   anchor's scrolling ancestors' scroll events. So none is held back while a popup's portal is
//   in the body (popupOpen, below), or while an anchored toast (the "Copied" of a message's or a
//   file's Copy link) shows: the toast portals are always mounted, before the app, so they count
//   only then. A code block's Copy shows a check mark on its button instead, which needs none.
// Every other scroll event stops at the viewport (a capture listener on it runs before the
// viewport's other listeners). SETTLE_MS after the last one held back, one scroll event goes
// through, so the scroller ends up as if it had seen them all. `onScroll` hears every scroll.

/** How far past the scroller's edge threshold every scroll event still goes through. */
export const EDGE_MARGIN_PX = 64;
/** How long after the last scroll event held back the scroller hears one. */
export const SETTLE_MS = 120;

/** A child element of the body: the app, a popup's portal, a script. */
interface BodyChild {
  readonly tagName: string;
  contains(other: unknown): boolean;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelector(selectors: string): unknown;
}

/** The parts of the list's viewport the gate reads: three numbers, its document, its spacer. */
export interface GatedViewport extends EventTarget {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly ownerDocument: { readonly body: { readonly children: ArrayLike<BodyChild> } | null };
  querySelector(selectors: string): { readonly hidden: boolean } | null;
}

/** What Base UI puts on each portal it adds to the body. */
export const PORTAL_ATTRIBUTE = "data-base-ui-portal";
/** The positioner the anchored toasts' portal holds for each anchored toast showing. */
export const TOAST_POSITIONER = '[data-slot="toast-positioner"]';
/** Elements in the body that are never a popup. */
const NO_POPUP = new Set(["SCRIPT", "TEMPLATE", "STYLE", "LINK", "NEXT-ROUTE-ANNOUNCER"]);

export interface ScrollGateOptions {
  /** The scroller's scrollEdgeThreshold. */
  threshold: number;
  /** Runs on every scroll of the list, held back or not. */
  onScroll: () => void;
  /** For tests: timers. */
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

interface EdgeState {
  start: boolean;
  end: boolean;
}

/** The scroller's start and end state, from the three numbers alone. */
function edgeState(port: GatedViewport, threshold: number): EdgeState & { near: boolean } {
  const top = port.scrollTop;
  const below = port.scrollHeight - top - port.clientHeight;
  const near = Math.min(top, below) <= threshold + EDGE_MARGIN_PX;
  return { start: top > threshold, end: below > threshold, near };
}

/**
 * Whether a popup may be anchored in the list, so the list's scroll must reach its positioner:
 * - a Base UI portal in the body: a tooltip's, menu's or popover's mounts only while it shows.
 *   The two toast portals are always mounted: the corner toasts' never counts, the anchored
 *   toasts' only while it holds a positioner;
 * - any other element after the app, scripts and Next.js's route announcer aside (a portal of
 *   another library).
 * The body has a handful of children, so this costs next to nothing per scroll event.
 */
function popupOpen(port: GatedViewport): boolean {
  const children = port.ownerDocument.body?.children;
  if (!children) return false;
  let afterApp = false;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!child) continue;
    if (child.contains(port)) {
      afterApp = true;
      continue;
    }
    if (child.hasAttribute(PORTAL_ATTRIBUTE)) {
      const slot = child.getAttribute("data-slot");
      if (slot === "toast-portal") continue;
      if (slot !== "toast-portal-anchored") return true;
      if (child.querySelector(TOAST_POSITIONER) !== null) return true;
      continue;
    }
    if (afterApp && !NO_POPUP.has(child.tagName)) return true;
  }
  return false;
}

/**
 * Holds back from the scroller the scroll events of `port` that cannot change what it tracks
 * (see above). Call it once the viewport is mounted; returns the cleanup.
 */
export function gateScrollerSync(port: GatedViewport, options: ScrollGateOptions): () => void {
  const { threshold, onScroll } = options;
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer =
    options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const spacer = port.querySelector("[data-message-scroller-spacer]");
  let passed: EdgeState | null = null;
  let timer: unknown = null;
  // The settle event the gate sends itself goes through, and is no scroll of its own.
  const own = new WeakSet<Event>();

  const settle = () => {
    timer = null;
    const event = new Event("scroll");
    own.add(event);
    port.dispatchEvent(event);
  };

  const onEvent = (event: Event) => {
    if (event.target !== port) return;
    if (own.has(event)) {
      const state = edgeState(port, threshold);
      passed = { start: state.start, end: state.end };
      return;
    }
    onScroll();
    const state = edgeState(port, threshold);
    const changed = passed === null || passed.start !== state.start || passed.end !== state.end;
    if (state.near || changed || (spacer !== null && !spacer.hidden) || popupOpen(port)) {
      passed = { start: state.start, end: state.end };
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      return;
    }
    event.stopImmediatePropagation();
    if (timer !== null) clearTimer(timer);
    timer = setTimer(settle, SETTLE_MS);
  };

  port.addEventListener("scroll", onEvent, { capture: true, passive: true });
  return () => {
    port.removeEventListener("scroll", onEvent, { capture: true });
    if (timer !== null) clearTimer(timer);
  };
}
