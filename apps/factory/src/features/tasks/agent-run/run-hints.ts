// The run hints on the board's channel (realtime-channels.ts LiveHint, kind "run"): a task run
// changed state, or its current tool. The run card shows the tool from here, and a state change
// fetches the task's run summary again; the board's lists follow the board's own changed events.
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { boardQueryParts } from "~/data/board-query";
import { onLiveHint } from "~/data/live-updates";
import { api } from "~/lib/api";

import { taskRunKeys } from "./api";

interface RunHint {
  state: string;
  tool: string | null;
}

const latest = new Map<string, RunHint>();
const listeners = new Set<() => void>();

/** What the newest hint of a run said, or undefined before any. */
export function runHintOf(run: string): RunHint | undefined {
  return latest.get(run);
}

/** Notes a hint; true when it changed the run's state (so its summary is fetched again). */
export function noteRunHint(run: string, hint: RunHint): boolean {
  const before = latest.get(run);
  latest.set(run, hint);
  for (const listener of listeners) listener();
  return before?.state !== hint.state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The run's current tool, from its hints, or null. */
export function useRunTool(run: string | null): string | null {
  return useSyncExternalStore(
    subscribe,
    () => (run ? (latest.get(run)?.tool ?? null) : null),
    () => null,
  );
}

/** Fetches again every loaded copy of this task's run summary and its Send menu options. */
export function refreshTaskRun(queryClient: QueryClient, task: string): void {
  void queryClient.invalidateQueries({
    predicate: (query) => {
      const parts = boardQueryParts(query.queryKey);
      if (
        parts?.name === api.taskRuns.forTask.name ||
        parts?.name === api.taskRuns.listForTask.name
      ) {
        return (parts.args as { task?: unknown }).task === task;
      }
      const [scope, kind, , id] = query.queryKey;
      return scope === taskRunKeys.availability[0] && kind === "options" && id === task;
    },
  });
}

onLiveHint("run", (queryClient, hint) => {
  if (noteRunHint(hint.run, { state: hint.state, tool: hint.tool })) {
    refreshTaskRun(queryClient, hint.task);
  }
});
