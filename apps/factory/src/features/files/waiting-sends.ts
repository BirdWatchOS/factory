// Waiting sends: messages sent from a thread's or task's message box while their files were still
// uploading. The box empties at once; the message shows in the thread as a waiting row with its
// chips and live progress, and posts with its own idempotency key when its last file finishes.
// Sends from one message box go out in order: a later one whose files are done waits behind an
// earlier one still uploading ("Waiting for the message above to upload"), unless Send now sends
// it at once. A send whose file failed does not hold up later ones; it shows Retry, Edit and
// Discard. The store lives at app level, beside the upload queue, so a waiting send keeps going
// when its thread closes; while a board page is open, the shell registers a sender for each
// message box that has one (chat/composer/waiting-sender.tsx).
//
// The record is the first piece of the later offline send queue (deferred, D147): that queue
// adds persistence and an offline trigger to this same record, so the record alone can rebuild
// the send: { key, target (board, channel, thread or task), text, files: [{ localId, fileId?,
// name, type, size }], createdAt, status }. Its files and status follow the send's tray as its
// uploads go. Today it lives in the tab's memory, so a reload drops waiting sends.
//
// The store tells screen readers, through the uploads' one live region, when a waiting send
// fails or posts, and tells its listeners (the signed-in pages' toasts) when its post is refused.
import { announce as announceToReaders } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

import { inFlight, type UploadItem, type UploadQueue, uploads } from "./upload-store";

/** Where a waiting send goes: a thread's or a task's chat. */
export interface WaitingTarget {
  board: string;
  /** The thread's channel, or null for a task. */
  channel: string | null;
  root: string;
  /** The root is a task (it opens with ?task=). */
  task: boolean;
}

export interface WaitingFile {
  /** The upload's ID in this tab's upload queue. */
  localId: string;
  /** Its file's ID, once the upload start answered (kept in step with the tray). */
  fileId?: string;
  name: string;
  type: string;
  size: number;
}

export interface WaitingSend {
  /** The message's idempotency key: its post sends it, and its rows use it as their React key. */
  key: string;
  /** The message box it came from (its draft key, "main/t/42"). */
  composer: string;
  target: WaitingTarget;
  /** The thread's or task's title, for the top bar and toasts. */
  title: string;
  text: string;
  files: WaitingFile[];
  createdAt: number;
  /**
   * waiting: its files upload, or it waits its turn; failed: one of its files failed (Retry
   * makes it waiting again); sending: handed to the post.
   */
  status: "waiting" | "failed" | "sending";
  /** Send now: it goes as soon as its own files are done, ahead of earlier sends. */
  sendNow: boolean;
}

/**
 * Where a waiting send stands. uploading / offline: its own files are on their way; behind: its
 * files are done, but an earlier send from the same box is not; failed: a file failed; due: it
 * goes now; sending: its post is on its way.
 */
export type WaitingPhase = "uploading" | "offline" | "behind" | "failed" | "due" | "sending";

/** What a waiting send hands to the message box's post. */
export interface WaitingPost {
  text: string;
  idempotencyKey: string;
  attachments: string[];
}

/** How a post went: the post's error when the server refused it or it never arrived. */
export type SendResult = { ok: true } | { ok: false; error: unknown };

export type Sender = (post: WaitingPost) => Promise<SendResult>;

/** Told when a waiting send's post is refused, with the send as it was. */
export type PostFailureListener = (send: WaitingSend, error: unknown) => void;

/** The upload tray that holds a waiting send's files. */
export function sendTray(key: string): string {
  return `send:${key}`;
}

/** The waiting send's key from its tray's name, or null for any other tray. */
export function sendKeyOf(tray: string): string | null {
  return tray.startsWith("send:") ? tray.slice("send:".length) : null;
}

/** Where each of one message box's sends stands, in the order they were sent. */
export function phasesOf(
  sends: readonly WaitingSend[],
  itemsOf: (key: string) => readonly Pick<UploadItem, "status">[],
): WaitingPhase[] {
  let blocked = false;
  return sends.map((send) => {
    if (send.status === "sending") return "sending";
    const items = itemsOf(send.key);
    if (items.some((item) => item.status === "failed")) return "failed";
    const flying = items.filter(inFlight);
    if (flying.length > 0) {
      blocked = true;
      return flying.every((item) => item.status === "offline") ? "offline" : "uploading";
    }
    if (blocked && !send.sendNow) return "behind";
    return "due";
  });
}

/** "Not sent: report.pdf failed to upload". */
export function failedSendText(failed: readonly Pick<UploadItem, "name">[]): string {
  const names = failed.map((item) => item.name);
  const list =
    names.length <= 1
      ? (names[0] ?? "a file")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Not sent: ${list} failed to upload`;
}

interface WaitingState {
  /** composer -> its waiting sends, oldest first. */
  lists: Record<string, WaitingSend[]>;
}

const NO_SENDS: WaitingSend[] = [];

type Queue = Pick<UploadQueue, "useUploadStore" | "list" | "move" | "take" | "clear" | "retry">;

export interface WaitingDeps {
  now?: () => number;
  /** Says something to screen readers. */
  announce?: (message: string) => void;
}

/** A store of waiting sends over an upload queue. The app uses the one below; tests make their own. */
export function createWaitingSends(queue: Queue, deps: WaitingDeps = {}) {
  const now = deps.now ?? Date.now;
  const announce = deps.announce ?? (() => {});
  const useWaitingStore = create<WaitingState>()(() => ({ lists: {} }));
  const senders = new Map<string, Sender>();
  const failureListeners = new Set<PostFailureListener>();

  const find = (key: string): WaitingSend | undefined => {
    for (const list of Object.values(useWaitingStore.getState().lists)) {
      const send = list.find((each) => each.key === key);
      if (send) return send;
    }
    return undefined;
  };
  const update = (key: string, change: (send: WaitingSend) => WaitingSend | null) => {
    useWaitingStore.setState((state) => {
      for (const [composer, list] of Object.entries(state.lists)) {
        const index = list.findIndex((each) => each.key === key);
        if (index === -1) continue;
        const next = change(list[index]!);
        const kept = next
          ? list.map((each, at) => (at === index ? next : each))
          : list.filter((_, at) => at !== index);
        const lists = { ...state.lists };
        if (kept.length > 0) lists[composer] = kept;
        else delete lists[composer];
        return { lists };
      }
      return state;
    });
  };
  const forget = (key: string) => update(key, () => null);

  const phases = (composer: string): WaitingPhase[] =>
    phasesOf(useWaitingStore.getState().lists[composer] ?? NO_SENDS, (key) =>
      queue.list(sendTray(key)),
    );

  /**
   * Keeps each unsent record in step with its tray: its files (with their IDs once known, and
   * without the ones canceled) and whether one failed. Says "Not sent: …" when one just failed.
   */
  const sync = () => {
    const state = useWaitingStore.getState();
    let changed = false;
    const lists: Record<string, WaitingSend[]> = {};
    for (const [composer, list] of Object.entries(state.lists)) {
      lists[composer] = list.map((send) => {
        if (send.status === "sending") return send;
        const items = queue.list(sendTray(send.key));
        const failed = items.filter((item) => item.status === "failed");
        const status = failed.length > 0 ? "failed" : "waiting";
        const files = items.map(fileOf);
        if (status === send.status && sameFiles(files, send.files)) return send;
        changed = true;
        if (status === "failed" && send.status !== "failed") announce(failedSendText(failed));
        return { ...send, status, files };
      });
    }
    if (changed) useWaitingStore.setState({ lists });
  };

  /** Posts the sends whose turn has come, for the message boxes that have a sender. */
  let pumping = false;
  let again = false;
  const pump = () => {
    if (pumping) {
      again = true;
      return;
    }
    pumping = true;
    try {
      do {
        again = false;
        sync();
        for (const [composer, list] of Object.entries(useWaitingStore.getState().lists)) {
          const sender = senders.get(composer);
          if (!sender) continue;
          const due = phasesOf(list, (key) => queue.list(sendTray(key))).flatMap((phase, at) =>
            phase === "due" ? [list[at]!] : [],
          );
          for (const send of due) dispatch(send, sender);
        }
      } while (again);
    } finally {
      pumping = false;
    }
  };

  const dispatch = (send: WaitingSend, sender: Sender) => {
    const taken = queue.take(sendTray(send.key));
    const attachments = taken.map((item) => item.fileId!);
    // Every file was canceled from the top bar and it has no text: nothing is left to post.
    if (attachments.length === 0 && send.text.trim() === "") {
      forget(send.key);
      return;
    }
    const files = taken.map((item) => fileOf(item));
    const sent: WaitingSend = { ...send, status: "sending", files };
    update(send.key, (current) => ({ ...current, status: "sending", files }));
    // The record stays until the post settles, so its row shows until the pending row does.
    void sender({ text: send.text, idempotencyKey: send.key, attachments })
      .catch((error: unknown): SendResult => ({ ok: false, error }))
      .then((result) => {
        forget(send.key);
        if (result.ok) {
          announce("Message sent");
          return;
        }
        announce("Message not sent");
        for (const listener of failureListeners) listener(sent, result.error);
      });
  };

  queue.useUploadStore.subscribe(pump);
  useWaitingStore.subscribe(pump);

  return {
    useWaitingStore,

    /** A message box's waiting sends, oldest first. */
    list(composer: string): WaitingSend[] {
      return useWaitingStore.getState().lists[composer] ?? NO_SENDS;
    },

    /** Every waiting send in the tab. */
    all(): WaitingSend[] {
      return Object.values(useWaitingStore.getState().lists).flat();
    },

    find,

    /** Where each of a message box's sends stands, in order. */
    phases,

    /** Where one send stands, or null when it is gone. */
    phase(key: string): WaitingPhase | null {
      const send = find(key);
      if (!send) return null;
      const list = useWaitingStore.getState().lists[send.composer] ?? NO_SENDS;
      return phases(send.composer)[list.indexOf(send)] ?? null;
    },

    /**
     * Whether a new send from this box must wait behind an earlier one: an earlier send still
     * uploads, or waits its turn.
     */
    busy(composer: string): boolean {
      return phases(composer).some(
        (phase) => phase === "uploading" || phase === "offline" || phase === "behind",
      );
    },

    /**
     * Sends a message whose files are still uploading, or that waits behind an earlier one: the
     * box's chips move to the send's own tray, and it posts when its turn comes.
     */
    add(input: {
      key: string;
      composer: string;
      target: WaitingTarget;
      title: string;
      text: string;
    }): WaitingSend {
      queue.move(input.composer, sendTray(input.key));
      const send: WaitingSend = {
        ...input,
        files: queue.list(sendTray(input.key)).map(fileOf),
        createdAt: now(),
        status: "waiting",
        sendNow: false,
      };
      useWaitingStore.setState((state) => ({
        lists: {
          ...state.lists,
          [input.composer]: [...(state.lists[input.composer] ?? []), send],
        },
      }));
      return send;
    },

    /** Sends it as soon as its own files are done, ahead of earlier sends. */
    sendNow(key: string): void {
      update(key, (send) => ({ ...send, sendNow: true }));
    },

    /** Uploads its failed files again; it then posts when they finish. */
    retry(key: string): void {
      for (const item of queue.list(sendTray(key))) {
        if (item.status === "failed") queue.retry(item.localId);
      }
    },

    /**
     * Cancel and Edit: its files go back to its message box's tray (uploads keep going there)
     * and the send is gone. Returns it, for its text.
     */
    takeBack(key: string): WaitingSend | null {
      const send = find(key);
      if (!send || send.status === "sending") return null;
      // Forget it before its tray empties: an empty tray makes a remembered send due, and the
      // pump that the move sets off would post its text without its files.
      forget(key);
      queue.move(sendTray(key), send.composer);
      return send;
    },

    /** Discard: stops its uploads, discards its files and forgets it. */
    discard(key: string): void {
      const send = find(key);
      if (!send || send.status === "sending") return;
      // Forgotten first, for the same reason as takeBack.
      forget(key);
      queue.clear(sendTray(key));
    },

    /** Calls `listener` when a waiting send's post is refused. Returns a function that stops it. */
    onPostFailed(listener: PostFailureListener): () => void {
      failureListeners.add(listener);
      return () => {
        failureListeners.delete(listener);
      };
    },

    /**
     * Lets a message box's sends go out through `sender` (the box's post). Returns a function
     * that stops it.
     */
    register(composer: string, sender: Sender): () => void {
      senders.set(composer, sender);
      pump();
      return () => {
        if (senders.get(composer) === sender) senders.delete(composer);
      };
    },
  };
}

function fileOf(item: UploadItem): WaitingFile {
  return {
    localId: item.localId,
    ...(item.fileId ? { fileId: item.fileId } : {}),
    name: item.name,
    type: item.type,
    size: item.size,
  };
}

function sameFiles(a: readonly WaitingFile[], b: readonly WaitingFile[]): boolean {
  return (
    a.length === b.length &&
    a.every((file, at) => file.localId === b[at]?.localId && file.fileId === b[at]?.fileId)
  );
}

export type WaitingSends = ReturnType<typeof createWaitingSends>;

/** The tab's waiting sends. They speak through the uploads' live region. */
export const waitingSends = createWaitingSends(uploads, {
  announce: (message) => announceToReaders(message, "uploads"),
});

/** A message box's waiting sends, live. */
export function useWaitingSends(composer: string): WaitingSend[] {
  return waitingSends.useWaitingStore((state) => state.lists[composer] ?? NO_SENDS);
}

/** Every waiting send's message box, live: one sender each. */
export function useWaitingComposers(): string[] {
  const keys = waitingSends.useWaitingStore((state) => Object.keys(state.lists).join("\n"));
  return keys === "" ? [] : keys.split("\n");
}

const subscribeBoth = (listener: () => void) => {
  const stopUploads = uploads.useUploadStore.subscribe(listener);
  const stopSends = waitingSends.useWaitingStore.subscribe(listener);
  return () => {
    stopUploads();
    stopSends();
  };
};

/** Where one waiting send stands, live. */
export function useWaitingPhase(key: string): WaitingPhase | null {
  return useSyncExternalStore(
    subscribeBoth,
    () => waitingSends.phase(key),
    () => null,
  );
}
