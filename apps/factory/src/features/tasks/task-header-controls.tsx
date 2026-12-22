// The task panel's header, under the title, as in Linear: one row of controls (Status, Priority,
// Assignee, Labels, Send to agent or the open run's chip with Stop, agent-run/send-to-agent.tsx),
// the Blocked flag, the task's number (a click copies its link), and the task's "..." menu (Edit
// title, Description history, Copy link, Copy ID, Agent runs, Delete task). The row wraps when the
// panel is narrow. At phone width Priority and Assignee show their icon alone, so Status, Priority
// and Assignee share the first line; Labels (its icon alone when the task has none), Send to agent
// (its icon alone) and the number share a second one, and the Blocked flag goes below them.
// On a touch phone Priority and Assignee have 44 px touch targets, as the Tasks page rows'
// buttons do. The menus open as dropdowns that fit the screen there.
// S, P, A, L and I act here while the panel is open (task-keys.ts).
import { anchoredToastManager, toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  BotIcon,
  EllipsisIcon,
  HashIcon,
  HistoryIcon,
  LinkIcon,
  PencilIcon,
  TrashIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { appOrigin } from "~/components/message-text";
import { useMe } from "~/data/queries";
import { useRemoveMutation } from "~/features/chat/mutations";
import type { MessageView } from "~/lib/board";

import { AgentRunsDialog } from "./agent-run/runs-list";
import { sendMenuAvailable } from "./agent-run/send-to-agent";
import { openDescriptionHistory } from "./description/history-store";
import { taskRowReason } from "./task-list-model";
import { AssigneeMenu, LabelsMenu, PriorityMenu, StatusMenu, useTaskMenus } from "./task-menus";
import { taskHeading } from "./task-title";

/** The task's address in the web app: the Tasks page with the task open. */
export function taskLink(board: string, id: string): string {
  return `${appOrigin()}/board/${encodeURIComponent(board)}/tasks?task=${encodeURIComponent(id)}`;
}

/** Copies text, then says so: beside `anchor`, or in a toast. */
export async function copyWithToast(text: string, done: string, anchor?: Element | null) {
  try {
    await navigator.clipboard.writeText(text);
    if (anchor) {
      anchoredToastManager.add({
        title: done,
        timeout: 1000,
        positionerProps: { anchor },
        data: { tooltipStyle: true },
      });
    } else toastManager.add({ type: "success", title: done, timeout: 2000 });
  } catch {
    toastManager.add({ type: "error", title: "Couldn't copy" });
  }
}

/**
 * Open blockers as "Blocked by #9, #11" (a private one as "a private task"), or null when
 * nothing open blocks the task.
 */
export function blockedLabel(root: MessageView): string | null {
  return taskRowReason(root);
}

export function TaskHeaderControls({
  root,
  canEdit,
  sendToAgent = null,
}: {
  root: MessageView;
  /** You may change the task: you can post in it and it is not deleted. */
  canEdit: boolean;
  /** The Send to agent button, beside Labels. */
  sendToAgent?: ReactNode;
}) {
  const { change, control } = useTaskMenus(root, "panel", canEdit);
  const task = root.task;
  if (!task) return null;
  const blocked = blockedLabel(root);
  const disabled = !canEdit;
  return (
    <div
      // The line break below is a line of its own, between two gaps: half gaps at phone width.
      // On a touch phone every button's touch target is 44 px tall and Priority's and Assignee's
      // 44 px wide (task-menus.tsx), so the buttons sit 18 px apart and the lines 16 px apart,
      // and no two targets overlap.
      className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1 max-sm:gap-y-0.75 max-sm:pointer-coarse:gap-x-4.5 max-sm:pointer-coarse:gap-y-2 max-sm:pointer-coarse:pt-2.5"
      data-task-controls=""
    >
      <StatusMenu
        disabled={disabled}
        onPick={(status) => change({ status })}
        place="header"
        status={task.status}
        {...control("status")}
      />
      <PriorityMenu
        disabled={disabled}
        onPick={(priority) => change({ priority })}
        place="header"
        priority={task.priority}
        touchTarget
        {...control("priority")}
      />
      <AssigneeMenu
        assignee={task.assignee}
        board={root.board}
        disabled={disabled}
        onPick={(assignee) => change({ assignee })}
        place="header"
        touchTarget
        {...control("assignee")}
      />
      {/* At phone width the rest starts a second line. */}
      <span aria-hidden="true" className="h-0 basis-full sm:hidden" />
      {/* Labels, Send to agent and the number share that line, as icons where needed; the
          Blocked flag goes below them there. Wider, the group is not a box of its own. */}
      <div className="flex min-w-0 max-w-full items-center gap-1.5 max-sm:pointer-coarse:gap-x-4.5 sm:contents">
        <LabelsMenu disabled={disabled} root={root} {...control("labels")} />
        {sendToAgent}
        {blocked ? <BlockedFlag className="max-sm:hidden" text={blocked} /> : null}
        <SharedTooltipTrigger
          label="Copy link"
          render={
            <Button
              aria-label={`Copy the link to task #${root.id}`}
              className="shrink-0"
              onClick={(event) =>
                void copyWithToast(taskLink(root.board, root.id), "Copied", event.currentTarget)
              }
              size="xs"
              type="button"
              variant="ghost-muted"
            />
          }
        >
          <span className="font-mono tabular-nums">#{root.id}</span>
        </SharedTooltipTrigger>
      </div>
      {blocked ? <BlockedFlag className="sm:hidden" text={blocked} /> : null}
    </div>
  );
}

/** "Blocked by #9, #11" beside the task's controls. */
function BlockedFlag({ text, className }: { text: string; className: string }) {
  return (
    <span
      className={cn(
        "rounded-md bg-warning/10 px-1.5 py-0.5 text-warning-foreground text-xs",
        className,
      )}
    >
      {text}
    </span>
  );
}

/** The task's "..." menu in the panel header, with its delete confirmation. */
export function TaskMoreMenu({
  root,
  onEditTitle,
  canDelete,
  onDeleted,
  finalFocus,
}: {
  root: MessageView;
  onEditTitle?: (() => void) | undefined;
  /** You wrote the task, or you own the board. */
  canDelete: boolean;
  /** Called after Delete, to close the panel. */
  onDeleted: () => void;
  finalFocus?: ComponentProps<typeof MenuPopup>["finalFocus"];
}) {
  const me = useMe();
  const remove = useRemoveMutation(me);
  const [deleting, setDeleting] = useState(false);
  const [runs, setRuns] = useState<{ canSend: boolean } | null>(null);
  return (
    <>
      <Menu>
        <SharedTooltipTrigger
          label="Task actions"
          render={
            <MenuTrigger
              render={
                <Button aria-label="Task actions" size="icon-sm" type="button" variant="ghost" />
              }
            />
          }
        >
          <EllipsisIcon aria-hidden="true" />
        </SharedTooltipTrigger>
        <MenuPopup align="end" finalFocus={finalFocus}>
          {onEditTitle ? (
            <MenuItem onClick={onEditTitle}>
              <PencilIcon aria-hidden="true" />
              Edit title
            </MenuItem>
          ) : null}
          {/* An old task whose title is its text's first line has no description history. */}
          {!root.deleted && !taskHeading(root).legacy ? (
            <MenuItem onClick={() => openDescriptionHistory(root.board, root.id)}>
              <HistoryIcon aria-hidden="true" />
              Description history
            </MenuItem>
          ) : null}
          <MenuItem
            onClick={() => void copyWithToast(taskLink(root.board, root.id), "Copied the link")}
          >
            <LinkIcon aria-hidden="true" />
            Copy link
          </MenuItem>
          <MenuItem onClick={() => void copyWithToast(`#${root.id}`, `Copied #${root.id}`)}>
            <HashIcon aria-hidden="true" />
            Copy ID
          </MenuItem>
          {root.task ? (
            <MenuItem onClick={() => setRuns({ canSend: sendMenuAvailable() })}>
              <BotIcon aria-hidden="true" />
              Agent runs
            </MenuItem>
          ) : null}
          {canDelete ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => setDeleting(true)} variant="destructive">
                <TrashIcon aria-hidden="true" />
                Delete task
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
      <AgentRunsDialog
        board={root.board}
        canSend={runs?.canSend ?? false}
        onOpenChange={(open) => {
          if (!open) setRuns(null);
        }}
        open={runs !== null}
        task={root.id}
      />
      <ConfirmDialog
        confirmLabel="Delete task"
        description="The task moves to Canceled and its description disappears for everyone. Replies stay."
        onConfirm={() => {
          remove.mutate({ board: root.board, id: root.id });
          onDeleted();
        }}
        onOpenChange={setDeleting}
        open={deleting}
        title={`Delete task #${root.id}?`}
      />
    </>
  );
}
