// Message search for the quick switcher: Convex full-text search over the messages you can read.
import { convexQuery } from "@convex-dev/react-query";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@tanstack/react-pacer";
import type { FunctionReturnType } from "convex/server";
import { useDeferredValue } from "react";

import { api } from "~/lib/api";

export type SearchResult = FunctionReturnType<typeof api.board.search>[number];

/** Shorter queries are not sent; the switcher's other groups still match them. */
export const SEARCH_MIN_LENGTH = 2;
/** The server's limit on a query's length. */
export const SEARCH_MAX_LENGTH = 200;
const SEARCH_LIMIT = 20;
const DEBOUNCE_MS = 250;

export const searchQ = {
  /** Up to 20 messages matching `text`, best first; `channel` limits it to one channel. */
  messages: (board: string, text: string, channel?: string) =>
    convexQuery(api.board.search, {
      board,
      q: text.slice(0, SEARCH_MAX_LENGTH),
      limit: SEARCH_LIMIT,
      ...(channel ? { channel } : {}),
    }),
};

export interface MessageSearch {
  results: SearchResult[];
  /** Typing has not settled, or the newest query has not answered yet. */
  pending: boolean;
  failed: boolean;
}

/**
 * Searches messages as you type: waits 250ms after the last key, keeps the previous results on
 * screen while the next ones load, and sends nothing for queries under 2 characters.
 */
export function useMessageSearch(board: string, query: string): MessageSearch {
  const text = query.trim().slice(0, SEARCH_MAX_LENGTH);
  const [debounced] = useDebouncedValue(text, { wait: DEBOUNCE_MS });
  const settled = useDeferredValue(debounced);
  const active = settled.length >= SEARCH_MIN_LENGTH;
  const result = useQuery({
    ...convexQuery(api.board.search, active ? { board, q: settled, limit: SEARCH_LIMIT } : "skip"),
    // Each query typed is a live full-text search on the server; drop the ones left behind
    // soon. keepPreviousData already keeps the last results on screen while the next load.
    gcTime: 5_000,
    placeholderData: keepPreviousData,
  });
  const wanted = text.length >= SEARCH_MIN_LENGTH;
  if (!wanted) return { results: [], pending: false, failed: false };
  return {
    results: result.data ?? [],
    pending: text !== settled || result.isPending || result.isPlaceholderData,
    failed: result.isError,
  };
}
