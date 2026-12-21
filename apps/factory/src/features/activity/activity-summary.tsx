import { useQuery } from "@tanstack/react-query";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import type { ActivityFilter } from "./activity-filter";

import { CircleAlertIcon } from "lucide-react";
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
  const { data } = useQuery(taskQueries.list(board, { status: "all", blocked: true, limit: 1 }));
  const states = (["blocked"] as const).filter(
    (state) => state === filter || (data?.counts.all ?? 0) > 0,
  );
  if (states.length === 0) return null;
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-2">
      {states.map((state) => (
        <SharedTooltipTrigger
          key={state}
          label={
            filter === state
              ? "Show all activity"
              : state === "blocked"
                ? "Show only tasks that need attention"
                : "Show only failed tasks"
          }
          render={
            <Toggle
              type="button"
              pressed={filter === state}
              variant="outline"
              size="compact"
              onPressedChange={(pressed) => onFilterChange(pressed ? state : undefined)}
            />
          }
        >
          <span aria-hidden="true" className="inline-flex">
            <CircleAlertIcon className="size-3.5 text-destructive-foreground" />
          </span>
          <span>
            <span className="tabular-nums">{data?.counts.all ?? 0}</span>{" "}
            {state === "blocked" ? "needs attention" : "failed"}
          </span>
        </SharedTooltipTrigger>
      ))}
    </div>
  );
}
