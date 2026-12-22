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

/** How long text typed after Up waits for the editor before it goes back to the message box. */
export const HOLD_TYPING_MS = 1500;

interface HeldTyping {
  id: string;
  text: string;
  giveBack: (text: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Text typed into a message box after Up opened message `id` for editing, before its editor took
 * focus (it mounts and focuses a frame or two later). Typing on at once edits the message, as in
 * Slack, instead of landing in the message box.
 */
let held: HeldTyping | null = null;

export const useEditingStore = create<EditingState>()((set) => ({
  editingId: null,
  reopen: null,
  startEditing: (id) => {
    if (held !== null && held.id !== id) giveBackHeld();
    set({ editingId: id, reopen: null });
  },
  stopEditing: () => {
    giveBackHeld();
    set({ editingId: null });
  },
}));

/** Up in a message box opened `id`: hold what is typed there until its editor takes focus. */
export function holdTyping(id: string, giveBack: (text: string) => void) {
  giveBackHeld();
  held = { id, text: "", giveBack, timer: setTimeout(giveBackHeld, HOLD_TYPING_MS) };
}

/** Text typed into a message box: held for the opening editor. Returns whether it was held. */
export function holdTyped(text: string): boolean {
  if (held === null) return false;
  held.text += text;
  return true;
}

/** The editor for `id` took focus: it takes the text typed since Up. */
export function takeHeldTyping(id: string): string {
  if (held === null || held.id !== id) return "";
  const { text, timer } = held;
  clearTimeout(timer);
  held = null;
  return text;
}

/** No editor took the held text: it goes back to the message box it was typed in. */
function giveBackHeld() {
  if (held === null) return;
  const { text, giveBack, timer } = held;
  clearTimeout(timer);
  held = null;
  if (text !== "") giveBack(text);
}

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
