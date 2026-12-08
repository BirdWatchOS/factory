// After t3code@cba2f06 apps/web/src/components/issue/IssueRow.tsx and
// apps/web/src/components/pullRequest/PullRequestListRow.tsx (title, metadata, trailing signals).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { LeaseChip, LeaseText, TaskStateGlyph } from "~/components/task-state";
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
  "flex min-w-0 flex-1 items-center gap-3 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring";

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

function RowLines({
  summary,
  pending,
  selected,
}: {
  summary: TaskSummary;
  pending: boolean;
  selected: boolean;
}) {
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

  const title = (
    <>
      <span className="flex w-5 shrink-0 items-center">
        <TaskStateGlyph state={task?.state ?? "waiting"} tooltip={!pending} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm leading-5 font-medium">
          {taskTitle(root, summary.title)}
        </span>
        <SharedTooltipTrigger
          disabled={!metaTruncated}
          label={metadata}
          render={
            <span
              className="relative z-10 min-w-0 truncate text-xs leading-4 font-normal text-muted-foreground"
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
                  "relative z-10 min-w-0 truncate text-xs leading-4",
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
    </>
  );
  const ready = task?.state === "ready" && !pending && !root.deleted;
  const accessibleMeta = (
    <span className="sr-only">
      {assigneeLabel ? ` · ${assigneeLabel}` : ""}
      {task?.claim ? (
        <>
          {" "}
          · <LeaseText until={task.claim.until} />
        </>
      ) : null}
    </span>
  );
  // Supplementary links keep mouse navigation working over tooltip targets. Only the main
  // link is in the tab order, and it includes the assignee and expiry in its accessible name.
  const cell = (className: string, slot?: string, children?: ReactNode) =>
    pending ? (
      <span className={className} data-task-slot={slot}>
        {children}
      </span>
    ) : (
      <Link
        className={className}
        data-task-slot={slot}
        tabIndex={-1}
        search={taskSearch(root.id)}
        to="."
      >
        {children}
      </Link>
    );
  return (
    <>
      {pending ? (
        <div aria-busy="true" className={ROW_CLASS}>
          {title}
          {accessibleMeta}
        </div>
      ) : (
        <Link
          aria-current={selected ? "true" : undefined}
          className={ROW_CLASS}
          data-task-row=""
          search={taskSearch(root.id)}
          to="."
        >
          {title}
          {accessibleMeta}
        </Link>
      )}
      <span className="flex shrink-0 items-center gap-2">
        <span className="flex w-20 shrink-0 items-center justify-end" data-task-slot="state">
          {task?.claim ? (
            cell(
              "relative z-10",
              undefined,
              <LeaseChip
                actor={task.claim.actor}
                until={task.claim.until}
                variant="text"
                length="short"
              />,
            )
          ) : ready ? (
            <ReadyClaim root={root} />
          ) : null}
        </span>
        {assignee && author && assigneeLabel ? (
          <SharedTooltipTrigger
            label={assigneeLabel}
            render={cell(
              "relative z-10 flex w-5 shrink-0 items-center justify-end gap-1.5 @md:w-28",
              "assignee",
            )}
          >
            <Avatar actor={assignee} size="2xs" label={assigneeLabel} />
            <span className="hidden min-w-0 truncate text-xs leading-4 text-muted-foreground @md:block">
              {author.name}
            </span>
          </SharedTooltipTrigger>
        ) : (
          <span className="w-5 shrink-0 @md:w-28" data-task-slot="assignee" />
        )}
        <SharedTooltipTrigger
          label={`Updated ${formatClock(updatedAt, zone)}, ${updatedDate}`}
          render={cell(
            "relative z-10 w-9 shrink-0 text-right text-xs leading-4 font-normal text-muted-foreground tabular-nums @md:w-12",
            "age",
          )}
        >
          <RelativeTime at={updatedAt} tooltip={false} />
        </SharedTooltipTrigger>
      </span>
    </>
  );
}

function ReadyClaim({ root }: { root: MessageView }) {
  const me = useMe();
  const names = useActorNames();
  const myName = me.actor && names.get(me.actor) ? authorDisplay(me.actor, names).name : null;
  const { data: info } = useQuery(
    root.channel === null
      ? convexQuery(api.board.channelInfo, "skip")
      : q.channelInfo(root.board, root.channel),
  );
  const rights = root.channel === null ? taskScopeRights(me) : info?.rights;
  if (!rights?.label) return null;
  return (
    <span className="relative z-10 inline-flex">
      <TaskPrimaryAction
        compact
        root={root}
        rights={rights}
        variant="outline"
        claimHint={myName ? `Claim as ${myName}: take this task and start on it.` : undefined}
      />
    </span>
  );
}

/** Opens the task panel; the sibling Claim button keeps actions out of the row link. */
export function TaskRow({ summary, selected }: { summary: TaskSummary; selected: boolean }) {
  const { root } = summary;
  const pending = isPendingId(root.id);
  return (
    <div
      data-selected={selected || undefined}
      className={cn(
        "group/task relative flex items-center gap-2 px-3 py-2",
        taskRowReason(root) ? "h-16" : "h-14",
        selected
          ? "bg-selection-surface ring-1 ring-inset ring-primary/25 dark:ring-primary/35 [overflow-anchor:none]"
          : "hover:bg-accent/60",
        pending && "opacity-60",
      )}
    >
      <RowLines summary={summary} pending={pending} selected={selected} />
    </div>
  );
}
