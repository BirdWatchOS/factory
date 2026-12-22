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
/** The longest it waits while the edit is still opening (the list goes to the message first). */
export const HOLD_TYPING_MAX_MS = 6000;

/** What a message box held for the opening editor. */
export interface HeldText {
  text: string;
  /** Enter was pressed after the text: the editor saves once it has it. */
  submit: boolean;
}

interface HeldTyping extends HeldText {
  /** The message opening, or null while Up is still looking for your last message. */
  id: string | null;
  giveBack: (text: string) => void;
  since: number;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Text typed into a message box after Up opened message `id` for editing, before its editor took
 * focus (it mounts and focuses a frame or two later, or later still when Up has to look for your
 * last message, or the list has to go to it). Typing on at once edits the message, as in Slack,
 * instead of landing in the message box.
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

/**
 * Up in a message box: hold what is typed there until the editor for `id` takes focus. `id` is
 * null while the message is not known yet; holdTypingFor names it.
 */
export function holdTyping(id: string | null, giveBack: (text: string) => void) {
  giveBackHeld();
  held = {
    id,
    text: "",
    submit: false,
    giveBack,
    since: Date.now(),
    timer: setTimeout(holdExpired, HOLD_TYPING_MS),
  };
}

/** Up found the message to edit: a hold still waiting for it now waits for its editor. */
export function holdTypingFor(id: string): boolean {
  if (held === null || held.id !== null) return false;
  held.id = id;
  clearTimeout(held.timer);
  held.timer = setTimeout(holdExpired, HOLD_TYPING_MS);
  return true;
}

/** Up found no message to edit: what was held goes back to the message box. */
export function releaseHeldTyping() {
  giveBackHeld();
}

/** Whether a message box is holding what is typed for an opening editor. */
export function isHoldingTyping(): boolean {
  return held !== null;
}

/** Text typed into a message box: held for the opening editor. Returns whether it was held. */
export function holdTyped(text: string): boolean {
  if (held === null) return false;
  held.text += text;
  return true;
}

/**
 * A key pressed in a message box while it holds: Backspace takes back the last held character,
 * Enter saves the edit once it opens and Shift+Enter is dropped. None reaches the message box, so
 * Enter never sends it. Returns whether the key was taken.
 */
export function holdKey(key: "Backspace" | "Enter" | "Shift+Enter"): boolean {
  if (held === null) return false;
  if (key === "Backspace") held.text = Array.from(held.text).slice(0, -1).join("");
  else if (key === "Enter") held.submit = true;
  return true;
}

/** The editor for `id` took focus: it takes the text typed since Up. */
export function takeHeldTyping(id: string): HeldText {
  if (held === null || held.id !== id) return { text: "", submit: false };
  const { text, submit, timer } = held;
  clearTimeout(timer);
  held = null;
  return { text, submit };
}

/** No editor took the text in time. While the edit is still opening, it waits a little longer. */
function holdExpired() {
  if (held === null) return;
  const opening =
    held.id !== null &&
    useEditingStore.getState().editingId === held.id &&
    !shownEditors.has(held.id);
  if (opening && Date.now() - held.since < HOLD_TYPING_MAX_MS) {
    held.timer = setTimeout(holdExpired, HOLD_TYPING_MS);
    return;
  }
  giveBackHeld();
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
