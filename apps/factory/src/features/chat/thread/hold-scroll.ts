// The thread's Opening post strip is pinned (sticky) inside the list. When Tab moves focus onto one
// of its buttons, the browser may scroll the list to "reveal" it, though it is in view: the list
// jumped up, the strip unmounted and focus went with it (seen at 375 px, after the strip's negative
// scroll margin had fixed it at 1280). So keyboard focus onto the strip holds the list where it is
// through the browser's scroll, which comes in the same frame. The scroll event is heard in the
// capture phase, before the list's own scroll listeners, so none of them sees the jump.

/** How long a hold waits for the browser's scroll when no frame comes (a hidden tab). */
export const HOLD_MS = 100;

/**
 * Keeps `scroller` at its scroll position through the next scroll in this frame. A user's own
 * scroll comes later, and is left alone.
 */
export function holdScrollOnce(scroller: HTMLElement): void {
  const top = scroller.scrollTop;
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    scroller.removeEventListener("scroll", onScroll, { capture: true });
  };
  const onScroll = () => {
    if (scroller.scrollTop !== top) scroller.scrollTop = top;
    end();
  };
  scroller.addEventListener("scroll", onScroll, { capture: true });
  // Scroll events run before animation frame callbacks in a frame, so this ends the hold after
  // the browser's scroll, if any, and before anything the user does next.
  const frame = requestAnimationFrame(end);
  const timer = setTimeout(end, HOLD_MS);
}

/** Whether focus that moved onto `target` came from the keyboard (it shows a focus ring). */
export function keyboardFocus(target: EventTarget | null): boolean {
  const element = target as Partial<Element> | null;
  return typeof element?.matches === "function" && element.matches(":focus-visible");
}
