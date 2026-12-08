import { useQuery } from "@tanstack/react-query";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import { FilterIcon } from "lucide-react";
import type { ActivityFilter } from "./activity-filter";

import { TaskStateGlyph } from "~/components/task-state";
import { taskQueries } from "~/features/tasks/queries";

/** Reuses the Tasks page's open-task subscription and its board-wide state counts. */
export function ActivitySummary({
  board,
  filter,
  onFilterChange,
}: {
  board: string;
  filter?: ActivityFilter;
  onFilterChange: (filter: ActivityFilter | undefined) => void;
}) {
  const { data } = useQuery(taskQueries.open(board));
  const states = (["blocked", "failed"] as const).filter((state) => (data?.counts[state] ?? 0) > 0);
  if (states.length === 0) return null;
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-2">
      {states.map((state) => (
        <Toggle
          key={state}
          type="button"
          pressed={filter === state}
          variant="outline"
          size="compact"
          onPressedChange={(pressed) => onFilterChange(pressed ? state : undefined)}
        >
          <span aria-hidden="true" className="inline-flex">
            <TaskStateGlyph state={state} tooltip={false} className="size-3.5" />
          </span>
          <span>
            <span className="tabular-nums">{data!.counts[state]}</span>{" "}
            {state === "blocked" ? "needs attention" : "failed"}
          </span>
          <FilterIcon aria-hidden className="size-3 opacity-60" />
        </Toggle>
      ))}
    </div>
  );
}
