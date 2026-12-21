import type { TaskActions } from "./task-actions";

export function taskActionBarVisible(actions: Pick<TaskActions, "all">): boolean {
  return actions.all.some((action) => !action.destructive);
}
