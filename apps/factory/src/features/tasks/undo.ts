// The Undo of a task change: the change notice's Undo button, and Mod+Z, for a change to one
// task or to many, as in Linear. Mod+Z undoes the latest change while its notice shows, and for a
// while after it closed (UNDO_KEY_MS from the change), until another change is made or the person
// leaves the page; an Undo after the notice closed shows the notice again ("Undoing…", then what
// it did). An Undo runs once, however often it is pressed (a double click, the button and
// Mod+Z). Its press puts the earlier values on the page at once (show). What it sends waits for
// the change to be saved, so a press while the change is still on its way is never refused, and
// it is built from what the server saved, not from what the page expected. A change that was
// not saved has nothing to undo: its error says so.
//
// The change notice is one toast whose words change in place, through the toast manager's own
// update (Base UI's toastManager.update, as its promise toasts do): the change ("Moved #12 to
// Done", with Undo), then "Undoing the change to #12…" when Undo is pressed, then what the Undo
// did ("Undid the change to #12."). A newer change takes the notice over in place too, with its
// own Undo, so there is never a moment with no notice and the Undo on screen and Mod+Z always
// mean the latest change. The toast never closes and opens again between these: it neither
// slides out and in nor goes blank, and a screen reader hears each new text once, as the toasts'
// live region announces a text change. Two cases open the new text as a fresh toast in front
// instead, closing the old one: another toast (Copied, a link error, a failure of an older
// change) opened in front of the notice, which the stack then hides; and a newer notice with the
// same words ("Moved 3 tasks to Backlog" twice), which a screen reader would not hear as a
// change. "Undoing…" shows for at least UNDO_NOTICE_MIN_MS before the result replaces it: a
// notice that flashes by is not read.
//
// Any other change the person makes on the board (a post, a description save, a link, a new
// task, a label, Send to agent: data/board-change.ts) ends the latest task change, so Mod+Z
// never undoes a change older than the person's latest one.
//
// A refusal or an error stays until it is read: a newer change then opens a toast of its own in
// front of it instead of taking its place. An Undo whose change notice a newer change took over
// keeps its result waiting until that notice closes, so it never covers the newer Undo button.
import { frontToastId, toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { useHotkeys } from "react-hotkeys-hook";

import { onBoardChange } from "~/data/board-change";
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

/** Every change notice's toast id starts with this. */
export const CHANGE_NOTICE_ID_PREFIX = "task-change-";

/** How long a change notice with Undo shows. */
export const CHANGE_NOTICE_MS = 5000;

/**
 * How long after a change Mod+Z still undoes it once its notice has closed, as in Linear: a
 * keyboard user who reads the list before undoing keeps the Undo.
 */
export const UNDO_KEY_MS = 60_000;

/** How long the notice of what an Undo did, or of why a change failed, shows. */
export const RESULT_NOTICE_MS = 5000;

/** The shortest time "Undoing…" shows before the Undo's result replaces it. */
export const UNDO_NOTICE_MIN_MS = 300;

/** A notice's button: Undo, or Retry. */
export type NoticeAction = NonNullable<Parameters<typeof toastManager.add>[0]["actionProps"]>;

/** What the change notice shows. */
interface NoticeContent {
  type: "success" | "info" | "error" | "loading";
  title: string;
  /** 0: until it is closed. */
  timeout: number;
  action?: NoticeAction | undefined;
  /**
   * It shows a change with its Undo, or an Undo on its way: only a newer change takes its place,
   * and an older Undo's result waits.
   */
  busy?: boolean;
  /** A refusal or an error: a newer notice opens a toast of its own instead of taking its place. */
  keep?: boolean;
  /** Its toast closed (its time ran out, or it was dismissed) while it showed this. */
  onClose?: () => void;
}

/** The change notice while it shows. */
interface Slot {
  /** Its toast. */
  id: string;
  /** Whose notice it shows: a change, or an Undo's result shown on its own. */
  owner: object;
  /** What it shows now (putNotice's answer). */
  shows: object;
  /** Its words now. */
  title: string;
  busy: boolean;
  keep: boolean;
}

let slot: Slot | null = null;
let noticeCount = 0;
/** What toasts showed that closed only for their next words to open in front: no onClose. */
const reopened = new WeakSet<object>();
/** The Undo results waiting for the change notice to close, in order. */
const waitingNotices: UndoNotice[] = [];

/** Whether `owner` may show its notice now: the change notice shows no other change's Undo. */
function mayShow(owner: object): boolean {
  return slot === null || slot.owner === owner || !slot.busy;
}

/**
 * Whether the change notice can take `content` in place: it shows nothing that must stay, it is
 * the toast in front (the stack hides the words of the toasts behind it), and the new words are
 * not another notice's same words (the live region announces only a text that changes).
 */
function changesInPlace(current: Slot, owner: object, content: NoticeContent): boolean {
  if (current.keep || frontToastId() !== current.id) return false;
  return current.owner === owner || current.title !== content.title;
}

/**
 * Shows `content` in the change notice for `owner`: in place of what it shows, or in a new toast
 * in front when none shows, what shows must stay (a refusal or an error), or it could not be read
 * or heard in place (changesInPlace). Answers a token for this content: the slot still shows it
 * while slot.shows is that token.
 */
function putNotice(owner: object, content: NoticeContent): object {
  const shows = {};
  const options = {
    type: content.type,
    title: content.title,
    timeout: content.timeout,
    actionProps: content.action,
    onClose: () => {
      if (reopened.has(shows)) return;
      const current = slot?.shows === shows;
      if (current) slot = null;
      content.onClose?.();
      if (current) showWaitingNotices();
    },
  };
  const state = {
    owner,
    shows,
    title: content.title,
    busy: content.busy ?? false,
    keep: content.keep ?? false,
  };
  if (slot && changesInPlace(slot, owner, content)) {
    Object.assign(slot, state);
    toastManager.update(slot.id, options);
  } else {
    if (slot && !slot.keep) {
      // Its new words open in front instead: the old toast goes as an update would replace it,
      // without its onClose.
      reopened.add(slot.shows);
      toastManager.close(slot.id);
    }
    noticeCount += 1;
    const id = `${CHANGE_NOTICE_ID_PREFIX}${noticeCount}`;
    slot = { id, ...state };
    toastManager.add({ id, ...options });
  }
  return shows;
}

/** Closes the change notice when it still shows `shows`. */
function closeNotice(shows: object | null): void {
  if (shows && slot?.shows === shows) toastManager.close(slot.id);
}

/** Which notices replace each other while they wait: every success, else only the same words. */
function noticeKind(notice: UndoNotice): string {
  return notice.type === "success" ? "success" : `${notice.type}:${notice.title}`;
}

/** The notice of what an Undo did, or of why a change failed. */
function resultContent(notice: UndoNotice, action?: NoticeAction): NoticeContent {
  return {
    type: notice.type,
    title: notice.title,
    timeout: RESULT_NOTICE_MS,
    action,
    keep: notice.type !== "success",
  };
}

function showWaitingNotices(): void {
  for (const notice of waitingNotices.splice(0)) putNotice({}, resultContent(notice));
}

/** Shows `owner`'s result in the change notice, or keeps it waiting while another change shows. */
function showResult(owner: object, notice: UndoNotice): void {
  if (mayShow(owner)) {
    putNotice(owner, resultContent(notice));
    return;
  }
  const kind = noticeKind(notice);
  const same = waitingNotices.findIndex((each) => noticeKind(each) === kind);
  if (same !== -1) waitingNotices.splice(same, 1);
  waitingNotices.push(notice);
}

/**
 * Shows what an Undo did in the change notice, unless another change's notice with Undo shows:
 * then it waits until that closes.
 */
export function showUndoNotice(notice: UndoNotice): void {
  showResult({}, notice);
}

/** The "Undoing the change to #12…" notice: wait until it has shown long enough, or close it. */
export interface PendingNotice {
  /** Answers once the notice has shown for UNDO_NOTICE_MIN_MS, or at once when it is gone. */
  shown: () => Promise<void>;
  close: () => void;
}

const NO_PENDING_NOTICE: PendingNotice = { shown: async () => {}, close: () => {} };

/** Says an Undo is on its way ("Undoing the change to #12…") in the change notice. */
function showPendingNotice(owner: object, title: string): PendingNotice {
  if (!mayShow(owner)) return NO_PENDING_NOTICE;
  const shows = putNotice(owner, { type: "loading", title, timeout: 0, busy: true });
  const until = Date.now() + UNDO_NOTICE_MIN_MS;
  return {
    shown: async () => {
      const left = until - Date.now();
      if (left > 0 && slot?.shows === shows) {
        await new Promise((resolve) => setTimeout(resolve, left));
      }
    },
    close: () => closeNotice(shows),
  };
}

/** Where an Undo's notices show: "Undoing…" while it is on its way, then what it did. */
export interface UndoNotices {
  pending: (title: string) => PendingNotice;
  notify: (notice: UndoNotice) => void;
}

/** The notices of an Undo that belongs to no change notice: shown in it when nothing else is. */
function ownNotices(): UndoNotices {
  const owner = {};
  return {
    pending: (title) => showPendingNotice(owner, title),
    notify: (notice) => showResult(owner, notice),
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
  /**
   * What the notice says while the Undo is on its way ("Undoing the change to #12…"). None: no
   * such notice.
   */
  pending?: string;
  /** Where its notices show: the change's notice (startTaskChange). Default: a notice of its own. */
  notices?: UndoNotices;
}

/**
 * The Undo of a change whose save is `saved`. `undo` sends it from what the server saved and
 * answers what it did. A failed save leaves nothing to undo and shows nothing here; the earlier
 * values the press showed stay, as the save's own failure put them back.
 */
export function createUndo<Saved>(
  saved: Promise<Saved>,
  undo: (saved: Saved) => Promise<UndoOutcome>,
  { show, pending, notices = ownNotices() }: UndoOptions = {},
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
      const notice = pending === undefined ? NO_PENDING_NOTICE : notices.pending(pending);
      const save = await settled;
      if (!save.ok) {
        // Nothing was saved, so nothing is undone: "Undoing…" goes at once (unless the save's
        // own error already took its place), and that error says what happened.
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
      // The page shows the outcome at once; the notice waits until "Undoing…" could be read,
      // then says what the Undo did in its place.
      end?.(outcome.keep);
      await notice.shown();
      if (outcome.notice) notices.notify(outcome.notice);
      else notice.close();
    })();
    return running;
  };
  return { run, started: () => running !== null };
}

// ---------- the change notice and Mod+Z ----------

/** How an Undo was asked for: Mod+Z, or the notice's Undo button. */
export type UndoBy = "key" | "button";

/** What the notice of one task change can do. */
export interface TaskChangeNotice extends UndoNotices {
  /**
   * Shows the change's notice with its Undo button, for CHANGE_NOTICE_MS, in place of the notice
   * that shows. Shown again, its words change in place. Does nothing once the change has ended
   * (undone, or replaced by a newer change).
   */
  show: (notice: { type: "success" | "info"; title: string }) => void;
  /**
   * The change failed: it ends, and its notice says why in place (with Retry, say). When a newer
   * change's notice shows, the failure opens a toast of its own.
   */
  fail: (notice: UndoNotice & { action?: NoticeAction }) => void;
  /** Ends the change: its notice closes, and Mod+Z no longer undoes it. */
  end: () => void;
}

/** The change whose Undo Mod+Z runs, and that the change notice on screen belongs to. */
let latestChange: {
  key: () => void;
  replace: (close: boolean) => void;
  leave: () => void;
} | null = null;

/**
 * A task change is made (to one task or to many): Mod+Z runs `undo` from now until a newer change
 * replaces it, another change ends it (endTaskChange), the person leaves the page (leaveUndoPage), or both its notice has closed and
 * UNDO_KEY_MS have passed since the change. Its notice takes the earlier change's place (show),
 * whose Undo goes with it. `undo` gets how it was asked for and what had focus before:
 * the element focused before the press on Undo (a press focuses the button, or, in Safari,
 * nothing), or what has focus at Mod+Z. Pass the answer as createUndo's notices, so "Undoing…"
 * and the result show in the change's notice.
 */
export function startTaskChange(
  undo: (by: UndoBy, before: Element | null) => void,
): TaskChangeNotice {
  // The newer change's notice takes the older one's place (putNotice).
  latestChange?.replace(false);
  const owner = {};
  let shown: object | null = null;
  let ended = false;
  // A newer change took its place: its Undo button, still fading out, does nothing.
  let replaced = false;
  let focusedBefore: Element | null = null;
  // Whether its notice shows; once it has closed, Mod+Z ends when the time is up or the person
  // left the page, whichever came first.
  let noticeShows = false;
  let timeUp = false;
  let left = false;
  const end = (close: boolean) => {
    if (latestChange === change) latestChange = null;
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    if (close) closeNotice(shown);
  };
  const timer = setTimeout(() => {
    timeUp = true;
    if (!noticeShows) end(false);
  }, UNDO_KEY_MS);
  const run = (by: UndoBy, before: Element | null) => {
    // The notice stays: "Undoing…" takes the change's words.
    end(false);
    undo(by, before);
  };
  const change = {
    key: () => run("key", typeof document === "undefined" ? null : document.activeElement),
    replace: (close: boolean) => {
      replaced = true;
      end(close);
    },
    leave: () => {
      left = true;
      if (!noticeShows) end(false);
    },
  };
  latestChange = change;
  return {
    show: ({ type, title }) => {
      if (ended) return;
      noticeShows = true;
      shown = putNotice(owner, {
        type,
        title,
        timeout: CHANGE_NOTICE_MS,
        busy: true,
        action: {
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
        // Its close (its time ran out, or it was dismissed) leaves Mod+Z working until
        // UNDO_KEY_MS have passed since the change or the person left the page.
        onClose: () => {
          noticeShows = false;
          if (timeUp || left) end(false);
        },
      });
    },
    pending: (title) => showPendingNotice(owner, title),
    notify: (notice) => showResult(owner, notice),
    fail: ({ action, ...notice }) => {
      end(false);
      if (mayShow(owner)) {
        // Its button (Retry) makes a newer change, whose notice takes this one's place.
        const press: NoticeAction | undefined = action && {
          ...action,
          onClick: (event) => {
            if (slot?.shows === failed) slot.keep = false;
            action.onClick?.(event);
          },
        };
        const failed = putNotice(owner, resultContent(notice, press));
      } else {
        // Its button (Retry) closes it: Base UI's toast button leaves its toast open.
        const id = toastManager.add({
          type: notice.type,
          title: notice.title,
          timeout: RESULT_NOTICE_MS,
          actionProps: action && {
            ...action,
            onClick: (event) => {
              toastManager.close(id);
              action.onClick?.(event);
            },
          },
        });
      }
    },
    end: () => end(true),
  };
}

/**
 * A change without an Undo of its own is made (a rename, a change made with { undo: false }, or
 * any other change to the board: onBoardChange): the earlier change's notice closes with its
 * Undo, so Mod+Z never undoes a change older than the latest one.
 */
export function endTaskChange(): void {
  latestChange?.replace(true);
}

onBoardChange(endTaskChange);

/**
 * The person left the page (another page of the board): Mod+Z no longer undoes the latest change
 * once its notice has closed. While the notice shows, its Undo button and Mod+Z still undo it.
 */
export function leaveUndoPage(): void {
  latestChange?.leave();
}

/** Runs the Undo of the latest task change while Mod+Z may (see startTaskChange). True: it ran. */
export function runLatestUndo(): boolean {
  const change = latestChange;
  if (!change) return false;
  change.key();
  return true;
}

/**
 * Mod+Z on the board's pages: undoes the latest task change (see startTaskChange). Never while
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
