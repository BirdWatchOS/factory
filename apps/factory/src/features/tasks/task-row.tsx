// One row of the Tasks page, as in Linear: a selection checkbox, priority, number, status, title,
// the Blocked flag, linked threads, the run chip (agent-run/run-chip.tsx), labels, Send to agent
// on hover, the assignee and when it last changed. The priority
// icon, the status glyph and the assignee avatar are buttons that open their menus; the rest of
// the row opens the task. S, P, A and I act on the focused row (task-keys.ts), or on every
// selected row while any is selected (selection/selection.tsx). At phone width the row keeps the
// priority, the status, the title and the assignee, and the run chip shrinks to a dot; on a
// touch phone its buttons have 44 px touch targets.
// After t3code@cba2f06 apps/web/src/components/issue/IssueRow.tsx and
// apps/web/src/components/pullRequest/PullRequestListRow.tsx (title, metadata, trailing signals).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { MessagesSquareIcon } from "lucide-react";

import { authorDisplay } from "~/components/actor-name";
import { LabelChips } from "~/components/label-chips";
import { RelativeTime } from "~/components/time";
import { isPendingId } from "~/data/optimistic";
import { useActorNames } from "~/features/chat/queries";
import { taskSearch } from "~/lib/navigation";
import { Link } from "~/lib/router";
import { formatClock, useTimeZone } from "~/lib/time";

import { RunChip } from "./agent-run/run-chip";
import { runChip } from "./agent-run/run-model";
import { SendToAgent } from "./agent-run/send-to-agent";
import type { TaskSummary } from "./queries";
import { taskTargetKey } from "./task-keys";
import { taskRowFlag, taskRowReason } from "./task-list-model";
import { AssigneeMenu, PriorityMenu, StatusMenu, useTaskMenus } from "./task-menus";
import { SelectionCheckbox, useRowSelection } from "./selection/selection";
import { taskTitle } from "./task-title";

const ROW_LINK_CLASS =
  "flex min-w-0 flex-1 items-center text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring";

/** Words for screen readers after the title: number, assignee, blockers, linked threads. */
export function rowDescription(summary: TaskSummary, assigneeName: string | null): string {
  const { root } = summary;
  const parts = [isPendingId(root.id) ? "Creating" : `#${root.id}`];
  parts.push(assigneeName ? `assigned to ${assigneeName}` : "no assignee");
  const reason = taskRowReason(root);
  if (reason) parts.push(reason.toLowerCase());
  const chip = runChip(root.task?.run);
  if (chip) parts.push(chip.label);
  const threads = (summary.linked?.threadCount ?? 0) + (summary.linked?.privateCount ?? 0);
  if (threads > 0) parts.push(`${threads} linked ${threads === 1 ? "thread" : "threads"}`);
  if (summary.replies > 0) {
    parts.push(`${summary.replies} ${summary.replies === 1 ? "reply" : "replies"}`);
  }
  return parts.join(", ");
}

/** Opens the task panel; its menus stay outside the row link. */
export function TaskRow({ summary, selected }: { summary: TaskSummary; selected: boolean }) {
  const zone = useTimeZone();
  const names = useActorNames();
  const { root } = summary;
  const task = root.task;
  const pending = isPendingId(root.id);
  const editable = Boolean(task) && !pending && !root.deleted;
  const { change, control } = useTaskMenus(root, "row", editable);
  const selection = useRowSelection(root, editable);
  if (!task) return null;
  const assignee = task.assignee;
  const assigneeName = assignee ? authorDisplay(assignee, names).name : null;
  const flag = taskRowFlag(root);
  const updatedAt = Math.max(task.updatedAt, summary.lastActivityAt);
  const updatedDate = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: zone,
  }).format(updatedAt);
  const threads = (summary.linked?.threadCount ?? 0) + (summary.linked?.privateCount ?? 0);
  const title = (
    <>
      <span className="min-w-0 truncate text-sm leading-5 font-medium">
        {taskTitle(root, summary.title)}
      </span>
      <span className="sr-only">, {rowDescription(summary, assigneeName)}</span>
    </>
  );
  return (
    <div
      className={cn(
        // On a touch phone the row is 44 px tall and its buttons sit 44 px apart, so each
        // button's touch target (task-menus.tsx) is 44 px without overlapping the next. Wider
        // touch screens keep the desktop spacing.
        "group/task group/select relative flex h-10 items-center gap-1.5 ps-1 pe-2 sm:gap-2 sm:pe-3 max-sm:pointer-coarse:h-11 max-sm:pointer-coarse:gap-5",
        selected
          ? "bg-selection-surface ring-1 ring-inset ring-primary/25 dark:ring-primary/35 [overflow-anchor:none]"
          : selection.selected
            ? "bg-accent/70"
            : "hover:bg-accent/60",
        pending && "opacity-60",
      )}
      data-checked={selection.selected || undefined}
      data-select-id={editable ? root.id : undefined}
      data-selected={selected || undefined}
      data-task-target={editable ? taskTargetKey("row", root.board, root.id) : undefined}
      {...(editable ? selection.row : {})}
    >
      {editable ? (
        <SelectionCheckbox
          any={selection.any}
          label={`Select #${root.id} (X)`}
          onClick={selection.checkbox.onClick}
          selected={selection.selected}
        />
      ) : (
        <span aria-hidden="true" className="size-5 shrink-0" />
      )}
      <PriorityMenu
        disabled={!editable}
        onPick={(priority) => change({ priority })}
        place="row"
        touchTarget
        priority={task.priority}
        {...control("priority")}
      />
      <span className="w-11 shrink-0 font-mono text-muted-foreground text-xs tabular-nums max-sm:hidden">
        {pending ? "#…" : `#${root.id}`}
      </span>
      <StatusMenu
        disabled={!editable}
        onPick={(status) => change({ status })}
        place="row"
        touchTarget
        status={task.status}
        {...control("status")}
      />
      {pending ? (
        <div aria-busy="true" className={ROW_LINK_CLASS}>
          {title}
        </div>
      ) : (
        <Link
          aria-current={selected ? "true" : undefined}
          className={ROW_LINK_CLASS}
          data-task-row=""
          search={taskSearch(root.id)}
          to="."
        >
          {title}
        </Link>
      )}
      {flag ? (
        // An opaque tint (10% warning over the page's background), so the selected row's colour
        // beneath it never lowers the text's contrast.
        <span
          aria-hidden="true"
          className="shrink-0 rounded-md bg-[color-mix(in_srgb,var(--warning)_10%,var(--background))] px-1.5 py-0.5 text-warning-foreground text-xs max-sm:hidden"
        >
          {flag}
        </span>
      ) : null}
      {threads > 0 ? (
        <span
          aria-hidden="true"
          className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs tabular-nums max-sm:hidden"
        >
          <MessagesSquareIcon className="size-3.5" />
          {threads} {threads === 1 ? "thread" : "threads"}
        </span>
      ) : null}
      <RunChip dotOnPhone run={task.run} />
      <span aria-hidden="true" className="flex min-w-0 shrink justify-end max-md:hidden">
        <LabelChips className="flex-nowrap overflow-hidden" labels={root.labels} max={2} />
      </span>
      {editable ? <SendToAgent canPost place="row" root={root} /> : null}
      <AssigneeMenu
        assignee={assignee}
        board={root.board}
        disabled={!editable}
        onPick={(next) => change({ assignee: next })}
        place="row"
        touchTarget
        {...control("assignee")}
      />
      <SharedTooltipTrigger
        label={`Updated ${formatClock(updatedAt, zone)}, ${updatedDate}`}
        render={
          <span className="relative z-10 w-10 shrink-0 text-right text-muted-foreground text-xs leading-4 tabular-nums max-sm:hidden" />
        }
      >
        <RelativeTime at={updatedAt} tooltip={false} />
      </SharedTooltipTrigger>
    </div>
  );
}
