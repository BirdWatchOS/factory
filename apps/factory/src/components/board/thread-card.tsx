// A thread in a list: its root, task state, labels, and reply count with the last replier.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { MessageSquareIcon } from "lucide-react";

import { actorName, type ThreadSummary, titleOf } from "~/lib/board";

import { ActorName, Avatar, LabelChips, TaskLine, TimeAgo } from "./bits";

export function ThreadCard({
  summary,
  selected,
  onOpen,
  showChannel = false,
  compact = false,
}: {
  summary: ThreadSummary;
  selected?: boolean;
  onOpen: () => void;
  showChannel?: boolean;
  compact?: boolean;
}) {
  const root = summary.root;
  const title = root.deleted ? "Deleted message" : titleOf(root.text) || "(no text)";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex w-full gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-accent/50",
        selected && "bg-accent",
      )}
    >
      <Avatar actor={root.author.actor} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-mono text-muted-foreground">#{root.id}</span>
          {showChannel ? (
            <span className="font-mono text-muted-foreground">{root.channel}</span>
          ) : null}
          <ActorName actor={root.author.actor} />
          <TimeAgo at={root.createdAt} />
        </div>
        <p className={cn("truncate text-sm", root.deleted && "text-muted-foreground italic")}>
          {title}
        </p>
        {!compact && root.task ? <TaskLine task={root.task} /> : null}
        {root.task?.state === "completed" && root.task.result ? (
          <p className="truncate text-muted-foreground text-xs">Result: {root.task.result}</p>
        ) : null}
        {(root.task?.state === "failed" || root.task?.state === "canceled") && root.task.reason ? (
          <p className="truncate text-muted-foreground text-xs">Reason: {root.task.reason}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
          <LabelChips labels={root.labels} />
          {summary.replies > 0 ? (
            <span className="inline-flex items-center gap-1">
              <MessageSquareIcon className="size-3" />
              {summary.replies} {summary.replies === 1 ? "reply" : "replies"}
              {summary.last ? <> · last by {actorName(summary.last.author.actor)}</> : null}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}
