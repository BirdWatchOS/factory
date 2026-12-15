// Link-picker queries.
import { boardQuery } from "~/data/board-query";
import { api } from "~/lib/api";

/** How many of a channel's threads the link picker suggests before the person types. */
export const SUGGESTED_THREADS = 20;

export const linkQueries = {
  /** A channel's most recently active threads (never tasks), for the picker's suggestions. */
  recentThreads: (board: string, channel: string) =>
    boardQuery(api.board.threads, { board, channel, limit: SUGGESTED_THREADS }),
};
