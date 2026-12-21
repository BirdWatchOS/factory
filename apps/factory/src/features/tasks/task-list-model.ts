// The Tasks page's view, filters and sort, kept in the URL, and the pure helpers that turn a
// loaded list into what the page shows. After t3code@cba2f06 apps/web/src/components/issue/
// IssuesPage.tsx (search params) and pullRequest/pullRequestList.logic.ts (groups).
import { TASK_STATES, type MessageView, type TaskState } from "~/lib/board";

import { TASKS_LIMIT, type TaskSummary, type TasksArgs } from "./queries";
import { taskTitle } from "./task-title";

export const TASK_VIEWS = ["open", "mine", "done", "all"] as const;
export type TaskListView = (typeof TASK_VIEWS)[number];

export const TASK_SORTS = ["oldest", "newest", "updated"] as const;
export type TaskSort = (typeof TASK_SORTS)[number];

export const TASK_SORT_LABELS: Record<TaskSort, string> = {
  oldest: "Oldest first",
  newest: "Newest first",
  updated: "Recently updated",
};

/** The Tasks page's own search params. Defaults are left out, so the URL stays short. */
export interface TasksSearch {
  /** Open (default), Mine, Done or All. */
  view?: Exclude<TaskListView, "open">;
  /** One exact status, from the Filter menu. Wins over the view's states. */
  status?: TaskState;
  /** Assigned to this person. */
  assignee?: string;
  /** Created by this principal. */
  creator?: string;
  /** Text to find in the loaded rows. */
  q?: string;
  /** Oldest first is the default. */
  sort?: Exclude<TaskSort, "oldest">;
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
}

function oneOf<T extends string>(value: unknown, options: readonly T[]): T | undefined {
  return typeof value === "string" && (options as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** Reads the Tasks page's params from the URL, dropping anything malformed or default. */
export function validateTasksSearch(raw: Record<string, unknown>): TasksSearch {
  const out: TasksSearch = {};
  const view = oneOf(raw.view, TASK_VIEWS);
  if (view && view !== "open") out.view = view;
  const status = oneOf(raw.status, TASK_STATES);
  if (status) out.status = status;
  const assignee = text(raw.assignee, 200);
  if (assignee) out.assignee = assignee;
  const creator = text(raw.creator, 200);
  if (creator) out.creator = creator;
  const q = text(raw.q, 200);
  if (q) out.q = q;
  const sort = oneOf(raw.sort, TASK_SORTS);
  if (sort && sort !== "oldest") out.sort = sort;
  return out;
}

/** The server-side filters in use (not the view, the text or the sort). */
export function activeFilters(search: TasksSearch): number {
  return [search.status, search.assignee, search.creator].filter((value) => value !== undefined)
    .length;
}

/**
 * The `tasks` query's arguments for a search, in a fixed key order. "Mine" asks for the open
 * list and the Tasks page filters it to your tasks.
 */
export function tasksArgs(search: TasksSearch): TasksArgs {
  const view = search.view ?? "open";
  const status = search.status ?? (view === "done" ? "done" : view === "all" ? "all" : "open");
  const args: TasksArgs = { status };
  if (search.assignee) args.assignee = search.assignee;
  if (search.creator) args.creator = search.creator;
  args.sort = "created_asc";
  args.limit = TASKS_LIMIT;
  return args;
}

/** A task assigned to the current person. */
export function isMine(root: MessageView, me: { principal: string }): boolean {
  return root.task?.assignee === me.principal;
}

/** Words a row can be found by: its number, title, linked thread titles, labels and people. */
function haystack(summary: TaskSummary): string {
  const { root } = summary;
  const task = root.task;
  const labels = Object.entries(root.labels)
    .filter(([key]) => !key.startsWith("board."))
    .map(([key, value]) => `${key}=${value}`);
  return [
    `#${root.id}`,
    taskTitle(root, summary.title),
    ...(summary.linked?.threads.map((thread) => thread.title) ?? []),
    ...labels,
    task?.createdBy ?? "",
    task?.assignee ?? "",
  ]
    .join("\n")
    .toLowerCase();
}

/** Rows whose number, title, linked thread titles, labels or people contain every query word. */
export function filterByText(
  list: readonly TaskSummary[],
  query: string | undefined,
): TaskSummary[] {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((summary) => {
    const hay = haystack(summary);
    return words.every((word) => hay.includes(word));
  });
}

function updatedAt(summary: TaskSummary): number {
  return Math.max(summary.root.task?.updatedAt ?? 0, summary.lastActivityAt);
}

function number(summary: TaskSummary): number {
  const n = Number(summary.root.id);
  // A task still on its way to the server has no number yet: it sorts as the newest.
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/** Rows in the chosen order. The server sends them oldest first. */
export function sortTasks(list: readonly TaskSummary[], sort: TaskSort): TaskSummary[] {
  const rows = [...list];
  switch (sort) {
    case "oldest":
      return rows.sort((a, b) => number(a) - number(b));
    case "newest":
      return rows.sort((a, b) => number(b) - number(a));
    case "updated":
      return rows.sort((a, b) => updatedAt(b) - updatedAt(a) || number(b) - number(a));
  }
}

export interface TaskGroup {
  key: TaskState;
  label: string;
  entries: TaskSummary[];
}

/** Open work first, the most urgent on top, then finished work. */
export const GROUP_ORDER: readonly { state: TaskState; label: string }[] = [
  { state: "backlog", label: "Backlog" },
  { state: "todo", label: "Todo" },
  { state: "in_progress", label: "In Progress" },
  { state: "in_review", label: "In Review" },
  { state: "done", label: "Done" },
  { state: "canceled", label: "Canceled" },
];

/**
 * Rows grouped by state, in GROUP_ORDER, keeping each group's order. Empty groups are left
 * out. A list of one state is one group without a header (label "").
 */
export function groupTasks(list: readonly TaskSummary[]): TaskGroup[] {
  const groups = GROUP_ORDER.map(({ state, label }) => ({
    key: state,
    label,
    entries: list.filter((summary) => summary.root.task?.status === state),
  })).filter((group) => group.entries.length > 0);
  if (groups.length === 1) return [{ ...groups[0]!, label: "" }];
  return groups;
}

/** Open blockers shown below a task's title. */
export function taskRowReason(root: MessageView): string | null {
  const blockers =
    root.task?.blockedBy.filter((b) => b.status !== "done" && b.status !== "canceled") ?? [];
  return blockers.length ? `Blocked by ${blockers.map((b) => `#${b.id}`).join(", ")}` : null;
}
