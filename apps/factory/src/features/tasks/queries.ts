// Task queries shared by the Tasks page's loader and its components, so both use one cache key.
import { convexQuery } from "@convex-dev/react-query";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "~/lib/api";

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
export const OPEN_TASKS_ARGS: TasksArgs = { state: "open", limit: TASKS_LIMIT };

export const taskQueries = {
  /** One list of task threads, by number, with the board's task counts. */
  list: (board: string, args: TasksArgs) => convexQuery(api.board.tasks, { board, ...args }),
  /** The board's open tasks, for pickers and counts. */
  open: (board: string) => convexQuery(api.board.tasks, { board, ...OPEN_TASKS_ARGS }),
};
