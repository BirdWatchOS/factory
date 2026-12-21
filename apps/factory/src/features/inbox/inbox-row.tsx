// One Inbox item: a mention of you, a task assigned to you, or a task run: "Run ended" (a run you
// sent, or one on a task assigned to you, ended) or "Waiting for you" (a run asked you; it has no
// Mark read, since it clears when you reply). Unread items have a semibold title and a dot. The row opens its thread in the side panel; buttons inside it act without opening
// anything. An assigned task's status glyph is its status menu, its row actions hold its priority
// and assignee menus, and S, P, A and I change it while the row has focus
// (features/tasks/task-keys.ts). On the Assigned tab a checkbox selects it, to change many tasks
// at once (features/tasks/selection).
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx (one decision per
// item, acted on in place).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "~/lib/router";
import {
  CornerUpRightIcon,
  MessagesSquareIcon,
  CheckIcon,
  MailIcon,
  PanelRightOpenIcon,
} from "lucide-react";

import { MessageTitle } from "~/components/message-text";
import { Avatar } from "~/components/avatar";
import { TaskStatusGlyph } from "~/components/task-status";
import { useMarkChannelRead, useMarkThreadRead } from "~/data/read-state";
import type { Me } from "~/data/queries";
import { type MessageView, rootKind } from "~/lib/board";
import { taskSearch, threadSearch } from "~/lib/navigation";

import { STORY_LINK, StoryActor, StoryRow } from "../activity/story-row";
import { restorePreviewMentions } from "../activity/story-text";
import { SelectionCheckbox, useRowSelection } from "../tasks/selection/selection";
import { taskTargetKey } from "../tasks/task-keys";
import { AssigneeMenu, PriorityMenu, StatusMenu, useTaskMenus } from "../tasks/task-menus";
import { clearsOnReply, newestInThread, type InboxItem } from "./queries";
import { RootLink, rootOpenLabel, rootTitle } from "../search/root-link";
import { outcomeLabel } from "../tasks/agent-run/runs-list";

function rootOf(item: InboxItem): MessageView {
  return summaryOf(item).root;
}

function summaryOf(item: InboxItem) {
  if (item.kind === "mention") return item.mention.thread;
  if (item.kind === "run") return item.run.thread;
  return item.thread;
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
  if (item.kind === "run") {
    const { run, reason } = item.run;
    if (reason === "waiting") {
      return (
        <>
          <span className="font-medium text-foreground">Waiting for you</span>
          <span className="text-muted-foreground">
            {" "}
            · Claude asked you a question. It clears when you reply.
          </span>
        </>
      );
    }
    return (
      <>
        <span className="font-medium text-foreground">Run ended</span>
        <span className="text-muted-foreground"> · {outcomeLabel(run).text}</span>
      </>
    );
  }
  const task = item.thread.root.task;
  if (item.kind === "assigned" && task?.assignee) {
    return (
      <span className="text-muted-foreground">
        Assigned to <StoryActor actor={task.assignee} weight={weight} />
        {where(item.thread.root)}
      </span>
    );
  }
  return <span className="text-muted-foreground">Assigned to you</span>;
}

export function InboxRow({
  item,
  me,
  selected,
  onMarkRead,
  mentionActors,
  selectable = false,
}: {
  item: InboxItem;
  mentionActors: readonly string[];
  me: Me;
  selected: boolean;
  onMarkRead: (item: InboxItem) => void;
  /** The Assigned tab: a checkbox selects the task, to change many at once. */
  selectable?: boolean;
}) {
  const markThread = useMarkThreadRead();
  const markChannel = useMarkChannelRead();
  const root = rootOf(item);
  const task = root.task;
  const summary = summaryOf(item);
  const title = rootTitle(root, summary.title);
  const message = item.kind === "mention" ? item.mention.message : undefined;
  const body =
    item.kind === "mention"
      ? item.mention.message === root.id
        ? root.text
        : item.mention.thread.last?.id === item.mention.message
          ? item.mention.thread.last.text
          : restorePreviewMentions(item.mention.excerpt ?? "", mentionActors)
      : null;
  const who =
    item.kind === "mention" ? item.mention.by : item.kind === "run" ? item.run.run.actor : null;
  const editable = item.kind === "assigned" && Boolean(task) && !root.deleted;
  const { change, control } = useTaskMenus(root, "row", editable);
  const canSelect = selectable && editable;
  const selection = useRowSelection(root, canSelect);

  return (
    <StoryRow
      actions={
        <>
          {task && editable ? (
            <>
              <PriorityMenu
                onPick={(priority) => change({ priority })}
                place="row"
                priority={task.priority}
                {...control("priority")}
              />
              <AssigneeMenu
                assignee={task.assignee}
                board={root.board}
                onPick={(assignee) => change({ assignee })}
                place="row"
                {...control("assignee")}
              />
            </>
          ) : null}
          {clearsOnReply(item) ? null : (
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
                        item.kind === "mention"
                          ? Number(item.mention.message)
                          : newestInThread(item);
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
          )}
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
                    search={(rootKind(root) === "task" ? taskSearch : threadSearch)(
                      root.id,
                      message,
                    )}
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
      className={cn("group/select", selection.selected && "bg-accent/70")}
      rowProps={
        canSelect
          ? {
              ...selection.row,
              "data-checked": selection.selected || undefined,
              "data-select-id": root.id,
            }
          : undefined
      }
      avatar={
        who ? (
          <Avatar actor={who} className="size-6" size="sm" />
        ) : task && editable ? (
          <span className="grid size-6 shrink-0 place-items-center">
            <StatusMenu
              onPick={(status) => change({ status })}
              place="row"
              status={task.status}
              {...control("status")}
            />
          </span>
        ) : task ? (
          <span className="grid size-6 shrink-0 place-items-center">
            <TaskStatusGlyph status={task.status} />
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
          {canSelect ? (
            <SelectionCheckbox
              any={selection.any}
              label={`Select #${root.id} (X)`}
              onClick={selection.checkbox.onClick}
              selected={selection.selected}
            />
          ) : null}
          {task ? (
            <TaskStatusGlyph className="size-3.5" status={task.status} />
          ) : (
            <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <Link
            className={`${STORY_LINK} flex min-w-0 flex-1 items-center gap-2 ${item.unread ? "font-semibold text-foreground" : "font-medium text-foreground/80"}`}
            data-inbox-row=""
            search={(rootKind(root) === "task" ? taskSearch : threadSearch)(root.id, message)}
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
      taskTarget={editable ? taskTargetKey("row", root.board, root.id) : undefined}
      title={title}
      unread={item.unread}
    ></StoryRow>
  );
}
