// A task's priority as Linear shows it: No priority, Urgent, High, Medium, Low, with their icons
// and menu keys 0 to 4. The icons are our own drawings after Linear's shapes (no Linear assets):
// three short dashes for No priority, a filled rounded square with an exclamation mark for
// Urgent, and three bars with three, two or one filled for High, Medium and Low.
import {
  PRIORITY_IDS,
  PRIORITY_NAMES,
  type TaskPriority,
} from "@birdwatch/factory-backend/lib/taskStatus";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import type { ReactNode } from "react";

export type { TaskPriority };

export interface TaskPriorityInfo {
  id: TaskPriority;
  /** "No priority", "Urgent". */
  label: string;
  /** The number key that picks it in the priority menu: Linear's number, "0" to "4". */
  key: string;
}

/** The priorities in Linear's menu order (No priority first), with keys 0 to 4. */
export const TASK_PRIORITIES: readonly TaskPriorityInfo[] = PRIORITY_IDS.map((id, index) => ({
  id,
  label: PRIORITY_NAMES[id],
  key: String(index),
}));

/** The order lists sort and group by: Urgent first, No priority last (Linear's list order). */
export const PRIORITY_LIST_ORDER: readonly TaskPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
];

/** "High", or "No priority". */
export function taskPriorityLabel(priority: TaskPriority): string {
  return PRIORITY_NAMES[priority] ?? priority;
}

/** Urgent first, No priority last: compare two priorities for a list. */
export function comparePriority(a: TaskPriority, b: TaskPriority): number {
  return PRIORITY_LIST_ORDER.indexOf(a) - PRIORITY_LIST_ORDER.indexOf(b);
}

const BARS = [
  { x: 1.5, y: 8, height: 4.5 },
  { x: 5.75, y: 5, height: 7.5 },
  { x: 10, y: 1.5, height: 11 },
];

function bars(filled: number): ReactNode {
  return BARS.map((bar, index) => (
    <rect
      fill="currentColor"
      fillOpacity={index < filled ? 1 : 0.35}
      height={bar.height}
      key={bar.x}
      rx={0.75}
      width={2.5}
      x={bar.x}
      y={bar.y}
    />
  ));
}

function shape(priority: TaskPriority): ReactNode {
  switch (priority) {
    case "none":
      return [1, 5.75, 10.5].map((x) => (
        <rect fill="currentColor" height={1.5} key={x} rx={0.75} width={2.5} x={x} y={6.25} />
      ));
    case "urgent":
      return (
        <>
          <rect fill="currentColor" height={13} rx={3} width={13} x={0.5} y={0.5} />
          <rect className="fill-background" height={5} rx={0.75} width={1.5} x={6.25} y={3} />
          <circle className="fill-background" cx={7} cy={10.25} r={0.9} />
        </>
      );
    case "high":
      return bars(3);
    case "medium":
      return bars(2);
    case "low":
      return bars(1);
  }
}

/**
 * The priority icon (14px), named for screen readers, with the name in a tooltip. `decorative`
 * hides it from screen readers and drops the tooltip, for places that show the name beside it.
 */
export function TaskPriorityIcon({
  priority,
  tooltip = true,
  decorative = false,
  className,
}: {
  priority: TaskPriority;
  tooltip?: boolean;
  decorative?: boolean;
  className?: string;
}) {
  const label = taskPriorityLabel(priority);
  const icon = (
    <svg
      {...(decorative ? { "aria-hidden": true } : { "aria-label": label, role: "img" })}
      className={cn(
        "size-3.5 shrink-0",
        priority === "urgent" ? "text-destructive" : "text-muted-foreground",
        className,
      )}
      data-priority={priority}
      viewBox="0 0 14 14"
    >
      {shape(priority)}
    </svg>
  );
  if (!tooltip || decorative) return icon;
  return <SharedTooltipTrigger label={`Priority: ${label}`} render={icon} />;
}
