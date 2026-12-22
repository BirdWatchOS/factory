// A list that scrolls under a resting pointer moves its rows under it, and the browser tells the
// row now under the pointer that the pointer entered it, though the pointer never moved. A row
// mounts its hover toolbar on that, and unmounts it from the row that slid away: two renders and
// a toolbar's worth of new elements on every scroll step of a long thread. So a row takes such an
// entry as hover only while the list scrolls. Once the scroll settles, the one row still under
// the pointer gets its toolbar (whenScrollSettles): one row render per scroll, not one per step.
// A tooltip in the list opens nothing on such an entry, as in Slack; it opens once the pointer
// moves (components/list-tooltip.tsx).
//
// Any wheel turn or scroll in the page counts. The wheel event comes first: the browser tells
// the new row the pointer entered it before the list's scroll event, so the scroll event alone
// came too late for a single wheel step.

/** How long after a scroll a pointer event that did not move counts as the list moving. */
export const SCROLL_HOVER_MS = 250;

let scrolledAt = Number.NEGATIVE_INFINITY;

/** Something scrolled, or a wheel turned that may scroll it. */
export function noteListScroll(now: number = performance.now()): void {
  scrolledAt = now;
}

/**
 * Notes a wheel or scroll event of the page. One the page sent itself is no scroll: the thread's
 * catch-up scroll event (thread/scroll-gate.ts), sent after the list stopped, would otherwise
 * move the wait for the toolbar and tooltips on by the gate's settle time.
 */
export function noteScrollEvent(
  event: Pick<Event, "isTrusted">,
  now: number = performance.now(),
): void {
  if (event.isTrusted) noteListScroll(now);
}

if (typeof window !== "undefined") {
  const note = (event: Event) => noteScrollEvent(event);
  // Capture, so a list's own scroll event (which does not bubble) counts too. Passive: never
  // delays the scroll.
  window.addEventListener("wheel", note, { capture: true, passive: true });
  document.addEventListener("scroll", note, { capture: true, passive: true });
}

/**
 * Whether a pointer event on a row came from the list scrolling under a resting pointer: no
 * movement, right after a scroll. A pointer that moved, or one that rests while nothing scrolls
 * (an edit ending under it), still counts.
 */
export function enteredByScroll(
  event: Pick<PointerEvent, "movementX" | "movementY">,
  now: number = performance.now(),
): boolean {
  return now - scrolledAt < SCROLL_HOVER_MS && event.movementX === 0 && event.movementY === 0;
}

interface Waiter {
  run: () => void;
  live: boolean;
}

/** The row that the list scrolled under the pointer last: only one row can be under it. */
let waiter: Waiter | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function arm(now: number): void {
  if (timer !== null) return;
  timer = setTimeout(settle, Math.max(0, scrolledAt + SCROLL_HOVER_MS - now));
}

function settle(): void {
  timer = null;
  const now = performance.now();
  // Still scrolling: wait for the rest of the window after the latest scroll.
  if (now - scrolledAt < SCROLL_HOVER_MS) {
    arm(now);
    return;
  }
  const settled = waiter;
  waiter = null;
  if (!settled) return;
  requestAnimationFrame(() => {
    if (settled.live) settled.run();
  });
}

/**
 * Runs `run` in an animation frame once the list has not scrolled for SCROLL_HOVER_MS. A row the
 * list scrolled under a resting pointer calls it; `run` then checks the row is still hovered. A
 * later call replaces the earlier one. Returns a cancel, for the pointer leaving the row.
 */
export function whenScrollSettles(run: () => void, now: number = performance.now()): () => void {
  if (waiter) waiter.live = false;
  const next: Waiter = { run, live: true };
  waiter = next;
  arm(now);
  return () => {
    next.live = false;
    if (waiter === next) waiter = null;
  };
}
