// The task list: rows grouped by state (Needs attention, In progress, Ready, Waiting, then
// finished work), or one plain list when only one state is shown. While a new list loads, the
// old rows stay, dimmed. j and k move between rows, o or Enter opens one.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestListGroups.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { type ReactNode, useId, useRef } from "react";

import { useListKeys } from "./list-keys";
import type { TaskGroup } from "./task-list-model";
import { TaskGroupHeader } from "./task-group-header";
import { TaskRow } from "./task-row";

export function TaskList({
  groups,
  selectedId,
  fetching,
  empty,
  footer,
}: {
  groups: readonly TaskGroup[];
  /** The task open in the side panel. */
  selectedId: string | null;
  /** A new list is on its way: the rows dim. */
  fetching: boolean;
  /** Shown when there are no rows. */
  empty: ReactNode;
  /** Shown under the rows, such as a note that the list was cut. */
  footer?: ReactNode;
}) {
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  useListKeys(listRef, "a[data-task-row]");

  if (groups.length === 0) {
    return <div className={cn(fetching && "opacity-60")}>{empty}</div>;
  }

  return (
    <div
      aria-busy={fetching || undefined}
      className={cn("@container flex flex-col transition-opacity", fetching && "opacity-60")}
      ref={listRef}
    >
      <div className="mt-4 overflow-clip rounded-[10px] border border-border bg-card">
        {groups.map((group) => {
          const headingId = `${baseId}-${group.key}`;
          return (
            <section
              aria-label={group.label ? undefined : "Tasks"}
              aria-labelledby={group.label ? headingId : undefined}
              className="not-first:border-t not-first:border-border/60"
              key={group.key}
            >
              {group.label ? (
                <TaskGroupHeader count={group.entries.length} id={headingId} label={group.label} />
              ) : null}
              <ul className="divide-y divide-border/60">
                {group.entries.map((summary) => (
                  <li key={summary.root.id}>
                    <TaskRow selected={summary.root.id === selectedId} summary={summary} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {footer ? <div className="mt-4">{footer}</div> : null}
    </div>
  );
}
