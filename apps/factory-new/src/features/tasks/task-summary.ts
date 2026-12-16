import type { TasksPage } from "./queries";

/** The unfiltered board counts, or no line while they load. */
export function taskSummary(counts: TasksPage["counts"] | undefined): string | undefined {
  if (!counts) return undefined;
  const { open = 0, blocked = 0, waiting = 0 } = counts;
  const parts: string[] = [];
  if (open > 0) parts.push(`${open} open`);
  if (blocked > 0) parts.push(`${blocked} needs attention`);
  if (waiting > 0) parts.push(`${waiting} waiting`);
  return parts.length ? parts.join(" · ") : "No open tasks";
}
