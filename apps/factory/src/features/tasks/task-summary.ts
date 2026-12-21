import type { TasksPage } from "./queries";

/** The unfiltered board counts, or no line while they load. */
export function taskSummary(counts: TasksPage["counts"] | undefined): string | undefined {
  if (!counts) return undefined;
  const open = counts.backlog + counts.active;
  return open > 0 ? `${open} open` : "No open tasks";
}
