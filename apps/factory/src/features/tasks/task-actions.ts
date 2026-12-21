// Actions shared by the existing task rows and task panel.
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx.
import {
  CircleCheckIcon,
  CirclePlayIcon,
  CircleSlashIcon,
  RotateCcwIcon,
  type LucideIcon,
} from "lucide-react";
import { createElement, type ReactNode, useState } from "react";
import { type Me } from "~/data/queries";
import { type MessageView, type TaskView, type TaskState } from "~/lib/board";
import { type TaskCommand, useTaskCommand } from "./mutations";
import { TaskActionDialog } from "./task-action-dialog";

export interface TaskRights {
  post: boolean;
  label: boolean;
  manage: boolean;
  react?: boolean;
}

export function taskScopeRights(me: Pick<Me, "role">): TaskRights {
  return { post: true, react: true, label: true, manage: me.role === "owner" };
}

export type TaskActionId = "start" | "complete" | "reopen" | "cancel";
export interface TaskAction {
  id: TaskActionId;
  label: string;
  hint: string;
  icon: LucideIcon;
  destructive: boolean;
  asks: boolean;
  run: () => void;
}
export interface TaskActions {
  board: string;
  id: string;
  task: TaskView | null;
  canAssign: boolean;
  canChangeNeeds: boolean;
  primary: TaskAction | null;
  secondary: TaskAction | null;
  more: TaskAction[];
  destructive: TaskAction[];
  all: TaskAction[];
  pending: boolean;
  assign: (assignee: string | null) => void;
  setNeeds: (ids: string[]) => void;
  dialog: ReactNode;
}
const ACTIONS = {
  start: {
    label: "Start",
    hint: "Start work on this task.",
    icon: CirclePlayIcon,
    status: "in_progress",
  },
  complete: {
    label: "Mark done",
    hint: "Mark this task done.",
    icon: CircleCheckIcon,
    status: "done",
  },
  reopen: { label: "Reopen", hint: "Move this task to Todo.", icon: RotateCcwIcon, status: "todo" },
  cancel: {
    label: "Cancel task",
    hint: "Cancel this task.",
    icon: CircleSlashIcon,
    status: "canceled",
  },
} satisfies Record<
  TaskActionId,
  { label: string; hint: string; icon: LucideIcon; status: TaskState }
>;

// Avoid duplicate writes from a row and the panel in the same tab.
const inFlight = new Set<string>();
export function useTaskActions(root: MessageView, rights: TaskRights): TaskActions {
  const { board, id } = root;
  const task = root.task ?? null;
  const command = useTaskCommand();
  const [asking, setAsking] = useState<TaskActionId | null>(null);
  const send = (cmd: TaskCommand) => {
    const key = `${board}/${id}/${cmd.kind}`;
    if (inFlight.has(key)) return;
    inFlight.add(key);
    command
      .mutateAsync(cmd)
      .catch(() => {
        // The mutation shows errors as a toast.
      })
      .finally(() => inFlight.delete(key));
  };
  const editable = Boolean(task && !root.deleted && rights.post);
  const move = (actionId: TaskActionId) =>
    send({ board, id, kind: "status", status: ACTIONS[actionId].status });
  const action = (actionId: TaskActionId): TaskAction => ({
    ...ACTIONS[actionId],
    id: actionId,
    destructive: actionId === "cancel",
    asks: actionId === "cancel",
    run: () => (actionId === "cancel" ? setAsking(actionId) : move(actionId)),
  });
  const finished = task?.status === "done" || task?.status === "canceled";
  const primary = !editable
    ? null
    : action(
        finished
          ? "reopen"
          : task?.status === "backlog" || task?.status === "todo"
            ? "start"
            : "complete",
      );
  const more = editable && !finished && primary?.id !== "complete" ? [action("complete")] : [];
  const destructive = editable && !finished ? [action("cancel")] : [];
  return {
    board,
    id,
    task,
    canAssign: editable,
    canChangeNeeds: editable,
    primary,
    secondary: null,
    more,
    destructive,
    all: [...(primary ? [primary] : []), ...more, ...destructive],
    pending: command.isPending,
    assign: (assignee) => {
      if (editable && assignee !== task?.assignee) send({ board, id, kind: "assign", assignee });
    },
    setNeeds: (ids) => {
      if (!editable || !task) return;
      const current = task.blockedBy.map((b) => b.id);
      if (ids.length === current.length && ids.every((id) => current.includes(id))) return;
      send({ board, id, kind: "needs", needs: ids, blockedBy: task.blockedBy });
    },
    dialog: createElement(TaskActionDialog, {
      action: asking,
      id,
      onClose: () => setAsking(null),
      onSubmit: () => {
        if (asking) move(asking);
        setAsking(null);
      },
    }),
  };
}
