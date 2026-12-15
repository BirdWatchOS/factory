// TanStack Query options for the backend's queries, shared by loaders and components so both use
// the same cache key: [BOARD_QUERY, "board.thread", args]. Data stays fresh through live updates
// (data/live-updates.tsx) and the refetch after this tab's own writes (data/writes.ts), so it is
// never stale on its own.
import type { DataTag, UnusedSkipTokenOptions } from "@tanstack/react-query";

import { call } from "~/data/call";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "~/lib/api";

/** The first part of every backend query's cache key. */
export const BOARD_QUERY = "board-query";

export type BoardQueryKey<Args> = readonly [typeof BOARD_QUERY, string, Args | "skip"];

export type BoardQueryOptions<Q extends FunctionReference<"query">> = UnusedSkipTokenOptions<
  FunctionReturnType<Q>,
  Error,
  FunctionReturnType<Q>,
  BoardQueryKey<FunctionArgs<Q>>
> & {
  queryKey: DataTag<BoardQueryKey<FunctionArgs<Q>>, FunctionReturnType<Q>, Error>;
};

/** The cache key of a backend query. */
export function boardQueryKey<Q extends FunctionReference<"query">>(
  query: Q,
  args: FunctionArgs<Q> | "skip",
): DataTag<BoardQueryKey<FunctionArgs<Q>>, FunctionReturnType<Q>, Error> {
  return [BOARD_QUERY, query.name, args] as unknown as DataTag<
    BoardQueryKey<FunctionArgs<Q>>,
    FunctionReturnType<Q>,
    Error
  >;
}

/**
 * Options for one backend query. "skip" fetches nothing (enabled: false), and every skipped
 * query of a function shares one cache entry.
 */
export function boardQuery<Q extends FunctionReference<"query">>(
  query: Q,
  args: FunctionArgs<Q> | "skip",
): BoardQueryOptions<Q> {
  return {
    queryKey: boardQueryKey(query, args),
    queryFn: () => {
      if (args === "skip") throw new Error("A skipped query does not run.");
      return call("query", query, args);
    },
    staleTime: Number.POSITIVE_INFINITY,
    ...(args === "skip" ? { enabled: false } : {}),
  };
}

/** The function name and arguments in a backend query's cache key, or null for other keys. */
export function boardQueryParts(
  queryKey: readonly unknown[],
): { name: string; args: unknown } | null {
  const [prefix, name, args] = queryKey;
  if (prefix !== BOARD_QUERY || typeof name !== "string" || args === "skip") return null;
  return { name, args };
}
