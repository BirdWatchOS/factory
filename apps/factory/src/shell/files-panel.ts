// The Files list's place in the right panel, as pure state changes the shell applies (and the
// tests check). The open thread lives in the address (?thread= or ?task=) and wins over the
// list. "Open in thread" remembers the list (`back`) for the thread it opens: closing that thread
// by its Back button, or by the browser's Back, shows the list again with its filters, scroll and
// focus (they live in features/files/files-list-store.ts). The list stays remembered for that
// thread, so the browser's Back and Forward move between the two, each thread with its Back
// button. Opening any other thread, opening the list from a button, or closing the panel,
// forgets it.
import type { FilesScope } from "./shell-context";

export interface FilesPanel {
  /** The Files list's scope while it shows (or would show, under an open thread). */
  files: FilesScope | null;
  /** The list to go back to, and the thread Open in thread opened from it. */
  back: { scope: FilesScope; thread: number } | null;
}

export const NO_FILES_PANEL: FilesPanel = { files: null, back: null };

/** A stable key for a scope: "channel:eng/db", "task:12" or "all". */
export function filesScopeKey(scope: FilesScope): string {
  if (scope === "all") return "all";
  return "channel" in scope ? `channel:${scope.channel}` : `task:${scope.task}`;
}

/**
 * The Files list after the open thread changed from `before` to `after` (null: none). A newly
 * opened thread replaces the list (it keeps `back` only when it is the thread the list opened);
 * closing the thread the list opened shows the list again, still remembered for that thread.
 */
export function afterThreadChange(
  state: FilesPanel,
  before: number | null,
  after: number | null,
): FilesPanel {
  if (before === after) return state;
  if (after !== null) {
    return { files: null, back: state.back?.thread === after ? state.back : null };
  }
  if (state.back !== null && state.back.thread === before) {
    return { files: state.back.scope, back: state.back };
  }
  return state;
}

/** Open in thread: the list stays remembered for the thread it opens. */
export function openedFromFiles(state: FilesPanel, thread: number): FilesPanel {
  return state.files === null
    ? state
    : { files: state.files, back: { scope: state.files, thread } };
}
