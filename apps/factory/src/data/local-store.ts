// The store optimistic updates read and write: the backend queries in the TanStack Query cache,
// by function and arguments. getQuery reads one result, getAllQueries lists every loaded copy
// of a function's query with its arguments, and setQuery replaces one result.
import { hashKey, type QueryClient, type QueryKey } from "@tanstack/react-query";

import { BOARD_QUERY, boardQueryKey } from "~/data/board-query";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "~/lib/api";

export interface OptimisticLocalStore {
  /** One query's result, or undefined when it is not loaded. */
  getQuery<Q extends FunctionReference<"query">>(
    query: Q,
    args: FunctionArgs<Q>,
  ): FunctionReturnType<Q> | undefined;
  /** Every cached copy of a function's query, with its arguments. */
  getAllQueries<Q extends FunctionReference<"query">>(
    query: Q,
  ): Array<{ args: FunctionArgs<Q>; value: FunctionReturnType<Q> | undefined }>;
  /** Replaces one query's result. undefined leaves it as it is. */
  setQuery<Q extends FunctionReference<"query">>(
    query: Q,
    args: FunctionArgs<Q>,
    value: FunctionReturnType<Q> | undefined,
  ): void;
}

/**
 * Shows a write's result before the server answers. It may run more than once for one write
 * (data/writes.ts), so it only reads and writes the store.
 */
export type OptimisticUpdate<Args> = (store: OptimisticLocalStore, args: Args) => void;

/** A query result as it was before a write changed it, to put back if the write fails. */
export interface Saved {
  queryKey: QueryKey;
  data: unknown;
}

function listQueries(
  queryClient: QueryClient,
  name: string,
): Array<{ queryKey: QueryKey; args: unknown; value: unknown }> {
  const out: Array<{ queryKey: QueryKey; args: unknown; value: unknown }> = [];
  for (const query of queryClient.getQueryCache().findAll({ queryKey: [BOARD_QUERY, name] })) {
    const args = query.queryKey[2];
    if (args === "skip") continue;
    out.push({ queryKey: query.queryKey, args, value: query.state.data });
  }
  return out;
}

/**
 * The store over the cache itself: setQuery writes at once. With `saved`, it first keeps each
 * query's earlier result there, once per query.
 */
export function cacheStore(
  queryClient: QueryClient,
  saved?: Map<string, Saved>,
): OptimisticLocalStore {
  return {
    getQuery: (query, args) => queryClient.getQueryData(boardQueryKey(query, args)),
    getAllQueries: (query) =>
      listQueries(queryClient, query.name).map(({ args, value }) => ({
        args: args as FunctionArgs<typeof query>,
        value: value as FunctionReturnType<typeof query> | undefined,
      })),
    setQuery: (query, args, value) => {
      if (value === undefined) return;
      const queryKey = boardQueryKey(query, args);
      const hash = hashKey(queryKey);
      if (saved && !saved.has(hash)) {
        saved.set(hash, { queryKey, data: queryClient.getQueryData(queryKey) });
      }
      queryClient.setQueryData(queryKey, value);
    },
  };
}

/**
 * A store that changes nothing: reads see the cache with this store's own writes on top, and
 * `touched` collects the key of every query it would change.
 */
export function draftStore(
  queryClient: QueryClient,
  touched: Map<string, QueryKey>,
): OptimisticLocalStore {
  const drafts = new Map<
    string,
    { queryKey: QueryKey; name: string; args: unknown; value: unknown }
  >();
  return {
    getQuery: (query, args) => {
      const queryKey = boardQueryKey(query, args);
      const draft = drafts.get(hashKey(queryKey));
      return (draft ? draft.value : queryClient.getQueryData(queryKey)) as
        | FunctionReturnType<typeof query>
        | undefined;
    },
    getAllQueries: (query) => {
      const listed = listQueries(queryClient, query.name).map((entry) => {
        const draft = drafts.get(hashKey(entry.queryKey));
        return draft ? { ...entry, value: draft.value } : entry;
      });
      const hashes = new Set(listed.map((entry) => hashKey(entry.queryKey)));
      for (const [hash, draft] of drafts) {
        if (draft.name === query.name && !hashes.has(hash)) listed.push(draft);
      }
      return listed.map(({ args, value }) => ({
        args: args as FunctionArgs<typeof query>,
        value: value as FunctionReturnType<typeof query> | undefined,
      }));
    },
    setQuery: (query, args, value) => {
      if (value === undefined) return;
      const queryKey = boardQueryKey(query, args);
      const hash = hashKey(queryKey);
      drafts.set(hash, { queryKey, name: query.name, args, value });
      touched.set(hash, queryKey);
    },
  };
}
