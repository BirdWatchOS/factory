// Task queries for the Tasks page, Activity and task pickers, with shared cache keys.
import { boardQuery } from "~/data/board-query";
import { api, type FunctionArgs, type FunctionReturnType } from "~/lib/api";

/** The `tasks` query's arguments, without the board. */
export type TasksArgs = Omit<FunctionArgs<typeof api.board.tasks>, "board">;
export type TasksPage = FunctionReturnType<typeof api.board.tasks>;
export type TaskSummary = TasksPage["tasks"][number];

/** The most rows the server returns for one page. */
export const TASKS_LIMIT = 200;

/**
 * The board's open tasks, newest change first: the blocker pickers and the New task dialog read
 * this one subscription.
 */
export const OPEN_TASKS_ARGS: TasksArgs = { status: "open", limit: TASKS_LIMIT };

/** The board's most recently changed tasks of every status: the labels menu lists their labels. */
export const RECENT_TASKS_ARGS: TasksArgs = { status: "all", limit: TASKS_LIMIT };

/** Every task's counts per status and priority, without filters: the Tasks page's header line. */
export const BOARD_COUNTS_ARGS: TasksArgs = { status: "all", limit: 1 };

export const taskQueries = {
  /** One page of task threads with the counts for its filters. */
  list: (board: string, args: TasksArgs) => boardQuery(api.board.tasks, { board, ...args }),
  /** The board's open tasks, for pickers. */
  open: (board: string) => boardQuery(api.board.tasks, { board, ...OPEN_TASKS_ARGS }),
  /** The board's recent tasks of every status, for the labels menu. */
  labels: (board: string) => boardQuery(api.board.tasks, { board, ...RECENT_TASKS_ARGS }),
  /** The board's task counts, unfiltered. */
  counts: (board: string) => boardQuery(api.board.tasks, { board, ...BOARD_COUNTS_ARGS }),
};
