// Writes and their optimistic changes. A write's change shows in the cache at once; when the
// write fails, the queries it changed get their earlier results back. While any write is on
// its way, live updates wait (data/live-updates.tsx), so a fetch never hides a change the server
// has not stored yet. Once the last write answers, every backend query is fetched again
// (the active ones at once, the rest when next shown), which replaces the optimistic results
// with the server's; the tasks the writes moved (data/optimistic.ts) are forgotten then.
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { BOARD_QUERY } from "~/data/board-query";
import { cacheStore, draftStore, type OptimisticLocalStore, type Saved } from "~/data/local-store";
import { forgetMovedTasks } from "~/data/optimistic";

interface Writes {
  running: number;
  /** Called once no write is on its way (writesSettled). */
  waiting: Array<() => void>;
}

// One write counter per query client. The browser keeps one query client per tab.
const writesByClient = new WeakMap<QueryClient, Writes>();

function writesOf(queryClient: QueryClient): Writes {
  let writes = writesByClient.get(queryClient);
  if (!writes) {
    writes = { running: 0, waiting: [] };
    writesByClient.set(queryClient, writes);
  }
  return writes;
}

/** Whether a write of this tab is still on its way. */
export function writesRunning(queryClient: QueryClient): boolean {
  return writesOf(queryClient).running > 0;
}

/**
 * Resolves once no write of this tab is on its way: a read sent before then could answer from
 * before the write and hide its change (a task group that a change to many tasks just filled).
 */
export function writesSettled(queryClient: QueryClient): Promise<void> {
  const writes = writesOf(queryClient);
  if (writes.running === 0) return Promise.resolve();
  return new Promise((resolve) => writes.waiting.push(resolve));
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
 * Shows an optimistic change at once and holds it, as a write on its way would, until the
 * answered `end` is called: end(true) keeps it until the next fetch replaces it, end(false) puts
 * back what it replaced. Live updates wait meanwhile. For a change shown before its write can go:
 * an Undo pressed while the change it undoes is still being saved (features/tasks/undo.ts).
 */
export function holdOptimistic(
  queryClient: QueryClient,
  update: (store: OptimisticLocalStore) => void,
): (keep: boolean) => void {
  let end: (keep: boolean) => void = () => {};
  const ended = new Promise<boolean>((resolve) => (end = resolve));
  void runWrite(queryClient, update, async () => {
    if (!(await ended)) throw new Error("put back");
  }).catch(() => undefined);
  return end;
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
    if (writes.running === 0) {
      for (const resolve of writes.waiting.splice(0)) resolve();
      // The tasks the changes moved are kept until the lists hold them as the server has them.
      void refreshBoardQueries(queryClient).finally(() => {
        if (writes.running === 0) forgetMovedTasks();
      });
    }
  }
}
