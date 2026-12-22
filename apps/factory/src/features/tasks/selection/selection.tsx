// Selecting task rows to change many at once, as in Linear: a checkbox on each row (shown on
// hover, and on every row while any is selected), x on the focused row, Shift+click for a range
// from the last row clicked, Shift+Up and Shift+Down (and Shift+k, Shift+j) to grow or shrink a
// range from the focused row, Mod+A for every loaded row, Escape to clear. On a touch screen a
// long press selects a row. The selection belongs to one list (its scope: the Tasks page with its
// view and filters, or the Inbox's Assigned tab); it survives scrolling and paging and clears when
// the scope changes. A task that leaves the list (a change moved it out of the view, or it was
// deleted) leaves the selection, as in Linear. Rows are read from the page in list order
// ([data-select-id]).
// While rows are selected, S, A, P and L open the bar's menus (task-keys.ts), and Mod+Z runs the
// Undo of the last change while it is being saved and while its toast shows.
import { Checkbox } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/checkbox";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useRef } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { create } from "zustand";

import { cacheStore } from "~/data/local-store";
import { findMessages } from "~/data/optimistic";
import type { MessageView } from "~/lib/board";
import { isOverlayOpen } from "~/shell/shortcuts";

import { keyboardBusy } from "../list-keys";
import type { TaskMenu } from "../task-keys";
import { NO_SELECTION } from "./empty";
import {
  extendRange,
  keepListed,
  type Selection,
  selectAll,
  selectRange,
  toggleRow,
} from "./selection-model";

interface SelectionState {
  /** The list the selection belongs to, or null when no list takes a selection. */
  scope: string | null;
  selection: Selection;
  /** The last copy of each selected task a row showed, for tasks the cache no longer holds. */
  known: Record<string, MessageView>;
  /** Mod+A selected every loaded row: the list may offer to select every matching task. */
  allLoaded: boolean;
  enter: (scope: string | null) => void;
  set: (selection: Selection, roots?: readonly MessageView[], allLoaded?: boolean) => void;
  /**
   * Keeps only the selected tasks `listed` says are still in the list, and keeps `seen` (their
   * copies the cache holds now) for when the cache no longer holds them.
   */
  keep: (listed: (id: string) => boolean, seen?: ReadonlyMap<string, MessageView>) => void;
  /** Keeps these copies of selected tasks, as a change shows them. */
  remember: (roots: readonly MessageView[]) => void;
  clear: () => void;
}

export const useSelectionStore = create<SelectionState>()((set) => ({
  scope: null,
  selection: NO_SELECTION,
  known: {},
  allLoaded: false,
  enter: (scope) =>
    set((state) =>
      state.scope === scope
        ? state
        : { scope, selection: NO_SELECTION, known: {}, allLoaded: false },
    ),
  set: (selection, roots = [], allLoaded = false) =>
    set((state) => {
      const given = new Map(roots.map((root) => [root.id, root]));
      const known: Record<string, MessageView> = {};
      for (const id of selection.ids) {
        const root = given.get(id) ?? state.known[id];
        if (root) known[id] = root;
      }
      return { selection, known, allLoaded };
    }),
  keep: (listed, seen) =>
    set((state) => {
      const selection = keepListed(state.selection, listed);
      const known = knownFor(selection.ids, state.known, seen);
      if (selection === state.selection && known === state.known) return state;
      return { selection, known };
    }),
  remember: (roots) =>
    set((state) => {
      const known = knownFor(
        state.selection.ids,
        state.known,
        new Map(roots.map((root) => [root.id, root])),
      );
      return known === state.known ? state : { known };
    }),
  clear: () => set({ selection: NO_SELECTION, known: {}, allLoaded: false }),
}));

/**
 * The copies kept for `ids`: from `seen` when it has one, else as kept before. The same object when
 * nothing changes.
 */
function knownFor(
  ids: readonly string[],
  before: Record<string, MessageView>,
  seen: ReadonlyMap<string, MessageView> = new Map(),
): Record<string, MessageView> {
  const known: Record<string, MessageView> = {};
  let count = 0;
  let changed = false;
  for (const id of ids) {
    const root = seen.get(id) ?? before[id];
    if (!root) continue;
    known[id] = root;
    count += 1;
    if (root !== before[id]) changed = true;
  }
  return changed || count !== Object.keys(before).length ? known : before;
}

/** The selected task IDs, in the order they were selected. */
export function useSelectedIds(): readonly string[] {
  return useSelectionStore((state) => state.selection.ids);
}

/**
 * Gives the selection to the list named `scope` while it is shown: a new scope (another view, a
 * filter changed, another board) clears it, and so does leaving the page. null: none.
 */
export function useSelectionScope(scope: string | null): void {
  const enter = useSelectionStore((state) => state.enter);
  useEffect(() => {
    enter(scope);
    return () => {
      if (useSelectionStore.getState().scope === scope) enter(null);
    };
  }, [enter, scope]);
}

/**
 * Drops from the selection the tasks that left the list inside `listRef`, after every change to
 * its rows or to the cache: a task stays while its row is shown, or, for a task not shown (one
 * "Select all matching tasks" loaded, or in a collapsed group), while `stillMatches` does not
 * say no for its newest copy. A deleted task always leaves. Without `stillMatches`, only shown
 * rows stay (the Inbox).
 */
export function useKeepListed(
  listRef: RefObject<HTMLElement | null>,
  board: string,
  stillMatches?: (root: MessageView) => boolean | null,
): void {
  const queryClient = useQueryClient();
  const any = useSelectionStore((state) => state.selection.ids.length > 0);
  const matches = useRef(stillMatches);
  useEffect(() => {
    matches.current = stillMatches;
  });
  useEffect(() => {
    const list = listRef.current;
    if (!any || !list) return;
    let frame: number | null = null;
    const prune = () => {
      frame = null;
      const { selection, known, keep } = useSelectionStore.getState();
      if (selection.ids.length === 0) return;
      // The list may have been replaced since (an empty list shows its empty state instead).
      const current = listRef.current;
      const shown = new Set(current?.isConnected ? rowOrder(current) : []);
      const copies = findMessages(cacheStore(queryClient), board, new Set(selection.ids));
      // The copies are kept too: a change can move a selected task out of every loaded list
      // (into a group not loaded yet), and the selection still knows it then.
      keep((id) => {
        const root = copies.get(id) ?? known[id];
        if (!root?.task || root.deleted) return false;
        if (shown.has(id)) return true;
        return matches.current ? matches.current(root) !== false : false;
      }, copies);
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(prune);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(list, {
      attributeFilter: ["data-select-id"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    const unsubscribe = queryClient.getQueryCache().subscribe(schedule);
    schedule();
    return () => {
      observer.disconnect();
      unsubscribe();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [any, board, listRef, queryClient]);
}

/** The selectable rows inside `container`, in list order. */
export function rowOrder(container: ParentNode | null): string[] {
  if (!container) return [];
  return [...container.querySelectorAll<HTMLElement>("[data-select-id]")].map(
    (row) => row.dataset.selectId!,
  );
}

/** The selectable row that has focus (its link, or anything inside it). */
function focusedRowId(): string | null {
  const row = document.activeElement?.closest<HTMLElement>("[data-select-id]");
  return row?.dataset.selectId ?? null;
}

function focusRow(container: ParentNode | null, id: string) {
  const row = container?.querySelector<HTMLElement>(`[data-select-id="${CSS.escape(id)}"]`);
  const link = row?.querySelector<HTMLElement>("a[data-task-row], a[data-inbox-row]") ?? row;
  link?.focus({ preventScroll: true });
  link?.scrollIntoView({ block: "nearest" });
}

// ---------- the bar's menus and the last Undo, for the keys ----------

let openSelectionMenu: ((menu: TaskMenu) => void) | null = null;

/**
 * The bar's menu opener while rows are selected, for S, A, P and L (task-keys.ts) and Mod+K;
 * null when nothing is selected.
 */
export function selectionMenus(): ((menu: TaskMenu) => void) | null {
  return useSelectionStore.getState().selection.ids.length > 0 ? openSelectionMenu : null;
}

/** Registers the bar's menu opener while the bar is shown. */
export function useSelectionMenus(open: (menu: TaskMenu) => void, shown: boolean): void {
  const ref = useRef(open);
  useEffect(() => {
    ref.current = open;
  });
  useEffect(() => {
    if (!shown) return;
    const opener = (menu: TaskMenu) => ref.current(menu);
    openSelectionMenu = opener;
    return () => {
      if (openSelectionMenu === opener) openSelectionMenu = null;
    };
  }, [shown]);
}

let pendingUndo: (() => void) | null = null;

/** Makes `undo` what Mod+Z runs, until a newer change replaces it or it is cleared. */
export function setPendingUndo(undo: () => void): void {
  pendingUndo = undo;
}

/** Clears `undo` from Mod+Z, unless a newer change has replaced it already. */
export function clearPendingUndo(undo: () => void): void {
  if (pendingUndo === undo) pendingUndo = null;
}

/** Runs the pending Undo, if any. True when there was one. */
export function runPendingUndo(): boolean {
  const undo = pendingUndo;
  if (!undo) return false;
  pendingUndo = null;
  undo();
  return true;
}

// ---------- keys ----------

const store = () => useSelectionStore.getState();

/**
 * x, Shift+Up/Down (Shift+k/j), Mod+A and Escape for the rows inside `listRef`, and Mod+Z for the
 * last change's Undo. Keys are ignored while you type, and while a dialog or menu is open.
 */
export function useSelectionKeys(
  listRef: RefObject<HTMLElement | null>,
  board: string,
  options: { enabled?: boolean } = {},
): void {
  const queryClient = useQueryClient();
  const enabled = options.enabled ?? true;
  const keys = { enabled, ignoreEventWhen: keyboardBusy };
  // The rows' tasks as the cache holds them, kept with the selection (SelectionState.known).
  const rootsOf = (selection: Selection) => [
    ...findMessages(cacheStore(queryClient), board, new Set(selection.ids)).values(),
  ];
  const toggle = (event: KeyboardEvent) => {
    const id = focusedRowId();
    if (!id || !listRef.current?.contains(document.activeElement)) return;
    event.preventDefault();
    const next = toggleRow(store().selection, id);
    store().set(next, rootsOf(next));
  };
  const extend = (step: 1 | -1) => (event: KeyboardEvent) => {
    const order = rowOrder(listRef.current);
    const focused = focusedRowId();
    if (!focused || !order.includes(focused)) return;
    event.preventDefault();
    const next = extendRange(store().selection, order, focused, step);
    if (!next) return;
    store().set(next.selection, rootsOf(next.selection));
    focusRow(listRef.current, next.focus);
  };
  useHotkeys("x", toggle, keys);
  useHotkeys("shift+down, shift+j", extend(1), keys);
  useHotkeys("shift+up, shift+k", extend(-1), keys);
  useHotkeys(
    "mod+a",
    (event) => {
      const order = rowOrder(listRef.current);
      if (order.length === 0) return;
      event.preventDefault();
      const next = selectAll(store().selection, order);
      store().set(next, rootsOf(next), true);
    },
    keys,
  );
  useHotkeys(
    "mod+z",
    (event) => {
      if (runPendingUndo()) event.preventDefault();
    },
    keys,
  );
  // Escape clears the selection before the shell's Escape (close the panel, mark read) sees it:
  // a capture listener runs first and marks the key handled.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (store().selection.ids.length === 0 || isOverlayOpen() || keyboardBusy()) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      store().clear();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [enabled]);
}

// ---------- one row ----------

const LONG_PRESS_MS = 500;

/**
 * One row's part in the selection: whether it is selected, the checkbox's props, and the
 * handlers that make Shift+click and a long press select. `root` is the row's task as shown.
 */
export function useRowSelection(root: MessageView, enabled: boolean) {
  const selected = useSelectionStore((state) => enabled && state.selection.ids.includes(root.id));
  const any = useSelectionStore((state) => enabled && state.selection.ids.length > 0);
  const timer = useRef<number | null>(null);
  const pressed = useRef(false);
  const order = (element: Element) =>
    rowOrder(element.closest("[data-select-list]") ?? document.body);
  const toggle = () => {
    const { selection, set } = useSelectionStore.getState();
    set(toggleRow(selection, root.id), [root]);
  };
  const range = (element: Element) => {
    const { selection, set } = useSelectionStore.getState();
    set(selectRange(selection, order(element), root.id), [root]);
  };
  const cancelPress = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    selected,
    any,
    /** The checkbox: a click toggles, a Shift+click selects the range. */
    checkbox: {
      checked: selected,
      onClick: (event: MouseEvent<HTMLElement>) => {
        if (!enabled) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) range(event.currentTarget);
        else toggle();
      },
    },
    /**
     * The row's own handlers: Shift+click selects a range instead of opening the task; on a
     * touch screen a long press selects the row, and the click it ends with opens nothing.
     */
    row: {
      onClickCapture: (event: MouseEvent<HTMLElement>) => {
        if (!enabled) return;
        if (pressed.current) {
          pressed.current = false;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (!event.shiftKey || (event.target as Element).closest("button, [role=checkbox]")) return;
        event.preventDefault();
        event.stopPropagation();
        range(event.currentTarget);
      },
      onMouseDown: (event: MouseEvent<HTMLElement>) => {
        // Shift+click selects rows, not the page's text between them.
        if (enabled && event.shiftKey) event.preventDefault();
      },
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (!enabled || event.pointerType !== "touch") return;
        cancelPress();
        timer.current = window.setTimeout(() => {
          timer.current = null;
          pressed.current = true;
          toggle();
        }, LONG_PRESS_MS);
      },
      onPointerUp: cancelPress,
      onPointerCancel: cancelPress,
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (Math.abs(event.movementX) + Math.abs(event.movementY) > 4) cancelPress();
      },
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        // A long press opens the browser's menu on some phones; the selection takes it.
        if (enabled && (timer.current !== null || pressed.current)) event.preventDefault();
      },
    },
  };
}

/**
 * A row's selection checkbox: shown on hover and focus, on every row while any row is selected,
 * and always on a touch screen or at phone width, which have no hover. `group` is the row's
 * Tailwind group name.
 */
export function SelectionCheckbox({
  label,
  selected,
  any,
  onClick,
  className,
}: {
  label: string;
  selected: boolean;
  any: boolean;
  onClick: (event: MouseEvent<HTMLElement>) => void;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative z-10 flex size-5 shrink-0 items-center justify-center",
        !any &&
          !selected &&
          "opacity-0 group-hover/select:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 max-sm:opacity-100",
        className,
      )}
    >
      <Checkbox
        aria-label={label}
        checked={selected}
        onClick={onClick}
        // Hidden until hovered: x selects from the keyboard, so Tab skips it until then.
        tabIndex={any || selected ? undefined : -1}
      />
    </span>
  );
}
