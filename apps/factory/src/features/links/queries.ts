// Link-picker queries.
import { boardQuery } from "~/data/board-query";
import { api } from "~/lib/api";

/** How many of a channel's threads the link picker suggests before the person types. */
export const SUGGESTED_THREADS = 20;

export const linkQueries = {
  /** A channel's most recently active threads (never tasks), for the picker's suggestions. */
  recentThreads: (board: string, channel: string) =>
    boardQuery(api.board.threads, { board, channel, limit: SUGGESTED_THREADS }),
  /**
   * Recent (the roots opened last, as far as the person can still read them) and, for a root,
   * the tasks of the threads it links to (board.linkSuggestions).
   */
  suggestions: (board: string, root: string | null, recent: readonly string[]) =>
    boardQuery(api.board.linkSuggestions, {
      board,
      ...(root !== null ? { root } : {}),
      ...(recent.length > 0 ? { recent: [...recent] } : {}),
    }),
};
