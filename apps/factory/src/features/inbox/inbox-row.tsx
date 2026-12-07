// One Inbox item: a task that waits on you (with Approve, Reject or Answer right here), a
// mention of you, or a task assigned to you. Unread items are bold with a dot. The row opens
// its thread in the side panel; buttons inside it act without opening anything.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx (one decision per
// item, acted on in place).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Link } from "@tanstack/react-router";
import { CheckIcon, MessageSquareReplyIcon } from "lucide-react";
import { useState } from "react";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { MessageText } from "~/components/message-text";
import { LeasePill, TaskStateChip, TaskStateGlyph } from "~/components/task-state";
import { RelativeTime } from "~/components/time";
import type { Me } from "~/data/queries";
import { actorName, type MessageView, titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";

import { InlineAnswer } from "../tasks/task-details";
import { type TaskRights, useTaskActions } from "../tasks/task-actions";
import type { InboxItem } from "./queries";

const STRETCH =
  "outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset";

function rootOf(item: InboxItem): MessageView {
  return item.kind === "mention" ? item.mention.thread.root : item.thread.root;
}

/** The first line: who did what, in plain words. */
function Headline({ item }: { item: InboxItem }) {
  if (item.kind === "mention") {
    return (
      <>
        <ActorName actor={item.mention.by} />{" "}
        <span className="text-muted-foreground">mentioned you</span>
      </>
    );
  }
  const task = item.thread.root.task;
  if (item.kind === "needs" && task?.hold) {
    const words =
      task.hold.kind === "needs_input"
        ? "asked you a question"
        : task.hold.kind === "awaiting_approval"
          ? "asks for your approval"
          : task.hold.kind === "edited"
            ? "changed the brief, so it is on hold"
            : "put it on hold";
    return (
      <>
        <ActorName actor={task.hold.by} /> <span className="text-muted-foreground">{words}</span>
      </>
    );
  }
  if (item.kind === "assigned" && task?.for) {
    return (
      <span className="text-muted-foreground">
        Assigned to <ActorName actor={task.for} />
      </span>
    );
  }
  return <span className="text-muted-foreground">Waiting on you</span>;
}

/** Approve, Reject, Answer or Unblock, right in the row. */
function NeedsYouActions({ root, me }: { root: MessageView; me: Me }) {
  const rights: TaskRights = { post: true, label: true, manage: me.role === "owner", owner: true };
  const actions = useTaskActions(root, rights);
  const [answering, setAnswering] = useState(false);
  const { primary, secondary } = actions;
  if (!primary) return null;
  const answerFirst = primary.id === "answer";
  return (
    <div className="relative z-10 flex flex-col gap-2 pt-1">
      {answering && actions.canAnswer ? (
        <InlineAnswer actions={actions} autoFocus className="max-w-xl" />
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            disabled={actions.pending}
            onClick={answerFirst ? () => setAnswering(true) : primary.run}
            size="xs"
            variant="default"
          >
            {actions.pending && !answerFirst ? (
              <Spinner className="size-3" />
            ) : answerFirst ? (
              <MessageSquareReplyIcon aria-hidden="true" />
            ) : primary.id === "approve" ? (
              <CheckIcon aria-hidden="true" />
            ) : (
              <primary.icon aria-hidden="true" />
            )}
            {primary.label}
          </Button>
          {secondary ? (
            <SharedTooltipTrigger
              label={secondary.hint}
              render={
                <Button
                  disabled={actions.pending}
                  onClick={secondary.run}
                  size="xs"
                  variant={secondary.destructive ? "destructive-outline" : "outline"}
                />
              }
            >
              <secondary.icon aria-hidden="true" />
              {secondary.label}
            </SharedTooltipTrigger>
          ) : null}
        </div>
      )}
      {answering && actions.canAnswer ? (
        <div>
          <Button onClick={() => setAnswering(false)} size="xs" variant="ghost">
            Not now
          </Button>
        </div>
      ) : null}
      {actions.dialog}
    </div>
  );
}

export function InboxRow({
  item,
  me,
  selected,
  onMarkRead,
}: {
  item: InboxItem;
  me: Me;
  selected: boolean;
  onMarkRead: (item: InboxItem) => void;
}) {
  const root = rootOf(item);
  const task = root.task;
  const title = titleOf(root.text) || (task ? "Untitled task" : "Message");
  const message = item.kind === "mention" ? item.mention.message : undefined;
  const body =
    item.kind === "mention"
      ? (item.mention.excerpt ?? null)
      : item.kind === "needs"
        ? (task?.hold?.reason ?? null)
        : null;
  const who =
    item.kind === "mention" ? item.mention.by : item.kind === "needs" ? task?.hold?.by : null;

  return (
    <article
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group/inbox relative flex gap-3 rounded-md py-2.5 ps-5 pe-3",
        selected ? "bg-accent" : "hover:bg-accent/60",
      )}
      data-inbox-root={item.root}
    >
      {item.unread ? (
        <span
          aria-hidden="true"
          className="absolute start-1.5 top-4 size-2 rounded-full bg-primary"
        />
      ) : null}
      {who ? (
        <Avatar actor={who} className="mt-0.5" size="sm" />
      ) : task ? (
        <span className="mt-1 grid size-7 shrink-0 place-items-center">
          <TaskStateGlyph state={task.state} />
        </span>
      ) : (
        <span aria-hidden="true" className="size-7 shrink-0" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex min-w-0 items-baseline gap-1.5 text-sm">
          <span className="min-w-0 truncate">
            <Headline item={item} />
          </span>
          {item.unread ? <span className="sr-only">Unread.</span> : null}
          <RelativeTime className="ms-auto shrink-0 text-muted-foreground text-xs" at={item.at} />
        </p>
        <p className="flex min-w-0 items-center gap-1.5 text-sm">
          {task ? <TaskStateGlyph className="size-3.5" state={task.state} /> : null}
          <Link
            className={cn(
              "min-w-0 truncate text-foreground",
              item.unread ? "font-semibold" : "font-medium",
              STRETCH,
            )}
            data-inbox-row=""
            search={threadSearch(root.id, message)}
            to="."
          >
            <span className="me-1 font-mono font-normal text-muted-foreground tabular-nums">
              #{root.id}
            </span>
            {title}
          </Link>
          <span className="shrink-0 text-muted-foreground text-xs">in #{root.channel}</span>
        </p>
        {item.kind === "assigned" && task ? (
          <p className="flex flex-wrap items-center gap-1.5 text-xs">
            <TaskStateChip state={task.state} />
            {task.claim ? (
              <>
                <span className="text-muted-foreground">
                  claimed by {actorName(task.claim.actor)}
                </span>
                <LeasePill until={task.claim.until} />
              </>
            ) : null}
          </p>
        ) : null}
        {body ? (
          <div className="line-clamp-3 max-h-[3.6lh] max-w-full overflow-hidden [&_a]:relative [&_a]:z-10">
            <MessageText
              className="text-[13px] text-muted-foreground"
              me={me.actor}
              preview
              text={body}
            />
          </div>
        ) : null}
        {item.kind === "needs" && task?.state === "blocked" ? (
          <NeedsYouActions me={me} root={root} />
        ) : null}
      </div>
      {item.unread ? (
        <SharedTooltipTrigger
          label="Mark read (E)"
          render={
            <Button
              aria-label={`Mark #${root.id} read`}
              className="relative z-10 shrink-0 self-start opacity-0 focus-visible:opacity-100 group-hover/inbox:opacity-100 group-focus-within/inbox:opacity-100 max-sm:opacity-100"
              onClick={() => onMarkRead(item)}
              size="icon-xs"
              variant="ghost-muted"
            />
          }
        >
          <CheckIcon aria-hidden="true" />
        </SharedTooltipTrigger>
      ) : null}
    </article>
  );
}
