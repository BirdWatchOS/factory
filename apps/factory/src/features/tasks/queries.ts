// Task queries for the Tasks page, Activity and task pickers, with shared cache keys.
import { boardQuery } from "~/data/board-query";
import { api, type FunctionArgs, type FunctionReturnType } from "~/lib/api";

/** The `tasks` query's arguments, without the board. */
export type TasksArgs = Omit<FunctionArgs<typeof api.board.tasks>, "board">;
export type TasksPage = FunctionReturnType<typeof api.board.tasks>;
export type TaskSummary = TasksPage["tasks"][number];

/** The most rows the server returns for one list; the Tasks page always asks for this many. */
export const TASKS_LIMIT = 200;

/**
 * Every open task, unfiltered. The Tasks page's default view, the "Mine" count and the needs
 * pickers all read this one subscription. Keys in this order, as tasksArgs builds them.
 */
export const OPEN_TASKS_ARGS: TasksArgs = {
  status: "open",
  sort: "created_asc",
  limit: TASKS_LIMIT,
};

export const taskQueries = {
  /** One list of task threads, by number, with the board's task counts. */
  list: (board: string, args: TasksArgs) => boardQuery(api.board.tasks, { board, ...args }),
  /** The board's open tasks, for pickers and counts. */
  open: (board: string) => boardQuery(api.board.tasks, { board, ...OPEN_TASKS_ARGS }),
};
