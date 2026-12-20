// Finished files in a thread's or channel's message box go into its saved draft, so they come
// back after a reload. This listens to the tab's upload queue, not to the composer: uploads keep
// running when the box closes (another thread opens), and a file that finishes then is kept too.
// It writes only what this tab changed in a tray (files added or removed), so a draft that
// another tab changed is never overwritten, and a change heard from another tab never echoes.
import type { UploadItem, UploadQueue, UploadState } from "~/features/files/upload-store";

import { type DraftFile, drafts } from "./drafts-store";

/**
 * Whether a tray is a message box with a saved draft ("main/t/42", "main/c/general"), not the
 * message editor's or a dialog's ("edit:…", "new-thread:…", "new-task:…").
 */
export function isDraftTray(composer: string): boolean {
  return !composer.includes(":") && /\/[tc]\/./.test(composer);
}

/** A ready chip's file as a saved draft keeps it. */
export function draftFileOf(item: UploadItem): DraftFile {
  return {
    id: item.fileId!,
    name: item.name,
    type: item.type,
    size: item.size,
    width: item.width,
    height: item.height,
    readyAt: item.readyAt ?? Date.now(),
  };
}

const ready = (item: UploadItem) => item.status === "ready" && item.fileId !== null;

/** What changed in one tray: files that became ready, and files that left it. */
export function trayChange(
  before: readonly UploadItem[],
  after: readonly UploadItem[],
): { add: DraftFile[]; remove: string[] } {
  const wasReady = new Set(before.filter(ready).map((item) => item.fileId));
  const still = new Set(after.flatMap((item) => (item.fileId ? [item.fileId] : [])));
  return {
    add: after.filter((item) => ready(item) && !wasReady.has(item.fileId)).map(draftFileOf),
    remove: before.flatMap((item) => (item.fileId && !still.has(item.fileId) ? [item.fileId] : [])),
  };
}

const NONE: UploadItem[] = [];

/** Keeps the drafts' files in step with the queue's trays. Returns a function that stops it. */
export function keepDraftFiles(queue: Pick<UploadQueue, "useUploadStore">): () => void {
  return queue.useUploadStore.subscribe((state: UploadState, previous: UploadState) => {
    if (state.lists === previous.lists) return;
    const keys = new Set([...Object.keys(state.lists), ...Object.keys(previous.lists)]);
    for (const key of keys) {
      const after = state.lists[key] ?? NONE;
      const before = previous.lists[key] ?? NONE;
      if (after === before || !isDraftTray(key)) continue;
      const change = trayChange(before, after);
      if (change.add.length > 0 || change.remove.length > 0) {
        drafts.changeAttachments(key, change);
      }
    }
  });
}
