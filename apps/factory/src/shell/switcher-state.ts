// The quick switcher's open state in the board shell (app-shell.tsx). Pure, so it is tested.
//
// The switcher stays mounted while it closes, for its animation, and Mod+K can open it again
// before that ends. Each opening has its own number, the key of the switcher's content
// (quick-switcher.tsx), so every opening starts with a fresh box, focused, holding only the query
// it was opened with: never the old text of the opening still closing.

export interface SwitcherState {
  open: boolean;
  /** Text in the box when it opens. */
  query: string;
  /** Counts the openings: a new one remounts the switcher's content. */
  opening: number;
}

export const CLOSED_SWITCHER: SwitcherState = { open: false, query: "", opening: 0 };

/** Opens the switcher with `query`, as a new opening, even when it is open or still closing. */
export function openedSwitcher(current: SwitcherState, query = ""): SwitcherState {
  return { open: true, query, opening: current.opening + 1 };
}

/** Mod+K: closes an open switcher, or opens it empty. */
export function toggledSwitcher(current: SwitcherState): SwitcherState {
  return current.open ? closedSwitcher(current) : openedSwitcher(current);
}

/** Closes the switcher; its content stays as it is while it animates out. */
export function closedSwitcher(current: SwitcherState): SwitcherState {
  return current.open ? { ...current, open: false } : current;
}
