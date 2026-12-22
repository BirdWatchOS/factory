// The Undo of one task change: the toast's Undo button, and Mod+Z after changing many tasks at
// once. An Undo runs once, however often it is pressed (a double click, the button and Mod+Z).
// Its press puts the earlier values on the page at once (show). What it sends waits for the
// change to be saved, so a press while the change is still on its way is never refused, and it
// is built from what the server saved, not from what the page expected. A change that was not
// saved has nothing to undo: its own error notice says so.
//
// What an Undo did shows in a notice. A newer notice replaces an older one only when they say
// the same kind of thing: a success replaces a success, and a refusal or an error is replaced
// only by the same words, so a refusal stays until it is read. A replaced notice closes and a
// new one opens, so a screen reader announces it again even when its words repeat. While a
// change toast with Undo shows (holdUndoNotices), notices wait until it closes: a new toast goes
// in front of the stack and hides the Undo button of the toast behind it, which on a touch
// screen cannot be reached until the stack expands.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";

import { errorText } from "~/lib/board";

/** What an Undo did, for its notice. */
export interface UndoNotice {
  type: "success" | "info" | "error";
  title: string;
}

/**
 * What an Undo did: its notice (null: none), and whether the page keeps the earlier values its
 * press showed (false: the Undo was refused, so the page shows the change again).
 */
export interface UndoOutcome {
  notice: UndoNotice | null;
  keep: boolean;
}

/** Every Undo notice's toast id starts with this. */
export const UNDO_NOTICE_ID_PREFIX = "task-undo-";

let noticeCount = 0;
/** The notice showing for each kind of result (noticeKind), by its toast id. */
const shownNotices = new Map<string, string>();
/** The notices waiting for the change toasts with Undo to close, in order. */
const waitingNotices: UndoNotice[] = [];
/** The change toasts with Undo that show now. */
const holds = new Set<object>();

/** Which notices replace each other: every success, else only the same words. */
function noticeKind(notice: UndoNotice): string {
  return notice.type === "success" ? "success" : `${notice.type}:${notice.title}`;
}

function addNotice(notice: UndoNotice): void {
  const kind = noticeKind(notice);
  const earlier = shownNotices.get(kind);
  if (earlier) toastManager.close(earlier);
  noticeCount += 1;
  const id = `${UNDO_NOTICE_ID_PREFIX}${noticeCount}`;
  shownNotices.set(kind, id);
  toastManager.add({
    id,
    type: notice.type,
    title: notice.title,
    onClose: () => {
      if (shownNotices.get(kind) === id) shownNotices.delete(kind);
    },
  });
}

/**
 * Shows what an Undo did, closing an earlier notice of the same kind. While a change toast with
 * Undo shows, the notice waits until the last one closes.
 */
export function showUndoNotice(notice: UndoNotice): void {
  if (holds.size === 0) {
    addNotice(notice);
    return;
  }
  const kind = noticeKind(notice);
  const same = waitingNotices.findIndex((each) => noticeKind(each) === kind);
  if (same !== -1) waitingNotices.splice(same, 1);
  waitingNotices.push(notice);
}

/**
 * A change toast with Undo opens: Undo notices wait until it closes, so they never cover its
 * Undo button. Call the answer when the toast closes.
 */
export function holdUndoNotices(): () => void {
  const hold = {};
  holds.add(hold);
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
    for (const notice of waitingNotices.splice(0)) addNotice(notice);
  };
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

export interface UndoOptions {
  /**
   * Puts the earlier values on the page when the Undo is pressed, and answers how to end that:
   * keep them (true) or put back what they replaced (false).
   */
  show?: () => (keep: boolean) => void;
  /** Shows the Undo's notice. Default: showUndoNotice. */
  notify?: (notice: UndoNotice) => void;
}

/**
 * The Undo of a change whose save is `saved`. `undo` sends it from what the server saved and
 * answers what it did. A failed save leaves nothing to undo and shows nothing here; the earlier
 * values the press showed stay, as the save's own failure put them back.
 */
export function createUndo<Saved>(
  saved: Promise<Saved>,
  undo: (saved: Saved) => Promise<UndoOutcome>,
  { show, notify = showUndoNotice }: UndoOptions = {},
): Undo {
  // The save's own handler shows its error; this copy only waits for it.
  const settled = saved.then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
  let running: Promise<void> | null = null;
  const run = () => {
    running ??= (async () => {
      const end = show?.();
      const save = await settled;
      let outcome: UndoOutcome = { notice: null, keep: true };
      if (save.ok) {
        try {
          outcome = await undo(save.value);
        } catch (error) {
          outcome = { notice: undoFailedNotice(error), keep: false };
        }
      }
      end?.(outcome.keep);
      if (outcome.notice) notify(outcome.notice);
    })();
    return running;
  };
  return { run, started: () => running !== null };
}
