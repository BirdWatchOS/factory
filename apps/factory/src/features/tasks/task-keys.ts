// The task keys, as in Linear: S opens the status menu, P the priority menu, A the assignee
// menu, L the labels menu, and I assigns the task to you (or clears it when it is yours). They
// act on the task row that has focus (the Tasks page and the Inbox, moved with j and k), else on
// the open task panel; while rows are selected, S, P, A and L open the selection bar's menus
// instead (selection/selection.tsx), and I acts on the focused row only. In the task panel, C
// makes a new task instead of a new thread.
//
// Each place that shows a task's menus (a row, the panel header) registers itself here under its
// target key; the keys find the target from the DOM: the focused element's closest
// [data-task-target], else the panel's. Rows have no labels menu: L on a row opens the labels of
// the open task panel when it shows that row's task. Mod+K runs the same actions on the open task.
// After a pick on a row, focus goes back to the row's link, or to the row that took its place
// when the change moved the row away (keepRowFocus).
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useEffect } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { isOverlayOpen } from "~/shell/shortcuts";

import { selectionMenus } from "./selection/selection";

export type TaskMenu = "status" | "priority" | "assignee" | "labels";

export interface TaskKeyHandlers {
  openMenu: (menu: TaskMenu) => void;
  assignToMe: () => void;
}

/** The target key of a task's row or of the task panel: "row:main:12", "panel:main:12". */
export function taskTargetKey(surface: "row" | "panel", board: string, id: string): string {
  return `${surface}:${board}:${id}`;
}

/** The letters the task panel takes, so typing them with nothing focused does not start a reply. */
export const TASK_PANEL_KEYS = "spail";

const targets = new Map<string, TaskKeyHandlers>();

/** Registers a row's or the panel's menus under `key` while mounted; null registers nothing. */
export function useTaskKeyTarget(key: string | null, handlers: TaskKeyHandlers): void {
  const openMenu = useStableCallback(handlers.openMenu);
  const assignToMe = useStableCallback(handlers.assignToMe);
  useEffect(() => {
    if (key === null) return;
    const entry = { openMenu, assignToMe };
    targets.set(key, entry);
    return () => {
      if (targets.get(key) === entry) targets.delete(key);
    };
  }, [key, openMenu, assignToMe]);
}

/** The open task panel's target key, or null when no task panel is open. */
export function openPanelTarget(): string | null {
  return (
    document.querySelector("[data-task-target^='panel:']")?.getAttribute("data-task-target") ?? null
  );
}

/** Whether focus is inside the open task panel. */
export function focusInTaskPanel(): boolean {
  return document.activeElement?.closest("[data-task-target^='panel:']") != null;
}

/**
 * The key a task key acts on: the focused row's (or the panel's), else the open task panel's.
 * The labels menu lives only in the panel, so L on a row reaches the panel when it shows that
 * row's task, and nothing otherwise.
 */
export function taskKeyTarget(
  focused: string | null,
  panel: string | null,
  menu?: TaskMenu,
): string | null {
  if (focused === null) return panel;
  if (menu === "labels" && focused.startsWith("row:")) {
    const task = focused.slice("row:".length);
    return panel !== null && panel.slice("panel:".length) === task ? panel : null;
  }
  return focused;
}

/** The target the keys act on: the focused row (or panel), else the open task panel. */
export function currentTaskTarget(menu?: TaskMenu): TaskKeyHandlers | null {
  const focused =
    document.activeElement?.closest("[data-task-target]")?.getAttribute("data-task-target") ?? null;
  const key = taskKeyTarget(focused, openPanelTarget(), menu);
  return key ? (targets.get(key) ?? null) : null;
}

/**
 * The task open in the right panel that you may change (its menus registered their keys), or
 * null: none is open, or you may only read it.
 */
export function openTask(): { board: string; id: string } | null {
  const key = openPanelTarget();
  if (!key || !targets.has(key)) return null;
  const rest = key.slice("panel:".length);
  const at = rest.lastIndexOf(":");
  return at < 0 ? null : { board: rest.slice(0, at), id: rest.slice(at + 1) };
}

/** Runs a task action on the open task panel, for Mod+K. False when no task panel is open. */
export function runOnOpenTask(action: (handlers: TaskKeyHandlers) => void): boolean {
  const key = openPanelTarget();
  const handlers = key ? targets.get(key) : undefined;
  if (!handlers) return false;
  action(handlers);
  return true;
}

/**
 * Something else has the keyboard: a menu, a list box, or a dialog other than the right panel
 * (which is a sheet in a narrow window).
 */
export function taskKeysBusy(): boolean {
  const active = document.activeElement;
  if (active?.closest('[role="menu"], [role="listbox"]')) return true;
  const dialog = active?.closest('[role="dialog"], [role="alertdialog"]');
  if (dialog && !dialog.closest("[data-right-panel]")) return true;
  return isOverlayOpen({ ignorePanels: true });
}

/** Binds S, P, A, L and I for every page, and C inside the task panel. */
export function useTaskHotkeys({
  newTask,
  newTaskKeyFree,
}: {
  /** Opens New task. */
  newTask: () => void;
  /** False where the page binds C itself (the Tasks page). */
  newTaskKeyFree: boolean;
}): void {
  const options = { ignoreEventWhen: taskKeysBusy };
  const menu = (which: TaskMenu) => (event: KeyboardEvent) => {
    // With rows selected, the keys open the bar's menus for the whole selection.
    const bulk = selectionMenus();
    if (bulk) {
      event.preventDefault();
      bulk(which);
      return;
    }
    const target = currentTaskTarget(which);
    if (!target) return;
    event.preventDefault();
    target.openMenu(which);
  };
  useHotkeys("s", menu("status"), options);
  useHotkeys("p", menu("priority"), options);
  useHotkeys("a", menu("assignee"), options);
  useHotkeys("l", menu("labels"), options);
  useHotkeys(
    "i",
    (event) => {
      const target = currentTaskTarget();
      if (!target) return;
      event.preventDefault();
      target.assignToMe();
    },
    options,
  );
  useHotkeys(
    "c",
    (event) => {
      if (!newTaskKeyFree || !focusInTaskPanel()) return;
      event.preventDefault();
      newTask();
    },
    options,
  );
}

/** The row links of the task lists and the Inbox, in page order. */
const ROW_LINKS = "a[data-task-row], a[data-inbox-row]";

function rowLinks(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(ROW_LINKS)];
}

/** The link of the row registered under `target` ("row:main:12"), if it is on the page. */
export function rowLink(target: string): HTMLElement | null {
  return (
    document
      .querySelector(`[data-task-target="${CSS.escape(target)}"]`)
      ?.querySelector<HTMLElement>(ROW_LINKS) ?? null
  );
}

/**
 * Where focus goes once a row's menu closed: the row's own link when the row is still shown,
 * else the link now at the row's old place (the next row, or the last one), else nowhere.
 */
export function rowFocusAfterPick(
  links: readonly HTMLElement[],
  own: HTMLElement | null,
  index: number,
): HTMLElement | null {
  if (own) return own;
  if (index < 0 || links.length === 0) return null;
  return links[Math.min(index, links.length - 1)] ?? null;
}

const SETTLE_MS = 40;
/** How long a pick keeps watching for its row to move: the menu's exit and the lists' update. */
const SETTLE_TRIES = 25;

/**
 * After a pick from a row's menu (or I on a row): while the menu closes and the lists move the
 * row, keeps focus on the row's link, or, once the row has left, on the row that took its place,
 * so j, k, S, P, A and I go on from there. Focus the person moved elsewhere stays where it is.
 */
export function keepRowFocus(target: string): void {
  const own = rowLink(target);
  const index = own ? rowLinks().indexOf(own) : -1;
  let tries = 0;
  const settle = () => {
    tries += 1;
    const active = document.activeElement;
    const row = document.querySelector(`[data-task-target="${CSS.escape(target)}"]`);
    const closing = active?.closest('[data-slot="combobox-popup"]') != null;
    const onRow = active !== null && (row?.contains(active) ?? false);
    const lost = !active || active === document.body;
    // Focus went somewhere else on purpose (j, k, a click): leave it.
    if (!closing && !onRow && !lost) return;
    if (!closing) {
      const next = rowFocusAfterPick(rowLinks(), rowLink(target), index);
      if (next && next !== active) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      }
      // Moved to another row: done. On its own row, keep watching, it may still move.
      if (lost) return;
    }
    if (tries < SETTLE_TRIES) window.setTimeout(settle, SETTLE_MS);
  };
  window.setTimeout(settle, 0);
}
