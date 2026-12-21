// A thread's title can grow to two lines and be edited in place. A task shows its title, then its
// controls (status, priority, assignee, labels, Send to agent and number,
// features/tasks/task-header-controls.tsx);
// anyone who may post in the task renames it.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestTitleEditor.tsx (detail title scale).
// After t3code@cba2f06 apps/web/src/components/WorkspacePageHeader.tsx (spacing and actions).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "~/lib/router";
import { ArrowLeftIcon, EllipsisIcon, LinkIcon, PencilIcon, TrashIcon, XIcon } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { CopyButton } from "~/components/copy-button";
import { appOrigin } from "~/components/message-text";
import { useMe } from "~/data/queries";
import { useEditMutation, useRemoveMutation } from "~/features/chat/mutations";
import { isOwn, type TimelineRights } from "~/features/chat/message/timeline-actions";
import { useRenameTask } from "~/features/tasks/mutations";
import { SendToAgent } from "~/features/tasks/agent-run/send-to-agent";
import { TaskHeaderControls, TaskMoreMenu } from "~/features/tasks/task-header-controls";
import type { MessageView } from "~/lib/board";
import { oneLineTitle } from "~/lib/title";
import { PANEL_SHEET_HEADER_START } from "~/shell/panel-header";

export function ThreadHeader({
  board,
  channel,
  root,
  title = "Thread",
  task,
  message,
  rights,
  headingId,
  headingRef,
  scrolled = false,
  onClose,
  onBack,
}: {
  board: string;
  channel: string | null;
  root: string;
  title?: string;
  /** A task's root, and whether you may change it (post in it). */
  task?: { root: MessageView; canEdit: boolean } | undefined;
  message?: MessageView | undefined;
  rights?: TimelineRights | undefined;
  headingId: string;
  headingRef?: Ref<HTMLHeadingElement>;
  scrolled?: boolean;
  onClose: () => void;
  /** Back to the Files list that opened this thread: shown at every width. */
  onBack?: (() => void) | undefined;
}) {
  const me = useMe();
  const edit = useEditMutation();
  const rename = useRenameTask();
  const remove = useRemoveMutation(me);
  const titleInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [clamped, setClamped] = useState(false);
  useEffect(() => {
    const node = heading.current;
    if (!node) return;
    const measure = () => setClamped(node.scrollHeight > node.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- remeasure changed text and the remounted heading after editing
  }, [title, editing]);
  useImperativeHandle(headingRef, () => heading.current!, [editing]);
  const isTask = message?.task !== undefined || task !== undefined;
  const canEdit = task
    ? task.canEdit && !task.root.deleted
    : !!message && !message.deleted && isOwn(message, me);
  const canDelete =
    !!message && !message.deleted && (isOwn(message, me) || rights?.manage === true) && !isTask;
  const focusHeading = () =>
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  const beginEdit = () => {
    setDraft(title);
    setEditing(true);
  };
  const cancel = () => {
    setEditing(false);
    focusHeading();
  };
  const save = () => {
    if (!editing) return;
    const value = draft.trim();
    setEditing(false);
    if (value && value !== title) {
      if (task) rename(task.root, value);
      else edit.mutate({ board, id: root, title: value });
    }
    focusHeading();
  };
  const copyUrl = () => {
    const base = `${appOrigin()}/board/${encodeURIComponent(board)}`;
    return isTask || channel === null
      ? `${base}/tasks?task=${encodeURIComponent(root)}`
      : `${base}/c/${channel.split("/").map(encodeURIComponent).join("/")}?thread=${encodeURIComponent(root)}`;
  };
  return (
    <header
      data-auto-height=""
      className={cn(
        "z-10 flex min-h-(--workspace-topbar-height) shrink-0 items-start gap-1 border-b bg-background ps-4 pe-2 pt-3 pb-2.5",
        PANEL_SHEET_HEADER_START,
        scrolled ? "border-border" : "border-transparent",
      )}
    >
      {onBack ? (
        <SharedTooltipTrigger
          label="Back to files"
          render={
            <Button
              aria-label="Back to files"
              className="-ms-2 shrink-0"
              onClick={onBack}
              size="icon-sm"
              type="button"
              variant="ghost"
            />
          }
        >
          <ArrowLeftIcon aria-hidden />
        </SharedTooltipTrigger>
      ) : (
        <SharedTooltipTrigger
          label={channel ? `Back to #${channel}` : "Back"}
          render={
            <Button
              aria-label={channel ? `Back to #${channel}` : "Back"}
              className="-ms-2 shrink-0 sm:hidden"
              onClick={onClose}
              size="icon-sm"
              type="button"
              variant="ghost"
            />
          }
        >
          <ArrowLeftIcon aria-hidden />
        </SharedTooltipTrigger>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {editing ? (
          <input
            ref={titleInput}
            aria-label={isTask ? "Task title" : "Thread title"}
            id={headingId}
            autoFocus
            className="-mx-1 w-full rounded-md bg-background px-1 text-base leading-snug font-semibold text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20"
            maxLength={200}
            value={draft}
            onChange={(event) => setDraft(oneLineTitle(event.target.value))}
            onBlur={save}
            onPaste={(event) => {
              const text = event.clipboardData.getData("text/plain");
              if (!/[\r\n]/.test(text)) return;
              event.preventDefault();
              const input = event.currentTarget;
              const start = input.selectionStart ?? 0,
                end = input.selectionEnd ?? start;
              setDraft(
                (draft.slice(0, start) + text.replace(/[\r\n]+/g, " ") + draft.slice(end)).slice(
                  0,
                  200,
                ),
              );
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancel();
              }
              if (event.key === "Enter") {
                event.preventDefault();
                save();
              }
            }}
          />
        ) : (
          <SharedTooltipTrigger
            disabled={!clamped}
            label={title}
            render={
              <h2
                className={cn(
                  "line-clamp-2 text-base leading-snug font-semibold text-foreground outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring",
                  canEdit && "cursor-text",
                )}
                id={headingId}
                ref={heading}
                tabIndex={-1}
                onClick={canEdit ? beginEdit : undefined}
              />
            }
          >
            {title}
          </SharedTooltipTrigger>
        )}
        {task?.root.task ? (
          <TaskHeaderControls
            canEdit={canEdit}
            root={task.root}
            sendToAgent={<SendToAgent canPost={canEdit} place="header" root={task.root} />}
          />
        ) : isTask ? (
          <span className="text-xs leading-4 text-muted-foreground tabular-nums">#{root}</span>
        ) : channel ? (
          <Link
            className="block min-w-0 truncate rounded-sm text-xs leading-4 text-muted-foreground tabular-nums hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            params={{ board, _splat: channel }}
            search={(prev) => ({ ...prev })}
            to="/board/$board/c/$"
          >
            #{channel}
          </Link>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <CopyButton
          icon={LinkIcon}
          label="Copy link"
          size="icon-sm"
          value={copyUrl}
          variant="ghost"
        />
        {/* The ··· sits between Copy link and Close in both panels. */}
        {task ? (
          <TaskMoreMenu
            canDelete={!task.root.deleted && (isOwn(task.root, me) || rights?.manage === true)}
            finalFocus={() => titleInput.current ?? heading.current ?? true}
            onDeleted={onClose}
            onEditTitle={canEdit ? beginEdit : undefined}
            root={task.root}
          />
        ) : null}
        {!isTask && (canEdit || canDelete) ? (
          <Menu>
            <SharedTooltipTrigger
              label="Thread actions"
              render={
                <MenuTrigger
                  render={
                    <Button
                      aria-label="Thread actions"
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    />
                  }
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </SharedTooltipTrigger>
            <MenuPopup align="end" finalFocus={() => titleInput.current ?? heading.current ?? true}>
              {canEdit ? (
                <MenuItem onClick={beginEdit}>
                  <PencilIcon aria-hidden />
                  Edit title
                </MenuItem>
              ) : null}
              {canDelete ? (
                <MenuItem variant="destructive" onClick={() => setDeleting(true)}>
                  <TrashIcon aria-hidden />
                  Delete thread
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
        <SharedTooltipTrigger
          label={isTask ? "Close task (Esc)" : "Close thread (Esc)"}
          render={
            <Button
              aria-label={isTask ? "Close task" : "Close thread"}
              onClick={onClose}
              size="icon-sm"
              type="button"
              variant="ghost"
            />
          }
        >
          <XIcon aria-hidden />
        </SharedTooltipTrigger>
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete thread #${root}?`}
        description="The opening post disappears for everyone. Replies stay."
        confirmLabel="Delete thread"
        onConfirm={() => {
          remove.mutate({ board, id: root });
          onClose();
        }}
      />
    </header>
  );
}
