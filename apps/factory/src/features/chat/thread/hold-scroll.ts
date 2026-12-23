// The thread's Opening post strip is pinned (sticky) inside the list. When Tab moves focus onto one
// of its buttons, the browser may scroll the list to "reveal" it, though it is in view: the list
// jumped up, the strip unmounted and focus went with it. The strip's negative scroll margin stops
// that on most screens, not on every one (seen at 375 px). The browser scrolls before the focus
// event runs, so the thread notes where its list was when Tab went down, and when focus lands on
// the strip in that same key press, puts the list back. Both happen before the next frame, so
// nothing paints the jump and the list's scroll listeners see no change.

/** How long after Tab went down focus may land on the strip and still count as that key press. */
export const TAB_MS = 100;

export type TabMark = { readonly top: number; readonly at: number };

/** Where the list was when a key went down, if the key is Tab (or Shift+Tab). */
export function markTab(key: string, scroller: HTMLElement | null, now: number): TabMark | null {
  return key === "Tab" && scroller ? { top: scroller.scrollTop, at: now } : null;
}

/** Puts the list back where Tab found it, if the browser moved it. Says whether it did. */
export function restoreAfterTab(
  mark: TabMark | null,
  scroller: HTMLElement | null,
  now: number,
): boolean {
  if (!mark || !scroller || now - mark.at > TAB_MS || scroller.scrollTop === mark.top) return false;
  scroller.scrollTop = mark.top;
  return true;
}
