// A list that scrolls under a resting pointer moves its rows under it, and the browser tells the
// row now under the pointer that the pointer entered it, though the pointer never moved. A row
// mounts its hover toolbar on that, and unmounts it from the row that slid away: two renders and
// a toolbar's worth of new elements on every scroll step of a long thread. So a row takes such an
// entry as hover only: its toolbar waits until the pointer moves.

/** How long after a scroll a pointer event that did not move counts as the list moving. */
export const SCROLL_HOVER_MS = 250;

let scrolledAt = Number.NEGATIVE_INFINITY;

/** A list of message rows scrolled (its scroll event). */
export function noteListScroll(now: number = performance.now()): void {
  scrolledAt = now;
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
