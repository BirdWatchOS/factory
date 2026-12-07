// Reads the channel and thread screens share. Built like data/queries.ts, so a loader and a
// component use the same cache key.
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";

import { q } from "~/data/queries";
import { api } from "~/lib/api";

/** How many results the channel search shows. */
export const CHANNEL_SEARCH_LIMIT = 20;

export const chatQueries = {
  /**
   * Full-text search inside one channel (roots and replies), best match first. `text` null
   * skips it: a disabled Convex query still holds a live subscription, a skipped one does not.
   * Closed searches leave the cache after a few seconds instead of staying subscribed.
   */
  channelSearch: (board: string, channel: string, text: string | null) => ({
    ...convexQuery(
      api.board.search,
      text === null ? "skip" : { board, q: text, channel, limit: CHANNEL_SEARCH_LIMIT },
    ),
    gcTime: 5_000,
  }),
};

export type SearchResult = FunctionReturnType<typeof api.board.search>[number];

/**
 * Display names by actor ("Toan Nguyen", "claude via Toan Nguyen"), from the mentionables list.
 * Empty until it loads; rows fall back to the handle in the actor ID.
 */
export function useActorNames(): ReadonlyMap<string, string> {
  const { data } = useQuery({ ...q.mentionables(), select: namesByActor });
  return data ?? EMPTY_NAMES;
}

const EMPTY_NAMES: ReadonlyMap<string, string> = new Map();

function namesByActor(
  list: FunctionReturnType<typeof api.board.mentionables>,
): ReadonlyMap<string, string> {
  return new Map(list.map((m) => [m.actor, m.name]));
}
