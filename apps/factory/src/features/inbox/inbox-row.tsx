// One Inbox item: a task that waits on you (with Approve, Reject or Answer right here), a
// mention of you, or a task assigned to you. Unread items have a semibold title and a dot. The row opens
// its thread in the side panel; buttons inside it act without opening anything.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx (one decision per
// item, acted on in place).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Link } from "@tanstack/react-router";
import {
  CornerUpRightIcon,
  MessagesSquareIcon,
  CheckIcon,
  MailIcon,
  MessageSquareReplyIcon,
  PanelRightOpenIcon,
} from "lucide-react";
import { useState } from "react";

import { MessageTitle } from "~/components/message-text";
import { Avatar } from "~/components/avatar";
import { AssigneeChip, LeaseChip, TaskStateGlyph } from "~/components/task-state";
import { useMarkChannelRead, useMarkThreadRead } from "~/data/read-state";
import type { Me } from "~/data/queries";
import type { MessageView } from "~/lib/board";
import { taskSearch, threadSearch } from "~/lib/navigation";

import { STORY_LINK, StoryActor, StoryRow } from "../activity/story-row";
import { restorePreviewMentions } from "../activity/story-text";
import { InlineAnswer } from "../tasks/task-details";
import { type TaskRights, useTaskActions } from "../tasks/task-actions";
import { newestInThread, type InboxItem } from "./queries";
import { RootLink, rootOpenLabel, rootTitle } from "../search/root-link";

function rootOf(item: InboxItem): MessageView {
  return item.kind === "mention" ? item.mention.thread.root : item.thread.root;
}

/**
 * Where the item lives, after the verb. A task has no channel, and its subject line already shows
 * the task icon and number, so it needs no place here.
 */
function where(root: MessageView, task: string = ""): string {
  return root.channel === null ? task : ` · #${root.channel}`;
}

/** Summary words after the subject: who did what and where. */
function Headline({ item }: { item: InboxItem }) {
  const weight = "medium";
  if (item.kind === "mention") {
    return (
      <>
        <StoryActor actor={item.mention.by} weight={weight} />
        {" · "}
        <span className="text-muted-foreground">
          mentioned you{where(rootOf(item), " in a task")}
        </span>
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
        <StoryActor actor={task.hold.by} weight={weight} />
        {" · "}
        <span className="text-muted-foreground">
          {words}
          {where(item.thread.root)}
        </span>
      </>
    );
  }
  if (item.kind === "assigned" && task?.for) {
    return (
      <span className="text-muted-foreground">
        Assigned to <StoryActor actor={task.for} weight={weight} />
        {where(item.thread.root)}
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
              <Spinner />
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
  mentionActors,
}: {
  item: InboxItem;
  mentionActors: readonly string[];
  me: Me;
  selected: boolean;
  onMarkRead: (item: InboxItem) => void;
}) {
  const markThread = useMarkThreadRead();
  const markChannel = useMarkChannelRead();
  const root = rootOf(item);
  const task = root.task;
  const summary = item.kind === "mention" ? item.mention.thread : item.thread;
  const title = rootTitle(root, summary.title);
  const message = item.kind === "mention" ? item.mention.message : undefined;
  const body =
    item.kind === "mention"
      ? item.mention.message === root.id
        ? root.text
        : item.mention.thread.last?.id === item.mention.message
          ? item.mention.thread.last.text
          : restorePreviewMentions(item.mention.excerpt ?? "", mentionActors)
      : item.kind === "needs"
        ? (task?.hold?.reason ?? null)
        : null;
  const who =
    item.kind === "mention" ? item.mention.by : item.kind === "needs" ? task?.hold?.by : null;

  return (
    <StoryRow
      actions={
        <>
          <SharedTooltipTrigger
            label={item.unread ? "Mark read (E)" : "Mark unread"}
            render={
              <Button
                aria-label={`Mark #${root.id} ${item.unread ? "read" : "unread"}`}
                className="relative z-10"
                onClick={(event) => {
                  event.stopPropagation();
                  if (item.unread) onMarkRead(item);
                  else {
                    const through =
                      item.kind === "mention" ? Number(item.mention.message) : newestInThread(item);
                    markThread({
                      board: root.board,
                      root: Number(item.root),
                      through,
                      unread: true,
                    });
                    if (
                      item.kind === "mention" &&
                      item.mention.message === item.root &&
                      typeof root.channel === "string"
                    ) {
                      markChannel({
                        board: root.board,
                        channel: root.channel,
                        through: Number(item.root),
                        unread: true,
                      });
                    }
                  }
                }}
                size="icon-xs"
                variant="ghost-muted"
              />
            }
          >
            {item.unread ? <CheckIcon aria-hidden="true" /> : <MailIcon aria-hidden="true" />}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label="Open in panel"
            render={
              <Button
                aria-label="Open in panel"
                className="relative z-10"
                size="icon-xs"
                variant="ghost-muted"
                render={
                  <Link
                    to="."
                    search={(root.channel === null ? taskSearch : threadSearch)(root.id, message)}
                  />
                }
              />
            }
          >
            <PanelRightOpenIcon aria-hidden="true" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={rootOpenLabel(root)}
            render={
              <Button
                aria-label={rootOpenLabel(root)}
                onClick={(event) => event.stopPropagation()}
                className="relative z-10"
                size="icon-xs"
                variant="ghost-muted"
                render={<RootLink board={root.board} root={root} message={message} />}
              />
            }
          >
            <CornerUpRightIcon aria-hidden="true" />
          </SharedTooltipTrigger>
        </>
      }
      at={item.at}
      avatar={
        who ? (
          <Avatar actor={who} className="size-6" size="sm" />
        ) : task ? (
          <span className="grid size-6 shrink-0 place-items-center">
            <TaskStateGlyph state={task.state} />
          </span>
        ) : (
          <span aria-hidden="true" className="size-6 shrink-0" />
        )
      }
      headline={<Headline item={item} />}
      inboxRoot={item.root}
      me={me.actor}
      preview={body ? restorePreviewMentions(body, mentionActors) : null}
      selected={selected}
      subject={
        <>
          {task ? (
            <TaskStateGlyph className="size-3.5" state={task.state} />
          ) : (
            <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <Link
            className={`${STORY_LINK} flex min-w-0 flex-1 items-center gap-2 ${item.unread ? "font-semibold text-foreground" : "font-medium text-foreground/80"}`}
            data-inbox-row=""
            search={(root.channel === null ? taskSearch : threadSearch)(root.id, message)}
            to="."
          >
            <span className="min-w-0 truncate">
              <MessageTitle text={restorePreviewMentions(title, mentionActors)} me={me.actor} />
            </span>
            {root.channel === null ? (
              <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                #{root.id}
              </span>
            ) : null}
          </Link>
        </>
      }
      title={title}
      unread={item.unread}
    >
      {/* The state already shows as the named glyph before the title; only the claim adds chips. */}
      {item.kind === "assigned" && task?.claim ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <AssigneeChip actor={task.claim.actor} />
          <LeaseChip actor={task.claim.actor} until={task.claim.until} variant="text" />
        </div>
      ) : null}
      {item.kind === "needs" && task?.state === "blocked" ? (
        <NeedsYouActions me={me} root={root} />
      ) : null}
    </StoryRow>
  );
}
