// Task statuses and priorities, as in Linear (D149, D157; docs/plans/board/04-tasks.md). Both are
// fixed lists in code: the status column holds the id, the priority column Linear's number.
// Imported by the browser too: no server code here.
import type { TaskPriorityNumber, TaskStatus } from "../db/rows";

export type { TaskStatus };
export type TaskStatusCategory = "backlog" | "unstarted" | "started" | "completed" | "canceled";

/** The statuses in Linear's order, with their names and categories. */
export const TASK_STATUSES: ReadonlyArray<{
  id: TaskStatus;
  name: string;
  category: TaskStatusCategory;
}> = [
  { id: "backlog", name: "Backlog", category: "backlog" },
  { id: "todo", name: "Todo", category: "unstarted" },
  { id: "in_progress", name: "In Progress", category: "started" },
  { id: "in_review", name: "In Review", category: "started" },
  { id: "done", name: "Done", category: "completed" },
  { id: "canceled", name: "Canceled", category: "canceled" },
];

export const STATUS_IDS: readonly TaskStatus[] = TASK_STATUSES.map((s) => s.id);

/** Open: backlog, unstarted or started. */
export const OPEN_STATUSES: readonly TaskStatus[] = ["backlog", "todo", "in_progress", "in_review"];
/** Active: unstarted or started (Todo, In Progress, In Review). */
export const ACTIVE_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "in_review"];
/** Started: In Progress and In Review. A move into one assigns the mover when nobody is. */
export const STARTED_STATUSES: readonly TaskStatus[] = ["in_progress", "in_review"];
/** Finished: completed or canceled. */
export const FINISHED_STATUSES: readonly TaskStatus[] = ["done", "canceled"];

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === "string" && (STATUS_IDS as readonly string[]).includes(value);
}

export function isOpenStatus(status: TaskStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

export function statusName(status: TaskStatus): string {
  return TASK_STATUSES.find((s) => s.id === status)?.name ?? status;
}

export type TaskPriority = "none" | "urgent" | "high" | "medium" | "low";

/** The priorities by their number: index 0 is No priority, 1 Urgent, ..., 4 Low. */
export const PRIORITY_IDS: readonly TaskPriority[] = ["none", "urgent", "high", "medium", "low"];

export const PRIORITY_NAMES: Record<TaskPriority, string> = {
  none: "No priority",
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === "string" && (PRIORITY_IDS as readonly string[]).includes(value);
}

export function priorityId(n: number): TaskPriority {
  return PRIORITY_IDS[n] ?? "none";
}

export function priorityNumber(id: TaskPriority): TaskPriorityNumber {
  return PRIORITY_IDS.indexOf(id) as TaskPriorityNumber;
}
