// Buttons for the changes useTaskActions allows: the panel's action bar, the state menu in the
// panel's title row, and the one main button on a task row.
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
import { ChevronDownIcon, EllipsisIcon, PencilIcon, ZapIcon } from "lucide-react";

import type { ComponentProps, ReactNode } from "react";

import { TASK_STATE_STYLES, TaskStateGlyph } from "~/components/task-state";
import type { MessageView, TaskState } from "~/lib/board";

import { taskActionBarVisible } from "./task-action-note";
import { type TaskAction, type TaskActions, type TaskRights, useTaskActions } from "./task-actions";

// After t3code@cba2f06 apps/web/src/components/ui/button.tsx (compact control spacing).
export function ClaimButton({
  action,
  pending,
  panel = false,
  compact = false,
  variant = "outline",
  className,
}: {
  action: Pick<TaskAction, "run"> & { hint: ReactNode; label: ReactNode };
  pending: boolean;
  panel?: boolean;
  compact?: boolean;
  variant?: "outline" | "primary";
  className?: string;
}) {
  return (
    <SharedTooltipTrigger
      label={action.hint}
      render={
        <Button
          className={cn(panel && "w-full", className)}
          disabled={pending}
          onClick={action.run}
          size={compact ? "xs" : "compact"}
          type="button"
          variant={variant === "primary" ? "default" : "outline"}
        />
      }
    >
      {pending ? <Spinner /> : <ZapIcon aria-hidden="true" />}
      {panel ? "Claim task" : action.label}
    </SharedTooltipTrigger>
  );
}

function ActionButton({
  action,
  variant,
  size,
  pending,
}: {
  action: TaskAction;
  variant: "default" | "outline" | "destructive-outline" | "secondary" | "ghost";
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
      {pending && variant === "default" ? <Spinner /> : <Icon aria-hidden="true" />}
      {action.label}
    </SharedTooltipTrigger>
  );
}

// Reject can be the secondary action; keep every destructive action reachable in overflow.
function destructiveActions(actions: TaskActions) {
  return [
    ...new Map(
      [...actions.all.filter((action) => action.destructive), ...actions.destructive].map(
        (action) => [action.id, action],
      ),
    ).values(),
  ];
}

function overflowActions(actions: TaskActions, visibleIds: readonly TaskAction["id"][]) {
  return actions.more.filter((action) => !visibleIds.includes(action.id));
}

function barActions(actions: TaskActions) {
  return actions.all.filter(
    (action) => !action.destructive && (action.id !== "answer" || !actions.canAnswer),
  );
}

function MenuItems({
  actions,
  visibleIds = [],
}: {
  actions: TaskActions;
  visibleIds?: readonly TaskAction["id"][];
}) {
  const destructive = destructiveActions(actions);
  const more = overflowActions(actions, visibleIds);
  return (
    <>
      {more.map((action) => (
        <MenuItem disabled={actions.pending} key={action.id} onClick={action.run}>
          <action.icon aria-hidden="true" />
          {action.label}
        </MenuItem>
      ))}
      {more.length > 0 && destructive.length > 0 ? <MenuSeparator /> : null}
      {destructive.map((action) => (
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

/** Non-destructive actions stay visible; destructive changes live in the overflow menu. */
export function TaskActionBar({
  actions,
  className,
  showOverflow = true,
}: {
  actions: TaskActions;
  className?: string;
  showOverflow?: boolean;
}) {
  const visible = barActions(actions);
  const visibleIds = visible.map((action) => action.id);
  const hasOverflow =
    showOverflow &&
    (overflowActions(actions, visibleIds).length > 0 || destructiveActions(actions).length > 0);
  if (!taskActionBarVisible(actions) && !hasOverflow) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} data-task-actions="">
      {visible.map((action) => (
        <ActionButton
          action={action.id === "claim" ? { ...action, label: "Claim task" } : action}
          key={action.id}
          pending={actions.pending}
          size="sm"
          variant={action === actions.primary ? "default" : "outline"}
        />
      ))}
      {hasOverflow ? <TaskMoreActions actions={actions} visibleIds={visibleIds} /> : null}
    </div>
  );
}

type TaskTitleActions = {
  onEditTitle?: () => void;
  finalFocus?: ComponentProps<typeof MenuPopup>["finalFocus"];
};

function TaskMoreActions({
  actions,
  onEditTitle,
  finalFocus,
  visibleIds = [],
}: { actions: TaskActions; visibleIds?: readonly TaskAction["id"][] } & TaskTitleActions) {
  const hasOtherActions =
    overflowActions(actions, visibleIds).length > 0 || destructiveActions(actions).length > 0;
  if (!onEditTitle && !hasOtherActions) return null;
  return (
    <Menu>
      <SharedTooltipTrigger
        label="More task actions"
        render={
          <MenuTrigger
            render={
              <Button
                aria-label="More task actions"
                size="icon-sm"
                type="button"
                variant="ghost-muted"
              />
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
        {onEditTitle && hasOtherActions ? <MenuSeparator /> : null}
        <MenuItems actions={actions} visibleIds={visibleIds} />
      </MenuPopup>
    </Menu>
  );
}

export function TaskOverflowMenu({
  root,
  rights,
  onEditTitle,
  finalFocus,
  withActionBar = false,
  actions: sharedActions,
}: {
  root: MessageView;
  rights: TaskRights;
  withActionBar?: boolean;
  actions?: TaskActions;
} & TaskTitleActions) {
  if (!sharedActions)
    return (
      <TaskOverflowOwner
        root={root}
        rights={rights}
        onEditTitle={onEditTitle}
        finalFocus={finalFocus}
        withActionBar={withActionBar}
      />
    );
  const actions = sharedActions;
  return (
    <>
      <TaskMoreActions
        actions={actions}
        onEditTitle={onEditTitle}
        finalFocus={finalFocus}
        visibleIds={withActionBar ? barActions(actions).map((action) => action.id) : []}
      />
    </>
  );
}

function TaskOverflowOwner(
  props: { root: MessageView; rights: TaskRights; withActionBar: boolean } & TaskTitleActions,
) {
  const actions = useTaskActions(props.root, props.rights);
  return (
    <>
      <TaskOverflowMenu {...props} actions={actions} />
      {actions.dialog}
    </>
  );
}

/** One dialog owner for the task header's state control and overflow. */
export function TaskHeaderActions({
  root,
  rights,
  children,
}: {
  root: MessageView;
  rights: TaskRights;
  children: (actions: TaskActions) => ReactNode;
}) {
  const actions = useTaskActions(root, rights);
  return (
    <>
      {children(actions)}
      {actions.dialog}
    </>
  );
}

/**
 * The task's state as a menu button: its items are the changes you may make. With none, it is
 * a plain state value.
 */
export function TaskStateMenu({ actions, state }: { actions: TaskActions; state: TaskState }) {
  const { label } = TASK_STATE_STYLES[state];
  const { primary, secondary } = actions;
  const main = [primary, secondary].filter(
    (action): action is TaskAction => action !== null && !action.destructive,
  );
  if (main.length === 0 && actions.more.length === 0 && destructiveActions(actions).length === 0) {
    return (
      <span className="flex shrink-0 items-center gap-1 font-medium text-foreground">
        <TaskStateGlyph state={state} tooltip={false} />
        {label}
      </span>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={`State: ${label}. Change it`}
            disabled={actions.pending}
            size="xs"
            type="button"
            variant="outline"
          />
        }
      >
        <TaskStateGlyph state={state} tooltip={false} />
        {label}
        <ChevronDownIcon aria-hidden="true" className="size-3" />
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
        {main.length > 0 && (actions.more.length > 0 || destructiveActions(actions).length > 0) ? (
          <MenuSeparator />
        ) : null}
        <MenuItems actions={actions} />
      </MenuPopup>
    </Menu>
  );
}

/**
 * The one main change for a task row (Claim, Complete, Approve, Answer or
 * Reopen), with the dialog it may open. Renders nothing when there is none.
 */
export function TaskPrimaryAction({
  root,
  rights,
  size = "xs",
  className,
  variant = "outline",
  compact = false,
  claimHint,
}: {
  /** The task's root message. */
  root: MessageView;
  /** Your rights on the task. */
  rights: TaskRights;
  size?: ButtonSize;
  className?: string;
  variant?: "outline" | "ghost";
  compact?: boolean;
  claimHint?: string;
}) {
  const actions = useTaskActions(root, rights);
  if (!actions.primary) return actions.dialog;
  return (
    <span
      className={cn("inline-flex", className)}
      data-claim-action={actions.primary.id === "claim" ? "" : undefined}
    >
      {actions.primary.id === "claim" ? (
        <ClaimButton
          action={claimHint ? { ...actions.primary, hint: claimHint } : actions.primary}
          compact={compact}
          pending={actions.pending}
        />
      ) : (
        <ActionButton
          action={actions.primary}
          pending={actions.pending}
          size={compact ? "xs" : size}
          variant={variant}
        />
      )}
      {actions.dialog}
    </span>
  );
}
