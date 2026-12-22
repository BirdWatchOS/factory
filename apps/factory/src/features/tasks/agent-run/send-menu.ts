// What lives outside one Send menu (send-to-agent.tsx), so it outlives the menu: who can open a
// task's menu (the panel header's button and a Tasks page row's), the note a person typed until
// a Send succeeds, and where focus goes after Send. Mod+K, the run card's Send again, the Agent
// runs dialog and a refusal's "Pick another machine" open a menu through here.
import { useSyncExternalStore } from "react";

import { openPanelTarget, taskTargetKey } from "../task-keys";

const openers = new Map<string, () => void>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Registers the menu of a row or of the panel (taskTargetKey); the result unregisters it. */
export function registerSendMenu(key: string, open: () => void): () => void {
  openers.set(key, open);
  notify();
  return () => {
    if (openers.get(key) !== open) return;
    openers.delete(key);
    notify();
  };
}

function openerFor(board: string, id: string): (() => void) | undefined {
  return (
    openers.get(taskTargetKey("panel", board, id)) ?? openers.get(taskTargetKey("row", board, id))
  );
}

/** Opens the Send menu of the open task panel; false when it has none (hidden, or no task). */
export function openSendMenu(): boolean {
  const key = openPanelTarget();
  const open = key ? openers.get(key) : undefined;
  open?.();
  return open !== undefined;
}

/** The open task panel shows Send to agent (for Mod+K's "Send to agent…"). */
export function sendMenuAvailable(): boolean {
  const key = openPanelTarget();
  return key !== null && openers.has(key);
}

/** Opens this task's Send menu, in its panel or else on its row; false when neither shows it. */
export function openSendMenuFor(board: string, id: string): boolean {
  const open = openerFor(board, id);
  open?.();
  return open !== undefined;
}

/** Whether this task's Send menu can be opened now, following its buttons as they come and go. */
export function useSendMenuAvailable(board: string, id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => openerFor(board, id) !== undefined,
    () => false,
  );
}

// ---------- the note, until a Send succeeds ----------

const notes = new Map<string, string>();

function noteKey(board: string, id: string): string {
  return `${board}:${id}`;
}

/** The note typed in this task's Send menu and not yet sent. */
export function noteDraft(board: string, id: string): string {
  return notes.get(noteKey(board, id)) ?? "";
}

/** Keeps the note, so a refused Send or a closed menu does not lose it. */
export function setNoteDraft(board: string, id: string, note: string): void {
  if (note) notes.set(noteKey(board, id), note);
  else notes.delete(noteKey(board, id));
}

// ---------- focus after Send ----------

const focusAfterSend = new Set<string>();

/** Send closed the menu: the header's run controls take focus once they show. */
export function focusRunControlsNext(board: string, id: string): void {
  focusAfterSend.add(noteKey(board, id));
}

/** Whether the header's run controls should take focus now; asking clears it. */
export function takeRunControlsFocus(board: string, id: string): boolean {
  return focusAfterSend.delete(noteKey(board, id));
}

/** A refused Send: nothing waits for the run controls any longer. */
export function dropRunControlsFocus(board: string, id: string): void {
  focusAfterSend.delete(noteKey(board, id));
}
