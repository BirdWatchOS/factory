// A task root in the channel shows a small card after its text: its state, who holds it, what it
// needs, and the one main change you may make (Claim, Complete, Approve, Answer or Reopen). The
// full task panel opens with the thread.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Link2Icon } from "lucide-react";

import { ActorName } from "~/components/actor-name";
import { MessageText, ThreadLink } from "~/components/message-text";
import { LeasePill, TASK_STATE_STYLES, TaskStateChip } from "~/components/task-state";
import { isPendingId } from "~/data/optimistic";
import { TaskPrimaryAction } from "~/features/tasks/task-action-buttons";
import type { MessageView, TaskView } from "~/lib/board";

import { useTimelineActions } from "./timeline-actions";

export function TaskCard({ message, task }: { message: MessageView; task: TaskView }) {
  const actions = useTimelineActions();
  const pending = isPendingId(message.id);
  const claimed = task.state === "claimed" && task.claim !== null;
  const blocked = task.state === "blocked" && task.hold !== null;
  return (
    <div
      className={cn(
        "mt-1.5 flex max-w-xl flex-col gap-1 rounded-lg border border-s-[3px] bg-card px-3 py-2",
        TASK_STATE_STYLES[task.state].border,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <TaskStateChip state={task.state} />
        {pending ? null : (
          <span className="font-mono text-muted-foreground tabular-nums">#{message.id}</span>
        )}
        {claimed && task.claim ? (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <ActorName actor={task.claim.actor} className="text-xs" />
            <LeasePill until={task.claim.until} />
          </span>
        ) : task.for ? (
          <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
            for <ActorName actor={task.for} className="text-xs" />
          </span>
        ) : null}
        {task.needs.length > 0 ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground [&_a]:font-mono [&_a]:hover:text-foreground [&_a]:hover:underline">
            <Link2Icon aria-hidden="true" className="size-3" />
            needs
            {task.needs.map((need) => (
              <ThreadLink key={need} number={Number(need)} />
            ))}
          </span>
        ) : null}
        {pending || message.deleted ? null : (
          <TaskPrimaryAction className="ms-auto" root={message} rights={actions.rights} />
        )}
      </div>
      {blocked && task.hold ? (
        <p className="line-clamp-2 text-warning-foreground text-xs">{task.hold.reason}</p>
      ) : null}
      {task.state === "completed" && task.result ? (
        <MessageText
          className="line-clamp-2 text-muted-foreground text-xs"
          me={actions.me.actor}
          text={task.result}
        />
      ) : null}
      {(task.state === "failed" || task.state === "canceled") && task.reason ? (
        <p className="line-clamp-2 text-muted-foreground text-xs">{task.reason}</p>
      ) : null}
    </div>
  );
}
