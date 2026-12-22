// The Undo of one task change: the toast's Undo button, and Mod+Z after changing many tasks at
// once. An Undo runs once, however often it is pressed (a double click, the button and Mod+Z).
// It waits for the change to be saved before it sends anything, so a press while the change is
// still on its way is never refused, and it is built from what the server saved, not from what
// the page expected. A change that was not saved has nothing to undo: its own error notice says
// so. What the Undo did shows in one shared notice (UNDO_NOTICE_ID), so Undos in a row replace
// that notice instead of stacking copies of it.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";

import { errorText } from "~/lib/board";

/** What an Undo did, for its notice. */
export interface UndoNotice {
  type: "success" | "info" | "error";
  title: string;
}

/** The one notice every Undo's result shows in: a newer one replaces it. */
export const UNDO_NOTICE_ID = "task-undo-result";

/** Shows what an Undo did, replacing the notice of an earlier Undo if it still shows. */
export function showUndoNotice(notice: UndoNotice): void {
  toastManager.add({ id: UNDO_NOTICE_ID, type: notice.type, title: notice.title });
}

/** The notice when an Undo failed in a way the server did not explain. */
export function undoFailedNotice(error: unknown): UndoNotice {
  return { type: "error", title: `Couldn't undo: ${errorText(error)}` };
}

export interface Undo {
  /** Runs the Undo, once: later calls answer the first run. */
  run: () => Promise<void>;
  /** Whether the Undo has been pressed. */
  started: () => boolean;
}

/**
 * The Undo of a change whose save is `saved`. `undo` sends it from what the server saved and
 * answers its notice (null: none). A failed save leaves nothing to undo and shows nothing here.
 */
export function createUndo<Saved>(
  saved: Promise<Saved>,
  undo: (saved: Saved) => Promise<UndoNotice | null>,
  notify: (notice: UndoNotice) => void = showUndoNotice,
): Undo {
  // The save's own handler shows its error; this copy only waits for it.
  const settled = saved.then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
  let running: Promise<void> | null = null;
  const run = () => {
    running ??= (async () => {
      const save = await settled;
      if (!save.ok) return;
      let notice: UndoNotice | null;
      try {
        notice = await undo(save.value);
      } catch (error) {
        notice = undoFailedNotice(error);
      }
      if (notice) notify(notice);
    })();
    return running;
  };
  return { run, started: () => running !== null };
}
