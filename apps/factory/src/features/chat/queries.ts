// Channel search and the actor names used in channel and thread views. Both read through
// the shared board query cache.
import { useQuery } from "@tanstack/react-query";

import { boardQuery } from "~/data/board-query";
import { q } from "~/data/queries";
import { asYouType } from "~/features/search/queries";
import { useParams } from "~/lib/router";
import { api, type FunctionReturnType } from "~/lib/api";

import { NAMES_LOADING } from "./names-loading";

/** How many results the channel search shows. */
export const CHANNEL_SEARCH_LIMIT = 20;

export const chatQueries = {
  /**
   * Full-text search inside one channel (roots and replies), best match first: every word must
   * match, the last one as a prefix while typing (asYouType). It asks for one result more than it
   * shows, so the search knows when more match. `text` null
   * skips it: every closed search shares the one skipped cache entry, which fetches nothing.
   * Closed searches leave the cache after a few seconds instead of staying in it.
   */
  channelSearch: (board: string, channel: string, text: string | null) => ({
    ...boardQuery(
      api.board.search,
      text === null
        ? "skip"
        : { board, q: asYouType(text), channel, limit: CHANNEL_SEARCH_LIMIT + 1 },
    ),
    gcTime: 5_000,
  }),
};

export type SearchResult = FunctionReturnType<typeof api.board.search>[number];

/**
 * Display names by actor ("Toan Nguyen", "claude via Toan Nguyen"), from the mentionables list.
 * NAMES_LOADING until it loads: text falls back to the handle in the actor ID, and ActorName
 * shows a placeholder instead.
 */
export function useActorNames(): ReadonlyMap<string, string> {
  const { data, isError } = useQuery({
    ...q.mentionables(useParams().board),
    select: namesByActor,
  });
  // A list that failed to load leaves the handles: a placeholder would never go.
  return data ?? (isError ? NO_NAMES : NAMES_LOADING);
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();

function namesByActor(
  list: FunctionReturnType<typeof api.board.mentionables>,
): ReadonlyMap<string, string> {
  return new Map(list.map((m) => [m.actor, m.name]));
}
