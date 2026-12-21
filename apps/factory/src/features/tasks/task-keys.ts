// The task keys, as in Linear: S opens the status menu, P the priority menu, A the assignee
// menu, L the labels menu, and I assigns the task to you (or clears it when it is yours). They
// act on the task row that has focus (the Tasks page and the Inbox, moved with j and k), else on
// the open task panel. In the task panel, C makes a new task instead of a new thread.
//
// Each place that shows a task's menus (a row, the panel header) registers itself here under its
// target key; the keys find the target from the DOM: the focused element's closest
// [data-task-target], else the panel's. Mod+K runs the same actions on the open task.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useEffect } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { isOverlayOpen } from "~/shell/shortcuts";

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

/** The target the keys act on: the focused row (or panel), else the open task panel. */
export function currentTaskTarget(): TaskKeyHandlers | null {
  const focused = document.activeElement
    ?.closest("[data-task-target]")
    ?.getAttribute("data-task-target");
  const key = focused ?? openPanelTarget();
  return key ? (targets.get(key) ?? null) : null;
}

/** Runs a task action on the open task panel, for Mod+K. False when no task panel is open. */
/** The task open in the right panel that you may change, or null. */
export function openTask(): { board: string; id: string } | null {
  const key = openPanelTarget();
  if (!key) return null;
  const rest = key.slice("panel:".length);
  const at = rest.lastIndexOf(":");
  return at < 0 ? null : { board: rest.slice(0, at), id: rest.slice(at + 1) };
}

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
    const target = currentTaskTarget();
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
