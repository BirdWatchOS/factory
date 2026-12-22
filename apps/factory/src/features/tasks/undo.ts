// The Undo of a task change: the change notice's Undo button, and Mod+Z while that notice shows
// (or, for many tasks, while the change is still being saved), for a change to one task or to
// many, as in Linear. An Undo runs once, however often it is pressed (a double click, the button
// and Mod+Z). Its press puts the earlier values on the page at once (show). What it sends waits
// for the change to be saved, so a press while the change is still on its way is never refused,
// and it is built from what the server saved, not from what the page expected. A change that was
// not saved has nothing to undo: its own error notice says so.
//
// One change notice shows at a time (startTaskChange): a newer change closes the older one's
// notice, and its Undo goes with it, so Mod+Z and the Undo on screen always mean the same change.
//
// What an Undo did shows in a notice. A newer notice replaces an older one only when they say
// the same kind of thing: a success replaces a success, and a refusal or an error is replaced
// only by the same words, so a refusal stays until it is read. A replaced notice closes and a
// new one opens, so a screen reader announces it again even when its words repeat. While a
// change notice with Undo shows (holdUndoNotices), notices wait until it closes: a new toast goes
// in front of the stack and hides the Undo button of the toast behind it, which on a touch
// screen cannot be reached until the stack expands.
//
// Pressing Undo closes the change notice at once, and a notice says the Undo is on its way
// ("Undoing #12…") in its place, so there is never a moment with no notice. Its result replaces
// it once the Undo answered (it waits for the change to be saved, then sends), but never before
// it has shown for UNDO_NOTICE_MIN_MS: a notice that flashes by is not read. When the change was
// not saved, the notice closes as soon as that is known: the save's error notice says why.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { useHotkeys } from "react-hotkeys-hook";

import { errorText } from "~/lib/board";

import { taskKeysBusy } from "./task-keys";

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
/** The "Undoing #12…" notices that show now, by toast id. */
const pendingNotices = new Set<string>();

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
  // An Undo still on its way gives up its notice too; its result waits like the rest.
  for (const id of pendingNotices) toastManager.close(id);
  pendingNotices.clear();
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
    for (const notice of waitingNotices.splice(0)) addNotice(notice);
  };
}

/** The shortest time the "Undoing #12…" notice shows before the Undo's result replaces it. */
export const UNDO_NOTICE_MIN_MS = 300;

/** The "Undoing #12…" notice: wait until it has shown long enough, then close it. */
interface PendingNotice {
  /** Answers once the notice has shown for UNDO_NOTICE_MIN_MS, or at once when it is gone. */
  shown: () => Promise<void>;
  close: () => void;
}

const NO_PENDING_NOTICE: PendingNotice = { shown: async () => {}, close: () => {} };

/**
 * Says an Undo is on its way ("Undoing #12…"), unless a change toast with Undo shows (it would
 * cover its Undo button); a change toast that opens later closes it.
 */
function showPendingNotice(title: string): PendingNotice {
  if (holds.size > 0) return NO_PENDING_NOTICE;
  noticeCount += 1;
  const id = `${UNDO_NOTICE_ID_PREFIX}${noticeCount}`;
  pendingNotices.add(id);
  toastManager.add({ id, type: "loading", title, timeout: 0 });
  const until = Date.now() + UNDO_NOTICE_MIN_MS;
  return {
    shown: async () => {
      const left = until - Date.now();
      if (left > 0 && pendingNotices.has(id)) {
        await new Promise((resolve) => setTimeout(resolve, left));
      }
    },
    close: () => {
      if (pendingNotices.delete(id)) toastManager.close(id);
    },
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
  /** What the notice says while the Undo is on its way ("Undoing #12…"). None: no such notice. */
  pending?: string;
}

/**
 * The Undo of a change whose save is `saved`. `undo` sends it from what the server saved and
 * answers what it did. A failed save leaves nothing to undo and shows nothing here; the earlier
 * values the press showed stay, as the save's own failure put them back.
 */
export function createUndo<Saved>(
  saved: Promise<Saved>,
  undo: (saved: Saved) => Promise<UndoOutcome>,
  { show, notify = showUndoNotice, pending }: UndoOptions = {},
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
      const notice = pending === undefined ? NO_PENDING_NOTICE : showPendingNotice(pending);
      const save = await settled;
      if (!save.ok) {
        // Nothing was saved, so nothing is undone: "Undoing…" goes at once, and the save's own
        // error notice says what happened.
        notice.close();
        end?.(true);
        return;
      }
      let outcome: UndoOutcome;
      try {
        outcome = await undo(save.value);
      } catch (error) {
        outcome = { notice: undoFailedNotice(error), keep: false };
      }
      // The page shows the outcome at once; the notice waits until "Undoing…" could be read.
      end?.(outcome.keep);
      await notice.shown();
      notice.close();
      if (outcome.notice) notify(outcome.notice);
    })();
    return running;
  };
  return { run, started: () => running !== null };
}

// ---------- the change notice and Mod+Z ----------

/** How long a change notice with Undo shows. */
export const CHANGE_NOTICE_MS = 5000;

/** How an Undo was asked for: Mod+Z, or the notice's Undo button. */
export type UndoBy = "key" | "button";

/** What the notice of one task change can do. */
export interface TaskChangeNotice {
  /**
   * Shows the change's notice with its Undo button, for CHANGE_NOTICE_MS. Does nothing once the
   * change has ended (undone, or replaced by a newer change).
   */
  show: (notice: { type: "success" | "info"; title: string }) => void;
  /** Ends the change: its notice closes, and Mod+Z no longer undoes it. */
  end: () => void;
}

/** The change whose Undo Mod+Z runs, and that the change notice on screen belongs to. */
let latestChange: { key: () => void; replace: () => void } | null = null;

/**
 * A task change is made (to one task or to many): the earlier change's notice closes with its
 * Undo, and Mod+Z runs `undo` from now, until the change's notice closes or a newer change
 * replaces it. `undo` gets how it was asked for and what had focus before: the element focused
 * before the press on Undo (a press focuses the button, or, in Safari, nothing), or what has
 * focus at Mod+Z.
 */
export function startTaskChange(
  undo: (by: UndoBy, before: Element | null) => void,
): TaskChangeNotice {
  latestChange?.replace();
  let toastId: string | null = null;
  let release: (() => void) | null = null;
  let ended = false;
  // A newer change took its place: its Undo button, still fading out, does nothing.
  let replaced = false;
  let focusedBefore: Element | null = null;
  const end = () => {
    if (latestChange === change) latestChange = null;
    if (ended) return;
    ended = true;
    if (toastId) toastManager.close(toastId);
    release?.();
    release = null;
  };
  const run = (by: UndoBy, before: Element | null) => {
    end();
    undo(by, before);
  };
  const change = {
    key: () => run("key", typeof document === "undefined" ? null : document.activeElement),
    replace: () => {
      replaced = true;
      end();
    },
  };
  latestChange = change;
  return {
    show: ({ type, title }) => {
      if (ended) return;
      release = holdUndoNotices();
      toastId = toastManager.add({
        type,
        title,
        timeout: CHANGE_NOTICE_MS,
        actionProps: {
          children: "Undo",
          onPointerDown: () => {
            focusedBefore = document.activeElement;
          },
          onFocus: (event) => {
            focusedBefore ??= event.relatedTarget;
          },
          // A press that lands while the notice fades out (its time ran out on the way) still
          // undoes; the Undo itself runs once.
          onClick: () => {
            if (!replaced) run("button", focusedBefore);
          },
        },
        // Its close (its time ran out, or it was dismissed) ends Mod+Z for it, so Mod+Z works
        // exactly while it shows: the notice pauses its timer while the pointer is on it or the
        // window is in the background.
        onClose: () => {
          toastId = null;
          end();
        },
      });
    },
    end,
  };
}

/**
 * A task change without an Undo of its own is made (a label change, a rename, or a change made
 * with { undo: false }): the earlier change's notice closes with its Undo, so Mod+Z never undoes
 * a change older than the latest one.
 */
export function endTaskChange(): void {
  latestChange?.replace();
}

/** Runs the Undo of the latest task change while Mod+Z may (see startTaskChange). True: it ran. */
export function runLatestUndo(): boolean {
  const change = latestChange;
  if (!change) return false;
  change.key();
  return true;
}

/**
 * Mod+Z on the board's pages: undoes the latest task change while its notice shows. Never while
 * you type in a text field or the description (react-hotkeys-hook leaves form fields and
 * editable text alone), nor while a dialog or menu has the keyboard. The right panel is no such
 * dialog, also when it opens as a sheet in a narrow window: Mod+Z works there as the task keys
 * do (taskKeysBusy).
 */
export function useUndoKey(): void {
  useHotkeys(
    "mod+z",
    (event) => {
      if (runLatestUndo()) event.preventDefault();
    },
    { ignoreEventWhen: taskKeysBusy },
  );
}
