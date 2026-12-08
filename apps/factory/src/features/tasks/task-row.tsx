// After t3code@cba2f06 apps/web/src/components/issue/IssueRow.tsx and
// apps/web/src/components/pullRequest/PullRequestListRow.tsx (title, metadata, trailing signals).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { LeaseChip, TaskStateGlyph } from "~/components/task-state";
import { RelativeTime } from "~/components/time";
import { useActorNames } from "~/features/chat/queries";
import { isPendingId } from "~/data/optimistic";
import { q, useMe } from "~/data/queries";
import { type MessageView } from "~/lib/board";
import { api } from "~/lib/api";
import { taskSearch } from "~/lib/navigation";
import { formatClock, useTimeZone } from "~/lib/time";

import type { TaskSummary } from "./queries";
import { taskRowReason } from "./task-list-model";
import { TaskPrimaryAction } from "./task-action-buttons";
import { taskScopeRights } from "./task-actions";
import { taskTitle } from "./task-title";

const ROW_CLASS =
  "flex w-full min-w-0 items-center gap-3 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** Whether the one-line box cuts its text off, so its tooltip only shows when it adds something. */
function useTruncated() {
  const ref = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setTruncated(node.scrollWidth > node.clientWidth);
    measure();
    // Width changes and text changes (a new reply count) can both cut the line off.
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    const mutation = new MutationObserver(measure);
    mutation.observe(node, { characterData: true, childList: true, subtree: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
    };
  }, []);
  return [ref, truncated] as const;
}

function RowLines({ summary }: { summary: TaskSummary }) {
  const zone = useTimeZone();
  const names = useActorNames();
  const { root } = summary;
  const task = root.task;
  const assignee = task?.claim?.actor ?? task?.for;
  const author = assignee ? authorDisplay(assignee, names) : null;
  const assigneeLabel = author
    ? `${task?.claim ? "Claimed by" : "Assigned to"} ${author.name}${author.via ? ` via ${author.via}` : ""}`
    : null;
  const reason = taskRowReason(root);
  const updatedAt = Math.max(task?.updatedAt ?? 0, summary.lastActivityAt);
  const updatedDate = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: zone,
  }).format(updatedAt);
  const linkedThreads = (summary.linked?.threadCount ?? 0) + (summary.linked?.privateCount ?? 0);
  const metadata = `${isPendingId(root.id) ? "#…" : `#${root.id}`}${
    summary.replies > 0
      ? ` · ${summary.replies} ${summary.replies === 1 ? "reply" : "replies"}`
      : ""
  }${linkedThreads > 0 ? ` · ${linkedThreads} linked ${linkedThreads === 1 ? "thread" : "threads"}` : ""}`;
  const [reasonRef, reasonTruncated] = useTruncated();
  const [metaRef, metaTruncated] = useTruncated();

  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm leading-5 font-medium">
          {taskTitle(root, summary.title)}
        </span>
        <SharedTooltipTrigger
          disabled={!metaTruncated}
          label={metadata}
          render={
            <span
              className="min-w-0 truncate text-xs leading-4 font-normal text-muted-foreground"
              ref={metaRef}
            />
          }
        >
          {metadata}
        </SharedTooltipTrigger>
        {reason ? (
          <SharedTooltipTrigger
            disabled={!reasonTruncated}
            label={reason}
            render={
              <span
                className={cn(
                  "min-w-0 truncate text-xs leading-4",
                  task?.state === "blocked"
                    ? "text-destructive-foreground"
                    : "text-muted-foreground",
                )}
                ref={reasonRef}
              />
            }
          >
            {reason}
          </SharedTooltipTrigger>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="flex w-[104px] shrink-0 justify-end" data-task-slot="state">
          {task?.claim ? (
            <LeaseChip actor={task.claim.actor} until={task.claim.until} variant="text" />
          ) : null}
        </span>
        <span className="size-5 shrink-0" data-task-slot="assignee">
          {assignee && assigneeLabel ? (
            <SharedTooltipTrigger label={assigneeLabel} render={<span className="inline-flex" />}>
              <Avatar actor={assignee} size="xs" label={assigneeLabel} />
            </SharedTooltipTrigger>
          ) : null}
        </span>
        <SharedTooltipTrigger
          label={`Updated ${formatClock(updatedAt, zone)}, ${updatedDate}`}
          render={
            <span
              data-task-slot="age"
              className="w-9 shrink-0 text-right text-xs leading-4 font-normal text-muted-foreground tabular-nums"
            />
          }
        >
          <RelativeTime at={updatedAt} tooltip={false} />
        </SharedTooltipTrigger>
      </span>
    </>
  );
}

function ReadyClaim({ root }: { root: MessageView }) {
  const me = useMe();
  const { data: info } = useQuery(
    root.channel === null
      ? convexQuery(api.board.channelInfo, "skip")
      : q.channelInfo(root.board, root.channel),
  );
  const rights = root.channel === null ? taskScopeRights(me) : info?.rights;
  if (!rights?.label) return null;
  return (
    <span className="absolute end-[calc(0.75rem+36px+20px+1rem)] top-1/2 flex w-[104px] -translate-y-1/2 justify-end">
      <TaskPrimaryAction compact root={root} rights={rights} variant="outline" />
    </span>
  );
}

/** Opens the task panel; the sibling Claim button keeps actions out of the row link. */
export function TaskRow({ summary, selected }: { summary: TaskSummary; selected: boolean }) {
  const { root } = summary;
  const state = root.task?.state ?? "waiting";
  const pending = isPendingId(root.id);
  const rowClass = cn(ROW_CLASS, taskRowReason(root) ? "h-16" : "h-14");
  return (
    <div
      data-selected={selected || undefined}
      className={cn(
        "group/task relative flex items-center",
        selected ? "bg-selection-surface [overflow-anchor:none]" : "hover:bg-accent/60",
        pending && "opacity-60",
      )}
    >
      {pending ? (
        <div aria-busy="true" className={rowClass}>
          <span className="flex w-5 shrink-0 items-center">
            <TaskStateGlyph state={state} tooltip={false} />
          </span>
          <RowLines summary={summary} />
        </div>
      ) : (
        <Link
          aria-current={selected ? "true" : undefined}
          className={rowClass}
          data-task-row=""
          search={taskSearch(root.id)}
          to="."
        >
          <span className="flex w-5 shrink-0 items-center">
            <TaskStateGlyph state={state} />
          </span>
          <RowLines summary={summary} />
        </Link>
      )}
      {state === "ready" && !pending && !root.deleted ? <ReadyClaim root={root} /> : null}
    </div>
  );
}
