// Message search for the quick switcher and the link picker: Postgres full-text search over the
// messages you can read. Every word must match; the last one is matched as a prefix while typing.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useDeferredValue } from "react";

import { boardQuery } from "~/data/board-query";
import { api, type FunctionReturnType } from "~/lib/api";

export type SearchResult = FunctionReturnType<typeof api.board.search>[number];

/** Shorter queries are not sent; the switcher's other groups still match them. */
export const SEARCH_MIN_LENGTH = 2;
/** The server's limit on a query's length. */
export const SEARCH_MAX_LENGTH = 200;
const SEARCH_LIMIT = 20;
const DEBOUNCE_MS = 250;

/**
 * The search as typed so far, with the last word as a prefix: every word must match on the
 * server, so "deploy fai" finds "deploy failed" while you type. Adds `*` to the last word only
 * when the text does not end in a space, no phrase is open, the word is not excluded (-word) or
 * already a prefix, and it ends in at least 2 letters or digits.
 */
export function asYouType(text: string): string {
  if (text === "" || /\s$/.test(text)) return text;
  if ((text.match(/"/g)?.length ?? 0) % 2 === 1) return text;
  const last = text.split(/\s/).at(-1) ?? "";
  if (last.startsWith("-") || last.endsWith("*")) return text;
  return /[\p{L}\p{N}]{2}$/u.test(last) ? `${text}*` : text;
}

export interface MessageSearch {
  results: SearchResult[];
  /** Typing has not settled, or the newest query has not answered yet. */
  pending: boolean;
  failed: boolean;
}

/**
 * Searches messages as you type: waits 250ms after the last key, keeps the previous results on
 * screen while the next ones load, and sends nothing for queries under 2 characters. The last
 * word is a prefix (asYouType).
 */
export function useMessageSearch(board: string, query: string): MessageSearch {
  const text = query.trim().slice(0, SEARCH_MAX_LENGTH);
  const [debounced] = useDebouncedValue(text, { wait: DEBOUNCE_MS });
  const settled = useDeferredValue(debounced);
  const active = settled.length >= SEARCH_MIN_LENGTH;
  const result = useQuery({
    ...boardQuery(
      api.board.search,
      active ? { board, q: asYouType(settled), limit: SEARCH_LIMIT } : "skip",
    ),
    // Each query typed is a full-text search on the server; drop the ones left behind soon.
    // keepPreviousData already keeps the last results on screen while the next load.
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
