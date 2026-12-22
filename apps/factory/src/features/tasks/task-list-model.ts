// The Tasks page's view, filters, sort and grouping, kept in the URL, and the pure helpers that
// turn them into the server's task queries: one per status (or priority) group, each paging on
// its own, and one for the counts. Linear is the model (docs/plans/board/04-tasks.md).
// After t3code@cba2f06 apps/web/src/components/issue/IssuesPage.tsx (search params) and
// pullRequest/pullRequestList.logic.ts (groups).
import { labelText } from "~/components/label-chips";
import { PRIORITY_LIST_ORDER, taskPriorityLabel } from "~/components/task-priority";
import { taskStatusLabel } from "~/components/task-status";
import { TASK_STATUS_IDS, type MessageView, type TaskPriority, type TaskStatus } from "~/lib/board";

import type { TasksArgs, TasksPage } from "./queries";

export const TASK_VIEWS = ["active", "backlog", "all"] as const;
export type TaskListView = (typeof TASK_VIEWS)[number];

export const VIEW_LABELS: Record<TaskListView, string> = {
  active: "Active",
  backlog: "Backlog",
  all: "All",
};

/** The statuses each view shows. */
export const VIEW_STATUSES: Record<TaskListView, readonly TaskStatus[]> = {
  active: ["todo", "in_progress", "in_review"],
  backlog: ["backlog"],
  all: TASK_STATUS_IDS,
};

export const TASK_SORTS = [
  "updated",
  "priority",
  "created",
  "created_asc",
  "status_changed",
] as const;
export type TaskSort = (typeof TASK_SORTS)[number];

export const TASK_SORT_LABELS: Record<TaskSort, string> = {
  updated: "Updated",
  priority: "Priority",
  created: "Created, newest first",
  created_asc: "Created, oldest first",
  status_changed: "Status changed",
};

export const TASK_GROUPINGS = ["status", "priority"] as const;
export type TaskGrouping = (typeof TASK_GROUPINGS)[number];

/** Rows a group loads at a time; "Show 50 more" loads the next page. */
export const GROUP_PAGE = 50;

/** The Tasks page's own search params. Defaults are left out, so the URL stays short. */
export interface TasksSearch {
  /** Active (default), Backlog or All. */
  view?: Exclude<TaskListView, "active">;
  /** Assigned to me. */
  mine?: true;
  /** Only these statuses (the Filter menu), within the view. */
  status?: TaskStatus[];
  /** Only these priorities. */
  priority?: TaskPriority[];
  /** Assigned to this person (a principal), "me" or "none". */
  assignee?: string;
  /** Created by this person. */
  creator?: string;
  /** One label, as key=value (or just key). */
  label?: string;
  /** Only tasks with an open blocker. */
  blocked?: true;
  /** Only tasks an agent is working on, or whose last agent run failed. */
  run?: "active" | "failed";
  /** Find: full-text search on the server. */
  q?: string;
  /** Updated is the default. */
  sort?: Exclude<TaskSort, "updated">;
  /** Status is the default. */
  group?: Exclude<TaskGrouping, "status">;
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

/** A comma list of known values, in the options' order, without repeats; undefined when empty. */
function someOf<T extends string>(value: unknown, options: readonly T[]): T[] | undefined {
  if (typeof value !== "string" && !Array.isArray(value)) return undefined;
  const raw = (Array.isArray(value) ? value.join(",") : value).split(",");
  const picked = options.filter((option) => raw.includes(option));
  return picked.length > 0 ? picked : undefined;
}

const flag = (value: unknown) => value === 1 || value === "1" || value === true;

/** Reads the Tasks page's params from the URL, dropping anything malformed or default. */
export function validateTasksSearch(raw: Record<string, unknown>): TasksSearch {
  const out: TasksSearch = {};
  const view = oneOf(raw.view, TASK_VIEWS);
  if (view && view !== "active") out.view = view;
  if (flag(raw.mine)) out.mine = true;
  const status = someOf(raw.status, TASK_STATUS_IDS);
  if (status) out.status = status;
  const priority = someOf(raw.priority, PRIORITY_LIST_ORDER);
  if (priority) out.priority = priority;
  const assignee = text(raw.assignee, 200);
  if (assignee) out.assignee = assignee;
  const creator = text(raw.creator, 200);
  if (creator) out.creator = creator;
  const label = text(raw.label, 200);
  if (label) out.label = label;
  if (flag(raw.blocked)) out.blocked = true;
  const run = oneOf(raw.run, ["active", "failed"] as const);
  if (run) out.run = run;
  const q = text(raw.q, 200);
  if (q) out.q = q;
  const sort = oneOf(raw.sort, TASK_SORTS);
  if (sort && sort !== "updated") out.sort = sort;
  const group = oneOf(raw.group, TASK_GROUPINGS);
  if (group && group !== "status") out.group = group;
  return out;
}

/**
 * A change to the params in the URL's form: comma lists for status and priority, 1 for a flag.
 * Keys left out of `patch` stay out; undefined removes a param.
 */
export function urlPatch(patch: Partial<TasksSearch>): Record<string, string | number | undefined> {
  const out: Record<string, string | number | undefined> = {};
  for (const [key, value] of Object.entries(patch)) {
    out[key] = Array.isArray(value)
      ? value.length > 0
        ? value.join(",")
        : undefined
      : value === true
        ? 1
        : value;
  }
  return out;
}

/** The filters in use (not the view, the Assigned to me toggle, the text, sort or grouping). */
export function activeFilters(search: TasksSearch): number {
  return [
    search.status,
    search.priority,
    search.assignee,
    search.creator,
    search.label,
    search.blocked,
    search.run,
  ].filter((value) => value !== undefined).length;
}

/** The filters cleared: what Clear filters writes. */
export const NO_FILTERS: Partial<TasksSearch> = {
  status: undefined,
  priority: undefined,
  assignee: undefined,
  creator: undefined,
  label: undefined,
  blocked: undefined,
  run: undefined,
};

/** The statuses the page shows: the view's, narrowed by the Status filter. */
export function shownStatuses(search: TasksSearch): TaskStatus[] {
  const view = VIEW_STATUSES[search.view ?? "active"];
  return search.status ? view.filter((status) => search.status!.includes(status)) : [...view];
}

/** "area=db" -> { area: "db" }; "urgent" -> { urgent: "" }. */
export function labelFilter(label: string): Record<string, string> {
  const at = label.indexOf("=");
  return at < 0 ? { [label]: "" } : { [label.slice(0, at)]: label.slice(at + 1) };
}

/** The Label filter's value as the board shows labels: "area=db" -> "area: db". */
export function labelFilterText(label: string): string {
  const [entry] = Object.entries(labelFilter(label));
  return entry ? labelText(entry[0], entry[1]) : label;
}

/**
 * Every filter but status, priority and paging, in a fixed key order, so equal searches share one
 * cache entry.
 */
function filterArgs(search: TasksSearch): TasksArgs {
  const args: TasksArgs = {};
  const assignee = search.mine ? "me" : search.assignee;
  if (assignee) args.assignee = assignee;
  if (search.creator) args.creator = search.creator;
  if (search.label) args.labels = labelFilter(search.label);
  if (search.blocked) args.blocked = true;
  if (search.run) args.run = search.run;
  if (search.q) args.q = search.q;
  if (search.sort) args.sort = search.sort;
  return args;
}

/** A status list as the server reads it; a status list that is every status is "all". */
function statusArg(statuses: readonly TaskStatus[]): string {
  return statuses.length === TASK_STATUS_IDS.length ? "all" : statuses.join(",");
}

/**
 * The counts query: one row, every filter. Its status counts (every filter but status) count the
 * status groups and the views; its priority counts (every filter but priority) count the
 * priority groups.
 */
export function countsArgs(search: TasksSearch): TasksArgs {
  const statuses = shownStatuses(search);
  return {
    status: statusArg(statuses.length > 0 ? statuses : VIEW_STATUSES[search.view ?? "active"]),
    ...(search.priority ? { priority: search.priority.join(",") } : {}),
    ...filterArgs(search),
    limit: 1,
  };
}

/**
 * The sort of a status group. Done and Canceled list the newest finished first, as in Linear,
 * when the sort is Updated (the default): a task's status change into Done or Canceled is when it
 * finished (completed_at, canceled_at), so editing an old finished task does not move it up.
 */
export function groupSort(search: TasksSearch, status: TaskStatus): TaskSort | undefined {
  if (search.sort) return search.sort;
  return status === "done" || status === "canceled" ? "status_changed" : undefined;
}

/** One group's first page: that status (or priority) with every other filter. */
export function groupArgs(search: TasksSearch, group: TaskListGroup): TasksArgs {
  const statuses = shownStatuses(search);
  if (group.kind === "status") {
    const sort = groupSort(search, group.key);
    const { sort: _sort, ...rest } = filterArgs(search);
    return {
      status: group.key,
      ...(search.priority ? { priority: search.priority.join(",") } : {}),
      ...rest,
      ...(sort ? { sort } : {}),
      limit: GROUP_PAGE,
    };
  }
  return {
    status: statusArg(statuses),
    priority: group.key,
    ...filterArgs(search),
    limit: GROUP_PAGE,
  };
}

/** Linear puts started work first: In Review, In Progress, Todo, Backlog, Done, Canceled. */
export const STATUS_GROUP_ORDER: readonly TaskStatus[] = [
  "in_review",
  "in_progress",
  "todo",
  "backlog",
  "done",
  "canceled",
];

export type TaskListGroup =
  | { kind: "status"; key: TaskStatus; label: string; count: number; collapsedAtFirst: boolean }
  | {
      kind: "priority";
      key: TaskPriority;
      label: string;
      count: number;
      collapsedAtFirst: boolean;
    };

/**
 * The groups the page shows, in order, with the server's counts. Empty groups are left out. In
 * All, Done and Canceled start collapsed.
 */
export function listGroups(
  search: TasksSearch,
  counts: Pick<TasksPage, "counts" | "priorityCounts">,
): TaskListGroup[] {
  const statuses = shownStatuses(search);
  if (search.group === "priority") {
    const priorities = search.priority ?? PRIORITY_LIST_ORDER;
    return PRIORITY_LIST_ORDER.filter((p) => priorities.includes(p))
      .map((key) => ({
        kind: "priority" as const,
        key,
        label: taskPriorityLabel(key),
        count: statuses.length === 0 ? 0 : counts.priorityCounts[key],
        collapsedAtFirst: false,
      }))
      .filter((group) => group.count > 0);
  }
  return STATUS_GROUP_ORDER.filter((s) => statuses.includes(s))
    .map((key) => ({
      kind: "status" as const,
      key,
      label: taskStatusLabel(key),
      count: counts.counts[key],
      collapsedAtFirst: search.view === "all" && (key === "done" || key === "canceled"),
    }))
    .filter((group) => group.count > 0);
}

/**
 * The counts beside the views (Active, Backlog, All). The counts query applies every filter but
 * status, so with a Status filter on, each view counts only the picked statuses it shows, as its
 * groups do.
 */
export function viewCounts(
  search: Pick<TasksSearch, "status">,
  counts: TasksPage["counts"],
): Record<TaskListView, number> {
  const count = (view: TaskListView) =>
    VIEW_STATUSES[view]
      .filter((status) => !search.status || search.status.includes(status))
      .reduce((sum, status) => sum + counts[status], 0);
  if (!search.status) return { active: counts.active, backlog: counts.backlog, all: counts.all };
  return { active: count("active"), backlog: count("backlog"), all: count("all") };
}

/**
 * The counts the header line words, with the page's filters: the counts query applies every
 * filter but status, so a Status filter on drops the statuses it leaves out, as the views do.
 */
export function filteredCounts(
  search: Pick<TasksSearch, "status">,
  counts: TasksPage["counts"],
): TasksPage["counts"] {
  if (!search.status) return counts;
  const picked = search.status;
  const next = { ...counts };
  for (const status of TASK_STATUS_IDS) if (!picked.includes(status)) next[status] = 0;
  next.active = VIEW_STATUSES.active.reduce((sum, status) => sum + next[status], 0);
  next.all = TASK_STATUS_IDS.reduce((sum, status) => sum + next[status], 0);
  return next;
}

/** The header line: "12 active · 3 in review · 4 backlog", from the counts it is given. */
export function taskSummary(counts: TasksPage["counts"] | undefined): string | undefined {
  if (!counts) return undefined;
  if (counts.active === 0 && counts.backlog === 0) return "No active tasks";
  const parts = [`${counts.active} active`];
  if (counts.in_review > 0) parts.push(`${counts.in_review} in review`);
  if (counts.backlog > 0) parts.push(`${counts.backlog} backlog`);
  return parts.join(" · ");
}

/**
 * The header line in All, which lists every status: "12 active · 3 in review · 4 backlog · 7
 * done · 68 canceled", leaving out what is 0 ("68 canceled"); "No tasks" when nothing is left.
 */
export function allSummary(counts: TasksPage["counts"]): string {
  const parts: string[] = [];
  if (counts.active > 0) parts.push(`${counts.active} active`);
  if (counts.in_review > 0) parts.push(`${counts.in_review} in review`);
  if (counts.backlog > 0) parts.push(`${counts.backlog} backlog`);
  if (counts.done > 0) parts.push(`${counts.done} done`);
  if (counts.canceled > 0) parts.push(`${counts.canceled} canceled`);
  return parts.length > 0 ? parts.join(" · ") : "No tasks";
}

/** The filters as the Filter menu names them, in its order. */
const FILTER_NAMES: readonly (readonly [keyof TasksSearch, string])[] = [
  ["status", "Status"],
  ["priority", "Priority"],
  ["assignee", "Assignee"],
  ["creator", "Creator"],
  ["label", "Label"],
  ["blocked", "Blocked"],
  ["run", "Agent"],
];

/** "the Priority filter", "the Priority and Label filters", "the Status, Priority and Label filters". */
function filterWords(names: readonly string[]): string {
  if (names.length === 1) return `the ${names[0]} filter`;
  return `the ${names.slice(0, -1).join(", ")} and ${names.at(-1)} filters`;
}

/**
 * What narrows the list, in words: "“db”", "“db” with the Priority filter", "the Priority and
 * Label filters". The Assigned to me toggle counts as a filter of that name. Null: nothing does.
 */
export function narrowedBy(search: TasksSearch): string | null {
  const names = [
    ...(search.mine ? ["Assigned to me"] : []),
    ...FILTER_NAMES.filter(([key]) => search[key] !== undefined).map(([, name]) => name),
  ];
  if (search.q)
    return names.length > 0 ? `“${search.q}” with ${filterWords(names)}` : `“${search.q}”`;
  return names.length > 0 ? filterWords(names) : null;
}

/** "1 task", "4 tasks". */
function tasksWord(count: number, kind: string): string {
  return `${count} ${kind}${kind ? " " : ""}${count === 1 ? "task" : "tasks"}`;
}

/**
 * The header line for the page's search: the counts with its find text and filters. In Active
 * and Backlog it sums up the active and backlog tasks (taskSummary); in All, which lists every
 * status, every task it shows (allSummary). When the find text or filters leave none, it never
 * says "No active tasks", which speaks of the whole board, but names what hides them: how many
 * when only the Status filter does ("None of the 4 active tasks match the Status filter": the
 * counts query applies every filter but status), else the text and the filters ("No tasks match
 * “db” with the Priority filter"). It agrees with the view counts and the empty list.
 */
export function headerSummary(
  search: TasksSearch,
  counts: TasksPage["counts"],
): string | undefined {
  const all = search.view === "all";
  const shown = filteredCounts(search, counts);
  const narrowed = narrowedBy(search);
  const any = all ? shown.all > 0 : shown.active > 0 || shown.backlog > 0;
  if (narrowed === null || any) return all ? allSummary(shown) : taskSummary(shown);
  const hidden = all ? counts.all : counts.active + counts.backlog;
  if (search.status && hidden > 0) {
    const kind = all
      ? ""
      : counts.backlog === 0
        ? "active"
        : counts.active === 0
          ? "backlog"
          : "active and backlog";
    return hidden === 1
      ? `The 1 ${kind}${kind ? " " : ""}task doesn't match the Status filter`
      : `None of the ${tasksWord(hidden, kind)} match the Status filter`;
  }
  const scope = all ? "tasks" : "active or backlog tasks";
  const { mine, ...others } = search;
  if (mine && narrowedBy(others) === null) return `No ${scope} are assigned to you`;
  return `No ${scope} match ${narrowed}`;
}

/**
 * A task's open blockers, as the Blocked flag names them: the readable ones by number, and the
 * ones in channels you cannot read ("a private task", "2 private tasks"), never by number. Empty
 * when nothing open blocks the task, so the flag never shows without a reason.
 */
function blockerWords(root: MessageView): string[] {
  const task = root.task;
  if (!task) return [];
  const ids = task.blockedBy
    .filter((b) => b.status !== "done" && b.status !== "canceled")
    .map((b) => `#${b.id}`);
  const hidden = task.privateBlockers ?? 0;
  if (hidden === 0) return ids;
  return [...ids, hidden === 1 ? "a private task" : `${hidden} private tasks`];
}

/** Open blockers shown on a task's row: "Blocked by #9, #11", "Blocked by a private task". */
export function taskRowReason(root: MessageView): string | null {
  const words = blockerWords(root);
  return words.length ? `Blocked by ${words.join(", ")}` : null;
}

/** The row's shorter flag: "Blocked #9, #11", "Blocked #9, a private task", "Blocked by a private task". */
export function taskRowFlag(root: MessageView): string | null {
  const words = blockerWords(root);
  if (words.length === 0) return null;
  return `${words[0]!.startsWith("#") ? "Blocked" : "Blocked by"} ${words.join(", ")}`;
}

/** What the empty list says, and what its button does (section 14 of the build design). */
export type EmptyKind = "find" | "find-filters" | "filters" | "mine" | TaskListView;

export function emptyKind(search: TasksSearch): EmptyKind {
  const filtered = activeFilters(search) > 0;
  if (search.q) return filtered ? "find-filters" : "find";
  if (filtered) return "filters";
  if (search.mine) return "mine";
  return search.view ?? "active";
}

/** The tasks a view lists, for the empty list: "active tasks", "backlog tasks", "tasks". */
function viewTasks(view: TaskListView): string {
  return view === "all" ? "tasks" : `${view} tasks`;
}

/** What the empty list says: in the view's own words, naming what hides its tasks. */
export function emptyText(kind: EmptyKind, search: TasksSearch = {}): string {
  const scope = viewTasks(search.view ?? "active");
  switch (kind) {
    case "find":
    case "find-filters":
    case "filters":
      return `No ${scope} match ${narrowedBy(search) ?? "these filters"}.`;
    case "mine":
      return search.view === "all"
        ? "Nothing is assigned to you."
        : `No ${scope} are assigned to you.`;
    case "active":
      return "No active tasks. Press C to create one.";
    case "backlog":
      return "Nothing in the backlog.";
    case "all":
      return "No tasks yet. Press C to create the first one.";
  }
}

/** Where the tasks the find text or filters let through are, when the view shows none of them. */
export interface EmptyElsewhere {
  /** The view that shows them. */
  view: TaskListView;
  /** "4 active tasks match." */
  text: string;
  /** Its button: "Show active tasks". */
  action: string;
}

/**
 * When the empty list's view (Active or Backlog) shows none of the tasks its find text and
 * filters let through but another view does, as Linear's view tabs count them: where they are
 * and a button to show them. The other of Active and Backlog first, else All for done and
 * canceled ones. `counts` are the view counts (viewCounts). Null: All, a view empty with nothing
 * narrowing it, or no task matches anywhere.
 */
export function emptyElsewhere(
  search: TasksSearch,
  counts: Record<TaskListView, number>,
): EmptyElsewhere | null {
  const view = search.view ?? "active";
  const kind = emptyKind(search);
  if (view === "all" || kind === view) return null;
  const verb = (count: number) =>
    kind === "mine"
      ? count === 1
        ? "is assigned to you"
        : "are assigned to you"
      : count === 1
        ? "matches"
        : "match";
  const other = view === "active" ? "backlog" : "active";
  if (counts[other] > 0) {
    return {
      view: other,
      text: `${tasksWord(counts[other], other)} ${verb(counts[other])}.`,
      action: `Show ${other} tasks`,
    };
  }
  const closed = counts.all - counts.active - counts.backlog;
  if (closed > 0) {
    return {
      view: "all",
      text: `${tasksWord(closed, "done or canceled")} ${verb(closed)}.`,
      action: "Show all tasks",
    };
  }
  return null;
}
