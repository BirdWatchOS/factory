// A group's header in the task list: its state glyph, name and count, then a rule.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestListGroups.tsx.
import { Separator } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/separator";

import { TaskStateGlyph } from "~/components/task-state";
import type { TaskState } from "~/lib/board";

export function TaskGroupHeader({
  id,
  state,
  label,
  count,
}: {
  /** The heading's id, for the group's aria-labelledby. */
  id: string;
  state: TaskState;
  label: string;
  count: number;
}) {
  return (
    <div className="flex items-center gap-2 px-3 pb-1 font-medium text-muted-foreground/70 text-xs">
      <TaskStateGlyph className="size-3.5" state={state} tooltip={false} />
      <h2 className="shrink-0" id={id}>
        {label}
      </h2>
      <span className="shrink-0 text-muted-foreground/50 tabular-nums">{count}</span>
      <Separator className="min-w-2 flex-1" />
    </div>
  );
}
