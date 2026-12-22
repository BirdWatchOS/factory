// Spares a long thread's list the scroller's work on every scroll event.
//
// The message scroller (@shadcn/react's message-scroller, through packages/ui) handles each scroll
// of its viewport by measuring the list: the box of every item, to find where the content ends
// (for its "can scroll to the start / end" state), then the box of each item from the top until
// one shows (for its own restore when items are added above). With 600 replies loaded that is
// some 1,200 box reads per scroll event, 5-20 ms in Chrome, in every frame of a scroll.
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
// - a popup is open: Floating UI repositions an open tooltip or menu on its anchor's scrolling
//   ancestors' scroll events, so none is held back while a portal sits after the app.
// Every other scroll event stops at the viewport (a capture listener on it runs before the
// viewport's other listeners). SETTLE_MS after the last one held back, one scroll event goes
// through, so the scroller ends up as if it had seen them all. `onScroll` hears every scroll.

/** How far past the scroller's edge threshold every scroll event still goes through. */
export const EDGE_MARGIN_PX = 64;
/** How long after the last scroll event held back the scroller hears one. */
export const SETTLE_MS = 120;

/** Something that may hold the viewport: the body's last element. */
interface Holder {
  contains(other: unknown): boolean;
}

/** The parts of the list's viewport the gate reads: three numbers, its document, its spacer. */
export interface GatedViewport extends EventTarget {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly ownerDocument: { readonly body: { readonly lastElementChild: Holder | null } | null };
  querySelector(selectors: string): { readonly hidden: boolean } | null;
}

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

/** A popup's portal sits after the app in the body: the list's scroll must reach its positioner. */
function popupOpen(port: GatedViewport): boolean {
  const last = port.ownerDocument.body?.lastElementChild ?? null;
  return last !== null && !last.contains(port);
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
