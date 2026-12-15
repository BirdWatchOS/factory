// Writes and their optimistic changes. A write's change shows in the cache at once; when the
// write fails, the queries it changed get their earlier results back. While any write is on
// its way, live updates wait (data/live-updates.tsx), so a fetch never hides a change the server
// has not stored yet. Once the last write answers, every backend query is fetched again
// (the active ones at once, the rest when next shown), which replaces the optimistic results
// with the server's.
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { BOARD_QUERY } from "~/data/board-query";
import { cacheStore, draftStore, type OptimisticLocalStore, type Saved } from "~/data/local-store";

interface Writes {
  running: number;
}

// One record per query client: one in the browser, and one per request on the server.
const writesByClient = new WeakMap<QueryClient, Writes>();

function writesOf(queryClient: QueryClient): Writes {
  let writes = writesByClient.get(queryClient);
  if (!writes) {
    writes = { running: 0 };
    writesByClient.set(queryClient, writes);
  }
  return writes;
}

/** Whether a write of this tab is still on its way. */
export function writesRunning(queryClient: QueryClient): boolean {
  return writesOf(queryClient).running > 0;
}

/** Fetches every backend query again: the active ones now, the rest when next shown. */
export function refreshBoardQueries(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: [BOARD_QUERY] });
}

/**
 * Applies an optimistic update to the cache and returns what it replaced. A first pass on a
 * draft finds the queries it changes, so their fetches in flight are cancelled first: a fetch
 * that started before this write would otherwise land after it and hide the change. The second
 * pass reads the cache as it is then.
 */
async function applyOptimistic(
  queryClient: QueryClient,
  update: (store: OptimisticLocalStore) => void,
): Promise<Map<string, Saved>> {
  const touched = new Map<string, QueryKey>();
  update(draftStore(queryClient, touched));
  await Promise.all(
    [...touched.values()].map((queryKey) => queryClient.cancelQueries({ queryKey, exact: true })),
  );
  const saved = new Map<string, Saved>();
  update(cacheStore(queryClient, saved));
  return saved;
}

/** Puts back what a failed write's optimistic update replaced. */
function restore(queryClient: QueryClient, saved: Map<string, Saved>): void {
  for (const { queryKey, data } of saved.values()) {
    if (data === undefined) void queryClient.resetQueries({ queryKey, exact: true });
    else queryClient.setQueryData(queryKey, data);
  }
}

/**
 * Runs one write: `send` is called at once (data/call.ts keeps writes in order), while the
 * optimistic update, if any, shows its change. A failure undoes the change and rethrows.
 */
export async function runWrite<T>(
  queryClient: QueryClient,
  update: ((store: OptimisticLocalStore) => void) | undefined,
  send: () => Promise<T>,
): Promise<T> {
  const writes = writesOf(queryClient);
  writes.running += 1;
  try {
    const answer = send();
    // Handled below, after the optimistic change is in place.
    answer.catch(() => undefined);
    const saved = update ? await applyOptimistic(queryClient, update) : null;
    try {
      return await answer;
    } catch (error) {
      if (saved) restore(queryClient, saved);
      throw error;
    }
  } finally {
    writes.running -= 1;
    if (writes.running === 0) void refreshBoardQueries(queryClient);
  }
}
