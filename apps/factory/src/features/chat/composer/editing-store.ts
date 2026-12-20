// Which message is being edited in place. One at a time, like Slack: starting another edit
// closes the first. Not persisted.
import { create } from "zustand";

import type { ReadyFile } from "~/features/files/upload-store";

interface Reopen {
  id: string;
  markdown: string;
  error: string;
  /** Files the refused save added, put back as chips. */
  files: ReadyFile[];
}

interface EditingState {
  /** The message shown as an editor instead of its text, or null. */
  editingId: string | null;
  /** A save the server refused: the editor reopens with this text and the error. */
  reopen: Reopen | null;
  startEditing: (id: string) => void;
  stopEditing: () => void;
}

export const useEditingStore = create<EditingState>()((set) => ({
  editingId: null,
  reopen: null,
  startEditing: (id) => set({ editingId: id, reopen: null }),
  stopEditing: () => set({ editingId: null }),
}));

/** Message ids with an editor on screen -> how many (a root can show in a channel and a thread). */
const shownEditors = new Map<string, number>();

/** A message editor is on screen; the returned function says it is gone. */
export function noteEditorShown(id: string): () => void {
  shownEditors.set(id, (shownEditors.get(id) ?? 0) + 1);
  return () => {
    const count = (shownEditors.get(id) ?? 1) - 1;
    if (count > 0) shownEditors.set(id, count);
    else shownEditors.delete(id);
  };
}

/** Whether any row is showing the editor for `id`. */
export function isEditorShown(id: string): boolean {
  return shownEditors.has(id);
}

/**
 * Opens the editor again after a save failed, unless another message is being edited by now.
 * Returns false when it could not, so the caller can show the error another way.
 */
export function reopenEditor(
  id: string,
  markdown: string,
  error: string,
  files: ReadyFile[] = [],
): boolean {
  const { editingId } = useEditingStore.getState();
  if (editingId !== null && editingId !== id) return false;
  useEditingStore.setState({ editingId: id, reopen: { id, markdown, error, files } });
  return true;
}
