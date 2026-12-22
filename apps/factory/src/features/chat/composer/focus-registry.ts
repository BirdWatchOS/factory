// The mounted composers, so typing or pasting with nothing focused lands in one (the last one
// used, else the first mounted), and Edit or a closed message editor can hand focus back. Files
// pasted with nothing focused go to that composer's tray (the paste rule in
// features/files/intake.ts); the copied pasteTextToFocusComposer handles text only.
// After t3code@cba2f06 apps/web/src/components/chat/composerFocusRedirect.ts (its callers).
import {
  pasteTextToFocusComposer,
  shouldRedirectInputToComposer,
  shouldTypeToFocusComposer,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/composerFocusRedirect";
import type { Editor } from "@tiptap/core";

import { type Picked, takePastedFiles } from "~/features/files/intake";

import { behindModal } from "./editor";

interface Entry {
  editor: Editor;
  draftKey: string;
  /** Saves the draft now (the composer saves 300ms after typing stops). */
  flush: () => void;
  /** Takes pasted files into the composer's tray; false when it takes none. */
  addFiles: (picked: Picked) => boolean;
}

// Browser only. Composers register here when they mount.
const mounted: Entry[] = [];
let lastFocused: Entry | null = null;

function usable(entry: Entry | null): entry is Entry {
  return (
    entry !== null &&
    !entry.editor.isDestroyed &&
    entry.editor.isEditable &&
    // A composer behind an open modal dialog never takes focus from it.
    !behindModal(entry.editor.view.dom)
  );
}

function currentTarget(): Entry | null {
  if (usable(lastFocused) && mounted.includes(lastFocused)) return lastFocused;
  return mounted.find(usable) ?? null;
}

/**
 * Runs after the page's own key handlers (a listener on the window, not in the capture phase), so
 * a key a shortcut took (C opens New task, which marks it handled) never moves focus to a
 * composer behind the dialog it opens.
 */
function onKeyDown(event: KeyboardEvent) {
  if (!shouldTypeToFocusComposer(event)) return;
  const entry = currentTarget();
  // Focus moves before the key's input, so the character lands in the composer.
  entry?.editor.commands.focus("end");
}

/** Text to paste into the composer: the copied rule, or the text of a paste that holds files too. */
function textToPaste(event: ClipboardEvent, filesIgnored: boolean): string | null {
  if (!filesIgnored) return pasteTextToFocusComposer(event);
  if (!event.clipboardData || !shouldRedirectInputToComposer(event)) return null;
  const text = event.clipboardData.getData("text/plain");
  return text.length > 0 ? text : null;
}

function onPaste(event: ClipboardEvent) {
  const data = event.clipboardData;
  const withFiles = (data?.files.length ?? 0) > 0;
  if (data && withFiles && shouldRedirectInputToComposer(event)) {
    const picked = takePastedFiles(data);
    if (picked) {
      const entry = currentTarget();
      if (entry?.addFiles(picked)) {
        event.preventDefault();
        entry.editor.commands.focus("end");
      }
      return;
    }
  }
  const text = textToPaste(event, withFiles);
  if (text === null) return;
  const entry = currentTarget();
  if (!entry) return;
  event.preventDefault();
  entry.editor.commands.focus("end");
  entry.editor.view.pasteText(text);
}

/** Adds a composer; the returned function removes it. */
export function registerComposer(
  editor: Editor,
  draftKey: string,
  flush: () => void = () => {},
  addFiles: (picked: Picked) => boolean = () => false,
): () => void {
  const entry: Entry = { editor, draftKey, flush, addFiles };
  mounted.push(entry);
  if (mounted.length === 1) {
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
  }
  return () => {
    const index = mounted.indexOf(entry);
    if (index !== -1) mounted.splice(index, 1);
    if (lastFocused === entry) lastFocused = null;
    if (mounted.length === 0) {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    }
  };
}

/** Remembers the composer the person used last. */
export function noteComposerFocus(editor: Editor): void {
  lastFocused = mounted.find((entry) => entry.editor === editor) ?? lastFocused;
}

/** Saves what the open composers for `draftKey` hold, so the stored draft is current. */
export function flushComposerDraft(draftKey: string): void {
  for (const entry of mounted) {
    if (entry.draftKey === draftKey && !entry.editor.isDestroyed) entry.flush();
  }
}

/** Saves what every open composer holds, before the page reloads (lib/new-version.ts). */
export function flushAllComposerDrafts(): void {
  for (const entry of mounted) {
    if (!entry.editor.isDestroyed) entry.flush();
  }
}

/** Whether `element` is an open composer's editor, whose text its saved draft keeps. */
export function isComposerElement(element: Element): boolean {
  return mounted.some((entry) => !entry.editor.isDestroyed && entry.editor.view.dom === element);
}

/** Whether an open composer for `draftKey` holds text right now (saved or not). */
export function composerHasText(draftKey: string): boolean {
  return mounted.some(
    (entry) => entry.draftKey === draftKey && !entry.editor.isDestroyed && !entry.editor.isEmpty,
  );
}

/**
 * Focuses the composer for `draftKey`, or the last one used. False when none is mounted.
 */
export function focusComposer(draftKey?: string): boolean {
  const entry =
    draftKey === undefined
      ? currentTarget()
      : (mounted.find((e) => e.draftKey === draftKey && usable(e)) ?? null);
  if (!entry) return false;
  entry.editor.commands.focus("end");
  return true;
}
