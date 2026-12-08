// The Tasks page's view, filters and sort, kept in the URL, and the pure helpers that turn a
// loaded list into what the page shows. After t3code@cba2f06 apps/web/src/components/issue/
// IssuesPage.tsx (search params) and pullRequest/pullRequestList.logic.ts (groups).
import { TASK_STATES, type MessageView, type TaskState } from "~/lib/board";

import { TASKS_LIMIT, type TaskSummary, type TasksArgs } from "./queries";
import { taskTitle } from "./task-title";

export const TASK_VIEWS = ["open", "mine", "done", "all"] as const;
export type TaskListView = (typeof TASK_VIEWS)[number];

export const TASK_SORTS = ["oldest", "newest", "updated", "lease"] as const;
export type TaskSort = (typeof TASK_SORTS)[number];

export const TASK_SORT_LABELS: Record<TaskSort, string> = {
  oldest: "Oldest first",
  newest: "Newest first",
  updated: "Recently updated",
  lease: "Lease ending soon",
};

/** The Tasks page's own search params. Defaults are left out, so the URL stays short. */
export interface TasksSearch {
  /** Open (default), Mine, Done or All. */
  view?: Exclude<TaskListView, "open">;
  /** One exact state, from the Filter menu. Wins over the view's states. */
  state?: TaskState;
  /** Assigned to this actor. */
  assignee?: string;
  /** Owned by this principal. */
  owner?: string;
  /** Claimed now by this actor. */
  claimedBy?: string;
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
  const state = oneOf(raw.state, TASK_STATES);
  if (state) out.state = state;
  const assignee = text(raw.assignee, 200);
  if (assignee) out.assignee = assignee;
  const owner = text(raw.owner, 200);
  if (owner) out.owner = owner;
  const claimedBy = text(raw.claimedBy, 200);
  if (claimedBy) out.claimedBy = claimedBy;
  const q = text(raw.q, 200);
  if (q) out.q = q;
  const sort = oneOf(raw.sort, TASK_SORTS);
  if (sort && sort !== "oldest") out.sort = sort;
  return out;
}

/** The search keys the Tasks page owns, for clearing them all at once. */
export const TASKS_SEARCH_KEYS = [
  "view",
  "state",
  "assignee",
  "owner",
  "claimedBy",
  "q",
  "sort",
] as const satisfies readonly (keyof TasksSearch)[];

/** The server-side filters in use (not the view, the text or the sort). */
export function activeFilters(search: TasksSearch): number {
  return [search.state, search.assignee, search.owner, search.claimedBy].filter(
    (value) => value !== undefined,
  ).length;
}

/**
 * The `tasks` query's arguments for a search, in one fixed key order so the loader and the
 * page share a cache key. "Mine" asks for the open list and filters it here.
 */
export function tasksArgs(search: TasksSearch): TasksArgs {
  const view = search.view ?? "open";
  const state = search.state ?? (view === "done" ? "completed" : view === "all" ? "all" : "open");
  const args: TasksArgs = { state };
  if (search.assignee) args.for = search.assignee;
  if (search.owner) args.owner = search.owner;
  if (search.claimedBy) args.claimedBy = search.claimedBy;
  args.limit = TASKS_LIMIT;
  return args;
}

/** An actor or principal that belongs to this person: themselves or one of their agents. */
export function isOwnActor(actor: string | null | undefined, principal: string): boolean {
  return Boolean(actor && (actor === principal || actor.startsWith(`${principal}+`)));
}

/** A task that is yours: you own it, or it is assigned to or claimed by you or your agents. */
export function isMine(root: MessageView, me: { principal: string }): boolean {
  const task = root.task;
  if (!task) return false;
  return (
    task.owner === me.principal ||
    isOwnActor(task.for, me.principal) ||
    isOwnActor(task.claim?.actor, me.principal)
  );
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
    task?.owner ?? "",
    task?.for ?? "",
    task?.claim?.actor ?? "",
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

function leaseEnd(summary: TaskSummary): number {
  return summary.root.task?.claim?.until ?? Number.POSITIVE_INFINITY;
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
    case "lease":
      return rows.sort((a, b) => leaseEnd(a) - leaseEnd(b) || number(a) - number(b));
  }
}

export interface TaskGroup {
  key: TaskState;
  label: string;
  entries: TaskSummary[];
}

/** Open work first, the most urgent on top, then finished work. */
export const GROUP_ORDER: readonly { state: TaskState; label: string }[] = [
  { state: "blocked", label: "Needs attention" },
  { state: "claimed", label: "In progress" },
  { state: "ready", label: "Ready" },
  { state: "waiting", label: "Waiting" },
  { state: "completed", label: "Completed" },
  { state: "failed", label: "Failed" },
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
    entries: list.filter((summary) => summary.root.task?.state === state),
  })).filter((group) => group.entries.length > 0);
  if (groups.length === 1) return [{ ...groups[0]!, label: "" }];
  return groups;
}

/** The state-specific context shown below a task's title. */
export function taskRowReason(root: MessageView): string | null {
  const task = root.task;
  if (!task) return null;
  if (task.state === "waiting" && task.needs.length > 0) {
    return `Waiting for ${task.needs.map((id) => `#${id}`).join(", ")}`;
  }
  if (task.state === "blocked") return task.hold?.reason || null;
  if (task.state === "failed") return task.reason || null;
  return null;
}
