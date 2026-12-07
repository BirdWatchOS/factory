// Buttons for the changes useTaskActions allows: the panel's action bar, the state menu in the
// panel's title row, and the one main button on a task card in the channel.
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx (state menu) and
// apps/web/src/components/pullRequest/PullRequestDetailLayout.tsx (one primary action).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Button,
  type ButtonSize,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { ChevronDownIcon, EllipsisIcon } from "lucide-react";

import { TASK_STATE_STYLES, TaskStateChip } from "~/components/task-state";
import type { MessageView, TaskState } from "~/lib/board";

import { type TaskAction, type TaskActions, type TaskRights, useTaskActions } from "./task-actions";

function ActionButton({
  action,
  variant,
  size,
  pending,
}: {
  action: TaskAction;
  variant: "default" | "outline" | "destructive-outline";
  size: ButtonSize;
  pending: boolean;
}) {
  const Icon = action.icon;
  return (
    <SharedTooltipTrigger
      label={action.hint}
      render={
        <Button
          disabled={pending}
          onClick={action.run}
          size={size}
          type="button"
          variant={variant}
        />
      }
    >
      {pending && variant === "default" ? (
        <Spinner className="size-3.5" />
      ) : (
        <Icon aria-hidden="true" />
      )}
      {action.label}
    </SharedTooltipTrigger>
  );
}

function MenuItems({ actions }: { actions: TaskActions }) {
  return (
    <>
      {actions.more.map((action) => (
        <MenuItem disabled={actions.pending} key={action.id} onClick={action.run}>
          <action.icon aria-hidden="true" />
          {action.label}
        </MenuItem>
      ))}
      {actions.more.length > 0 && actions.destructive.length > 0 ? <MenuSeparator /> : null}
      {actions.destructive.map((action) => (
        <MenuItem
          disabled={actions.pending}
          key={action.id}
          onClick={action.run}
          variant="destructive"
        >
          <action.icon aria-hidden="true" />
          {action.label}
        </MenuItem>
      ))}
    </>
  );
}

/**
 * The task panel's action bar: one main button, one secondary, and a menu for the rest with
 * destructive changes last. Nothing renders when you may not change the task.
 */
export function TaskActionBar({
  actions,
  className,
}: {
  actions: TaskActions;
  className?: string;
}) {
  const { primary, secondary, more, destructive, pending } = actions;
  if (!primary && !secondary && more.length === 0 && destructive.length === 0) return null;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {primary ? (
        <ActionButton action={primary} pending={pending} size="sm" variant="default" />
      ) : null}
      {secondary ? (
        <ActionButton
          action={secondary}
          pending={pending}
          size="sm"
          variant={secondary.destructive ? "destructive-outline" : "outline"}
        />
      ) : null}
      {more.length > 0 || destructive.length > 0 ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                aria-label="More task actions"
                className="ms-auto"
                size="icon-sm"
                type="button"
                variant="ghost"
              />
            }
          >
            <EllipsisIcon aria-hidden="true" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItems actions={actions} />
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

/**
 * The task's state as a menu button: its items are the changes you may make. With none, it is
 * a plain state chip.
 */
export function TaskStateMenu({ actions, state }: { actions: TaskActions; state: TaskState }) {
  const { icon: Icon, label, tone } = TASK_STATE_STYLES[state];
  const { primary, secondary } = actions;
  const main = [primary, secondary].filter((action): action is TaskAction => action !== null);
  if (main.length === 0 && actions.more.length === 0 && actions.destructive.length === 0) {
    return <TaskStateChip state={state} />;
  }
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={`State: ${label}. Change it`}
            size="xs"
            type="button"
            variant="outline"
          />
        }
      >
        <Icon aria-hidden="true" className={cn("size-3.5", tone)} />
        {label}
        <ChevronDownIcon aria-hidden="true" className="size-3 opacity-60" />
      </MenuTrigger>
      <MenuPopup align="end">
        {main.map((action) => (
          <MenuItem
            disabled={actions.pending}
            key={action.id}
            onClick={action.run}
            {...(action.destructive ? { variant: "destructive" as const } : {})}
          >
            <action.icon aria-hidden="true" />
            {action.label}
          </MenuItem>
        ))}
        {main.length > 0 && (actions.more.length > 0 || actions.destructive.length > 0) ? (
          <MenuSeparator />
        ) : null}
        <MenuItems actions={actions} />
      </MenuPopup>
    </Menu>
  );
}

/**
 * The one main change for a task card in the channel (Claim, Complete, Approve, Answer or
 * Reopen), with the dialog it may open. Renders nothing when there is none.
 */
export function TaskPrimaryAction({
  root,
  rights,
  size = "xs",
  className,
}: {
  /** The task's root message. */
  root: MessageView;
  /** Your rights on its channel. */
  rights: TaskRights;
  size?: ButtonSize;
  className?: string;
}) {
  const actions = useTaskActions(root, rights);
  if (!actions.primary) return actions.dialog;
  return (
    <span className={cn("inline-flex", className)}>
      <ActionButton
        action={actions.primary}
        pending={actions.pending}
        size={size}
        variant="outline"
      />
      {actions.dialog}
    </span>
  );
}
