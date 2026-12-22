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

/** Letters and digits in a word. */
const wordChars = (word: string) => word.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/**
 * The search as typed so far, with the last word as a prefix: every word must match on the
 * server, so "deploy fai" finds "deploy failed" while you type. The text is trimmed and cut to
 * the server's 200 characters. A last word just begun (one letter, or a lone "-") is left out
 * until it has two, so "deploy f" still shows what "deploy" found. A last word of one digit is
 * sent as a whole word: a number is usually typed whole, and "filler 2" must find "filler 2",
 * not every "filler". Then `*` goes on the last word when no phrase is open, the word is not
 * excluded (-word) or already a prefix, it ends in at least 2 letters or digits, and the `*` fits
 * in the 200 characters.
 *
 * With `keepShortWord`, a last word of one letter or digit is sent as a whole word instead
 * (the link picker: "link B" must find "link B", not every "link").
 */
export function asYouType(
  text: string,
  { keepShortWord = false }: { keepShortWord?: boolean } = {},
): string {
  let query = text.trim().slice(0, SEARCH_MAX_LENGTH).trimEnd();
  if ((query.match(/"/g)?.length ?? 0) % 2 === 1) return query;
  let last = query.split(/\s/).at(-1) ?? "";
  const kept =
    (keepShortWord && !last.startsWith("-") && wordChars(last) === 1) || /^\p{N}$/u.test(last);
  if (last !== query && !last.endsWith("*") && wordChars(last) < 2 && !kept) {
    query = query.slice(0, query.length - last.length).trimEnd();
    last = query.split(/\s/).at(-1) ?? "";
  }
  if (last.startsWith("-") || last.endsWith("*") || query.length >= SEARCH_MAX_LENGTH) {
    return query;
  }
  return /[\p{L}\p{N}]{2}$/u.test(last) ? `${query}*` : query;
}

export interface MessageSearch {
  results: SearchResult[];
  /** How many messages match in all, up to 1,000; more than `results` holds when the list is cut. */
  total: number;
  /** More messages match than `total` counts. */
  totalCapped: boolean;
  /** Typing has not settled, or the newest query has not answered yet. */
  pending: boolean;
  failed: boolean;
}

/**
 * Searches messages as you type: waits 250ms after the last key, keeps the previous results on
 * screen while the next ones load, and sends nothing for queries under 2 characters. The last
 * word is a prefix (asYouType, with its options). `pending` stays true while the results on
 * screen answer an older query. `total` counts the matches (up to 1,000, `totalCapped` past
 * that), so a caller can say the list is cut.
 */
export function useMessageSearch(
  board: string,
  query: string,
  options: { keepShortWord?: boolean } = {},
): MessageSearch {
  const text = query.trim();
  const [debounced] = useDebouncedValue(text, { wait: DEBOUNCE_MS });
  const settled = useDeferredValue(debounced);
  const active = settled.length >= SEARCH_MIN_LENGTH;
  const result = useQuery({
    ...boardQuery(
      api.board.searchWithTotal,
      active ? { board, q: asYouType(settled, options), limit: SEARCH_LIMIT } : "skip",
    ),
    // Each query typed is a full-text search on the server; drop the ones left behind soon.
    // keepPreviousData already keeps the last results on screen while the next load.
    gcTime: 5_000,
    placeholderData: keepPreviousData,
  });
  const wanted = text.length >= SEARCH_MIN_LENGTH;
  if (!wanted) return { results: [], total: 0, totalCapped: false, pending: false, failed: false };
  const results = result.data?.results ?? [];
  return {
    results,
    total: Math.max(result.data?.total ?? 0, results.length),
    totalCapped: result.data?.totalCapped ?? false,
    pending: text !== settled || result.isPending || result.isPlaceholderData,
    failed: result.isError,
  };
}
