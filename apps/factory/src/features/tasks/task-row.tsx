// One task in the list: state glyph, number and title, with its signals and people on the
// right, and its channel, owner, labels and last update below.
// After t3code@cba2f06 apps/web/src/components/issue/IssueRow.tsx and
// apps/web/src/components/pullRequest/PullRequestListRow.tsx (PullRequestRowLines).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "@tanstack/react-router";
import { HashIcon, Link2Icon, MessageSquareIcon } from "lucide-react";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { LabelChips } from "~/components/label-chips";
import { LeasePill, TaskStateGlyph } from "~/components/task-state";
import { RelativeTime } from "~/components/time";
import { isPendingId } from "~/data/optimistic";
import { actorName, titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";

import type { TaskSummary } from "./queries";

const ROW_CLASS =
  "@container/task-row flex w-full min-w-0 items-center gap-2.5 rounded-md px-3 py-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

function PersonAvatar({ actor, label }: { actor: string; label: string }) {
  return (
    <SharedTooltipTrigger
      label={`${label}: ${actorName(actor)}`}
      render={<span className="inline-flex rounded-full ring-1 ring-background" />}
    >
      <Avatar actor={actor} size="xs" />
    </SharedTooltipTrigger>
  );
}

function RowLines({ summary }: { summary: TaskSummary }) {
  const { root } = summary;
  const task = root.task;
  const title = titleOf(root.text) || "Untitled task";
  const people = [
    ...(task?.for ? [{ actor: task.for, label: "Assigned to" }] : []),
    ...(task?.claim && task.claim.actor !== task.for
      ? [{ actor: task.claim.actor, label: "Claimed by" }]
      : []),
  ];
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
          {isPendingId(root.id) ? "#…" : `#${root.id}`}
        </span>
        <span className="min-w-0 text-sm max-sm:line-clamp-2 sm:truncate">{title}</span>
        {task && task.needs.length > 0 ? (
          <SharedTooltipTrigger
            label={`Needs ${task.needs.map((n) => `#${n}`).join(", ")}`}
            render={
              <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground tabular-nums" />
            }
          >
            <Link2Icon aria-hidden="true" className="size-3" />
            {task.needs.length}
            <span className="sr-only"> needs</span>
          </SharedTooltipTrigger>
        ) : null}
        {summary.replies > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground tabular-nums">
            <MessageSquareIcon aria-hidden="true" className="size-3" />
            {summary.replies}
            <span className="sr-only"> {summary.replies === 1 ? "reply" : "replies"}</span>
          </span>
        ) : null}
        {people.length > 0 || task?.claim ? (
          <span className="ms-auto flex shrink-0 items-center gap-1.5 text-2xs">
            {people.length > 0 ? (
              <span className="flex items-center -space-x-1">
                {people.map((person) => (
                  <PersonAvatar actor={person.actor} key={person.label} label={person.label} />
                ))}
              </span>
            ) : null}
            {task?.claim ? <LeasePill until={task.claim.until} /> : null}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground">
        <span className="inline-flex min-w-0 shrink items-center gap-0.5">
          <HashIcon aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{root.channel}</span>
        </span>
        {task ? (
          <>
            <span aria-hidden="true">·</span>
            <ActorName
              actor={task.owner}
              className="shrink-0 font-normal text-muted-foreground"
              showVia={false}
            />
          </>
        ) : null}
        <LabelChips
          className="hidden min-w-0 flex-nowrap overflow-hidden @xl/task-row:flex"
          labels={root.labels}
          max={3}
        />
        <span className="ms-auto shrink-0 whitespace-nowrap tabular-nums">
          <RelativeTime at={Math.max(task?.updatedAt ?? 0, summary.lastActivityAt)} />
        </span>
      </span>
    </span>
  );
}

/** A task in the list. Opens its thread in the side panel; the open one is marked. */
export function TaskRow({ summary, selected }: { summary: TaskSummary; selected: boolean }) {
  const { root } = summary;
  const state = root.task?.state ?? "waiting";
  const pending = isPendingId(root.id);
  return (
    <div
      className={cn(
        "flex items-center rounded-md [contain-intrinsic-block-size:58px] [content-visibility:auto]",
        selected ? "bg-accent [overflow-anchor:none]" : "hover:bg-accent/60",
        pending && "opacity-60",
      )}
    >
      {pending ? (
        <div aria-busy="true" className={ROW_CLASS}>
          <TaskStateGlyph state={state} tooltip={false} />
          <RowLines summary={summary} />
        </div>
      ) : (
        <Link
          aria-current={selected ? "true" : undefined}
          className={ROW_CLASS}
          data-task-row=""
          search={threadSearch(root.id)}
          to="."
        >
          <TaskStateGlyph state={state} />
          <RowLines summary={summary} />
        </Link>
      )}
    </div>
  );
}
