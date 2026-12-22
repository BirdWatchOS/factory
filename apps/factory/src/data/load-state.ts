// What a list shows for one query: a skeleton while its first load runs, the error state only when
// it has nothing to show, else its data. A list that already has data keeps showing it while a
// fetch again fails (offline, after a failed write's fetch again, data/writes.ts): TanStack Query
// marks such a query as failed but keeps its last data.

export type LoadState = "loading" | "failed" | "ready";

/** "ready" whenever there is data, even when the latest fetch failed. */
export function loadState(query: { isError: boolean; data: unknown }): LoadState {
  if (query.data !== undefined) return "ready";
  return query.isError ? "failed" : "loading";
}
