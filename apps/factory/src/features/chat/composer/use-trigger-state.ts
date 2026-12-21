// The open @, :, # or / trigger, shared between the editor's Suggestion plugins and the React menu.
// The plugins write what is typed; the menu ranks items and handles the keys while it shows any.
// After t3code@cba2f06 apps/web/src/components/chat/useComposerTriggerState.ts.
import type { Range } from "@tiptap/core";
import type {
  SuggestionKeyDownProps,
  SuggestionOptions,
  SuggestionProps,
} from "@tiptap/suggestion";
import { useSyncExternalStore } from "react";

/** @ people, : emoji, and in a task description (D153) # tasks and the / menu. */
export type TriggerKind = "mention" | "emoji" | "task" | "slash";

export interface TriggerState {
  kind: TriggerKind;
  /** What follows the trigger character. */
  query: string;
  range: Range;
  /** Replaces the trigger text with the picked item. */
  pick: (item: unknown) => void;
}

/** The menu's keyboard handling while it shows items. */
export interface MenuKeys {
  move: (delta: 1 | -1) => void;
  /** Picks the highlighted item; false when there is none. */
  pick: () => boolean;
}

export interface TriggerStore {
  get: () => TriggerState | null;
  subscribe: (onChange: () => void) => () => void;
  set: (state: TriggerState) => void;
  /** Clears the state if `kind` still owns it (one plugin may exit after another starts). */
  clear: (kind: TriggerKind) => void;
  setKeys: (keys: MenuKeys | null) => void;
  /** Whether a menu with items is open, so Enter picks instead of sending. */
  hasMenu: () => boolean;
  keyDown: (event: KeyboardEvent) => boolean;
}

export function createTriggerStore(): TriggerStore {
  let state: TriggerState | null = null;
  let keys: MenuKeys | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    set: (next) => {
      state = next;
      emit();
    },
    clear: (kind) => {
      if (state?.kind !== kind) return;
      state = null;
      keys = null;
      emit();
    },
    setKeys: (next) => {
      keys = next;
    },
    hasMenu: () => state !== null && keys !== null,
    keyDown: (event) => {
      if (!keys || event.isComposing || event.altKey || event.metaKey) return false;
      const ctrl = event.ctrlKey;
      if (event.key === "ArrowDown" || (ctrl && event.key === "n")) {
        keys.move(1);
        return true;
      }
      if (event.key === "ArrowUp" || (ctrl && event.key === "p")) {
        keys.move(-1);
        return true;
      }
      if (ctrl || event.shiftKey) return false;
      if (event.key === "Enter" || event.key === "Tab") return keys.pick();
      return false;
    },
  };
}

/** The open trigger, or null. */
export function useTriggerState(store: TriggerStore): TriggerState | null {
  return useSyncExternalStore(store.subscribe, store.get, noTrigger);
}

const noTrigger = () => null;

/** A Suggestion plugin's `render` that reports to the store. */
export function suggestionRenderer(
  store: TriggerStore,
  kind: TriggerKind,
  onStart?: () => void,
): NonNullable<SuggestionOptions["render"]> {
  const report = (props: SuggestionProps) =>
    store.set({ kind, query: props.query, range: props.range, pick: props.command });
  return () => ({
    onStart: (props: SuggestionProps) => {
      onStart?.();
      report(props);
    },
    onUpdate: report,
    onExit: () => store.clear(kind),
    onKeyDown: ({ event }: SuggestionKeyDownProps) => store.keyDown(event),
  });
}
