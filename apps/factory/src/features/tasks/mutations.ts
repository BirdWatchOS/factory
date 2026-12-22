// Task writes. Every task change is an optimistic update (data/optimistic.ts), so the status,
// assignee, priority, the task's place in every list and every count move when you act, and roll
// back if the server refuses. A change made from a menu or a key shows a notice with Undo for 5
// seconds, as in Linear, and Mod+Z undoes it while the notice shows and for a while after
// (undo.ts startTaskChange); Undo shows the earlier values at once, waits for the change to be
// saved, then sends the earlier values of what the server saved, only if nobody changed them
// since (updateTask's expect fields, 409 task_changed), and its notice says what it did (undo.ts).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { useQueryClient } from "@tanstack/react-query";

import { NETWORK } from "~/data/call";
import { cacheStore } from "~/data/local-store";
import { sendMutation, useBoardMutation } from "~/data/mutations";
import { holdOptimistic } from "~/data/writes";
import {
  type Actor,
  addTaskEverywhere,
  applyTaskUpdate,
  labelledMessage,
  patchMessageEverywhere,
  patchTaskEverywhere,
  pendingMessage,
  type TaskChange,
} from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { localFileViews } from "~/features/files/local-previews";
import { api, type FunctionArgs, type FunctionReturnType } from "~/lib/api";
import {
  actorName,
  errorCode,
  errorText,
  type MessageView,
  type TaskPriority,
  type TaskStatus,
  type TaskView,
} from "~/lib/board";
import { taskPriorityLabel } from "~/components/task-priority";
import { taskStatusLabel } from "~/components/task-status";

import { restoreFocusAfterUndo, trackFocusOutsideToasts } from "./task-keys";
import { createUndo, endTaskChange, startTaskChange } from "./undo";

/** What a person changes on one task from a menu or a key. */
export interface TaskFields {
  status?: TaskStatus;
  assignee?: string | null;
  priority?: TaskPriority;
}

type UpdateArgs = FunctionArgs<typeof api.board.updateTask>;

/** The fields of `after` that differ from `before`, as updateTask takes them. */
export function changedFields(before: TaskView, after: TaskView): TaskFields {
  const fields: TaskFields = {};
  if (after.status !== before.status) fields.status = after.status;
  if (after.assignee !== before.assignee) fields.assignee = after.assignee;
  if (after.priority !== before.priority) fields.priority = after.priority;
  return fields;
}

/**
 * The Undo of a change: the earlier values of every field the change moved, each expected to
 * still hold what the change set (so a task someone changed since is left alone).
 */
export function undoArgs(
  board: string,
  id: string,
  before: TaskView,
  after: TaskView,
): UpdateArgs | null {
  const moved = changedFields(before, after);
  if (Object.keys(moved).length === 0) return null;
  const args: UpdateArgs = { board, id };
  if (moved.status !== undefined) {
    args.status = before.status;
    args.expectStatus = after.status;
  }
  if (moved.assignee !== undefined) {
    args.assignee = before.assignee;
    args.expectAssignee = after.assignee;
  }
  if (moved.priority !== undefined) {
    args.priority = before.priority;
    args.expectPriority = after.priority;
  }
  return args;
}

/**
 * The Undo of a change from what the server saved (`saved`): each field the change was to move
 * (from `was` to `expected`) and the server did move goes back to its earlier value, expecting
 * what the server set. A field the server left alone (it assigns the mover only when nobody was
 * assigned) is not undone. null: the server moved nothing, so there is nothing to undo.
 */
export function undoFromSaved(
  board: string,
  id: string,
  was: TaskView,
  expected: TaskView,
  saved: TaskView | undefined,
): UpdateArgs | null {
  if (!saved) return null;
  const moved: TaskView = { ...was };
  if (expected.status !== was.status && saved.status === expected.status) {
    moved.status = saved.status;
  }
  if (expected.assignee !== was.assignee && saved.assignee === expected.assignee) {
    moved.assignee = saved.assignee;
  }
  if (expected.priority !== was.priority && saved.priority === expected.priority) {
    moved.priority = saved.priority;
  }
  return undoArgs(board, id, was, moved);
}

/** "#9 and #11": the open blockers of a task, for the Done toast. */
function openBlockers(task: TaskView): string[] {
  return task.blockedBy
    .filter((b) => b.status !== "done" && b.status !== "canceled")
    .map((b) => `#${b.id}`);
}

/**
 * What the toast says about a change: "Moved #12 to Done", "Assigned #12 to Maya", "Set the
 * priority of #12 to High". Moving a blocked task to Done adds "#12 is still blocked by #9."
 */
export function changeToastTitle(
  id: string,
  before: TaskView,
  after: TaskView,
  nameOf: (actor: string) => string,
  me: Actor,
): string {
  const parts: string[] = [];
  const moved = changedFields(before, after);
  if (moved.status !== undefined) parts.push(`Moved #${id} to ${taskStatusLabel(after.status)}`);
  if (moved.assignee !== undefined) {
    const who =
      after.assignee === null
        ? null
        : after.assignee === me.principal
          ? "you"
          : nameOf(after.assignee);
    parts.push(
      who === null
        ? `removed the assignee of #${id}`
        : moved.status !== undefined
          ? `assigned it to ${who}`
          : `Assigned #${id} to ${who}`,
    );
  }
  if (moved.priority !== undefined) {
    const label = taskPriorityLabel(after.priority);
    const first = parts.length === 0;
    parts.push(
      after.priority === "none"
        ? `${first ? "Removed" : "removed"} the priority of #${id}`
        : `${first ? "Set" : "set"} the priority of #${id} to ${label}`,
    );
  }
  let title = parts.join(", ");
  title = title.charAt(0).toUpperCase() + title.slice(1);
  const blockers = openBlockers(after);
  if (moved.status === "done" && blockers.length > 0) {
    title = `${title}. #${id} is still blocked by ${blockers.join(", ")}.`;
  }
  return title;
}

/** One task event, as a task's history lists it (getThread's taskEvents). */
type TaskEvent = NonNullable<FunctionReturnType<typeof api.board.thread>>["taskEvents"] extends
  | (infer E)[]
  | undefined
  ? E
  : never;

/**
 * Who changed a task after `since`, from its history: the newest task event someone else wrote
 * at or after that time (label changes left out: they never stop an Undo), or null when the
 * history does not say.
 */
export function changedSinceBy(
  events: readonly TaskEvent[],
  since: number,
  me: Actor,
): string | null {
  const event = events.find(
    (each) =>
      each.type.startsWith("task.") &&
      each.at >= since &&
      each.by !== null &&
      each.by.principal !== me.principal,
  );
  return event?.by?.actor ?? null;
}

/**
 * What the toast says when a change of #id was refused: "You're offline. #12 was not changed."
 * when the browser is offline, "Couldn't reach the server…" when the request never reached it
 * (data/call.ts throws those with the code network), else the server's reason.
 */
export function changeErrorTitle(
  id: string,
  error: unknown,
  online: boolean = typeof navigator === "undefined" || navigator.onLine,
): string {
  if (!online) return `You're offline. #${id} was not changed.`;
  if (errorCode(error) === NETWORK) return `Couldn't reach the server. #${id} was not changed.`;
  return errorText(error);
}

/** The toast when Undo is refused because the task changed since: "Maya changed #12 since". */
export function undoRefusedTitle(id: string, who: string | null): string {
  return `${who ?? "Someone"} changed #${id} since; not undone.`;
}

/** The notice when an Undo of one task's change worked: "Undid the change to #12." */
export function undoneTitle(id: string): string {
  return `Undid the change to #${id}.`;
}

/** The notice while an Undo of one task's change is on its way: "Undoing the change to #12…" */
export function undoingTitle(id: string): string {
  return `Undoing the change to #${id}…`;
}

/** The notice when the server moved nothing, so an Undo has nothing to put back. */
export function nothingToUndoTitle(id: string): string {
  return `Nothing to undo: #${id} was not changed.`;
}

/**
 * Changes one task's status, assignee or priority at once, everywhere, with a 5 second Undo
 * toast. `change(root, fields)` does nothing when the fields already hold. Undo shows the
 * earlier values at once, waits for the change to be saved, runs once however often it is
 * pressed (undo.ts), and puts back what the server saved.
 */
export function useUpdateTask(): (
  root: MessageView,
  fields: TaskFields,
  options?: { undo?: boolean },
) => void {
  const queryClient = useQueryClient();
  const me = useMe();
  const names = useActorNames();
  const nameOf = (actor: string) => names.get(actor) ?? actorName(actor);
  const optimistic = (store: Parameters<typeof patchTaskEverywhere>[0], args: UpdateArgs) => {
    const change: TaskChange = {};
    if (args.status !== undefined) change.status = args.status as TaskStatus;
    if (args.assignee !== undefined) change.assignee = args.assignee;
    if (args.priority !== undefined) change.priority = args.priority as TaskPriority;
    patchTaskEverywhere(store, args.board, args.id, change, me, Date.now());
  };
  const send = (args: UpdateArgs) =>
    sendMutation(queryClient, api.board.updateTask, args, optimistic);

  return (root, fields, options = {}) => {
    const before = root.task;
    if (!before || root.deleted) return;
    const after = applyTaskUpdate(before, fields, me, Date.now());
    if (after === before) return;
    const args: UpdateArgs = { board: root.board, id: root.id, ...changedFields(before, after) };
    // The server assigns the mover on its own; sending it would also be right, but only the
    // fields the person picked go, as they picked them.
    if (fields.assignee === undefined) delete args.assignee;
    const undoable = options.undo !== false && undoArgs(root.board, root.id, before, after);
    const changedAt = Date.now();
    // Who changed the task since, from its history in any loaded copy of its thread.
    const whoChanged = () => {
      for (const { args, value } of cacheStore(queryClient).getAllQueries(api.board.thread)) {
        if (args.board !== root.board || String(args.id) !== root.id || !value?.taskEvents)
          continue;
        const who = changedSinceBy(value.taskEvents, changedAt, me);
        if (who) return nameOf(who);
      }
      return null;
    };
    const saved = send(args);
    if (!undoable) {
      saved.catch((error: unknown) => {
        toastManager.add({ type: "error", title: changeErrorTitle(root.id, error) });
      });
      // The latest task change has no Undo: Mod+Z no longer undoes the change before it.
      endTaskChange();
      return;
    }
    // Mod+Z and the notice's Undo put focus back where it was, and keep it with the task's row
    // as Undo moves it. F6 into the toasts gives Undo focus from the toast itself: then the
    // last control outside the toasts.
    trackFocusOutsideToasts();
    const notice = startTaskChange((_by, before) => {
      if (undo.started()) return;
      restoreFocusAfterUndo(before, root.board, root.id);
      void undo.run();
    });
    // A change that was not saved says why in its notice's place.
    saved.catch((error: unknown) => {
      notice.fail({ type: "error", title: changeErrorTitle(root.id, error) });
    });
    const undo = createUndo(
      saved,
      async (server) => {
        const back = undoFromSaved(root.board, root.id, before, after, server.task);
        if (!back) {
          return { notice: { type: "info", title: nothingToUndoTitle(root.id) }, keep: true };
        }
        try {
          await send(back);
          return { notice: { type: "success", title: undoneTitle(root.id) }, keep: true };
        } catch (error) {
          return {
            notice:
              errorCode(error) === "task_changed"
                ? { type: "info", title: undoRefusedTitle(root.id, whoChanged()) }
                : { type: "error", title: changeErrorTitle(root.id, error) },
            keep: false,
          };
        }
      },
      // The earlier values show when Undo is pressed, also while the change is being saved;
      // "Undoing…" and what the Undo did show in the change's notice, in place.
      {
        show: () => holdOptimistic(queryClient, (store) => optimistic(store, undoable)),
        pending: undoingTitle(root.id),
        notices: notice,
      },
    );
    notice.show({ type: "success", title: changeToastTitle(root.id, before, after, nameOf, me) });
  };
}

/**
 * Renames a task: anyone who may post in it may, as in Linear. Shown at once. A rename has no
 * Undo notice; it ends the earlier change's (undo.ts endTaskChange).
 */
export function useRenameTask(): (root: MessageView, title: string) => void {
  const queryClient = useQueryClient();
  return (root, title) => {
    endTaskChange();
    sendMutation(
      queryClient,
      api.board.updateTask,
      { board: root.board, id: root.id, title },
      (store) => patchMessageEverywhere(store, root.board, root.id, (m) => ({ ...m, title })),
    ).catch((error: unknown) => toastManager.add({ type: "error", title: errorText(error) }));
  };
}

/** Creates a task and shows its row, links and counts at once. */
export function useCreateTask() {
  const me = useMe();
  return useBoardMutation(api.board.createTask, (store, args) => {
    if (!args.title || !args.idempotencyKey) return;
    const now = Date.now(),
      title = args.title.trim();
    const root = {
      ...pendingMessage(
        {
          board: args.board,
          channel: null,
          text: args.description ?? args.text ?? "",
          idempotencyKey: args.idempotencyKey,
          ...(args.labels ? { labels: args.labels } : {}),
          attachments: localFileViews(args.attachments),
          task: {
            ...(args.blockedBy ? { blockedBy: args.blockedBy } : {}),
            ...(args.assignee !== undefined ? { assignee: args.assignee } : {}),
            ...(args.status ? { status: args.status as TaskStatus } : {}),
            ...(args.priority ? { priority: args.priority as TaskPriority } : {}),
          },
        },
        me,
        now,
      ),
      channel: null,
      title,
    };
    addTaskEverywhere(store, args.board, root, me);
    const ids = new Set((args.links ?? []).map((id) => id.replace(/^#/, "")));
    const status = root.task!.status;
    for (const { args: queryArgs, value } of store.getAllQueries(api.board.thread)) {
      if (!value || queryArgs.board !== args.board || !ids.has(queryArgs.id.replace(/^#/, "")))
        continue;
      const link = {
        id: root.id,
        kind: "task" as const,
        title,
        channel: null,
        status,
        replyCount: 0,
        lastActivityAt: now,
        by: me.actor,
        at: now,
      };
      store.setQuery(api.board.thread, queryArgs, { ...value, links: [...value.links, link] });
    }
    for (const { args: queryArgs, value } of store.getAllQueries(api.board.threads)) {
      if (!value || queryArgs.board !== args.board) continue;
      store.setQuery(api.board.threads, queryArgs, {
        ...value,
        threads: value.threads.map((item) => {
          if (!ids.has(item.root.id)) return item;
          const linked = item.linked ?? {
            tasks: [],
            threads: [],
            taskCount: 0,
            threadCount: 0,
            privateCount: 0,
          };
          return {
            ...item,
            linked: {
              ...linked,
              taskCount: linked.taskCount + 1,
              tasks: [{ id: root.id, title, status }, ...linked.tasks].slice(0, 3),
            },
          };
        }),
      });
    }
  });
}

/**
 * Sets and removes a message's labels, shown at once. A label change has no Undo notice; it ends
 * the earlier change's, so Mod+Z never undoes a change older than it (undo.ts endTaskChange).
 */
export function useSetLabels(): (args: FunctionArgs<typeof api.board.labels>) => void {
  const labels = useBoardMutation(
    api.board.labels,
    (store, args) =>
      patchMessageEverywhere(store, args.board, args.id, (m) =>
        labelledMessage(m, {
          ...(args.set ? { set: args.set } : {}),
          ...(args.unset ? { unset: args.unset } : {}),
        }),
      ),
    { errorToast: (error, args) => changeErrorTitle(args.id, error) },
  );
  return (args) => {
    // At once, not when the mutation starts (data/board-change.ts): a task change made right
    // after it keeps its Undo.
    endTaskChange();
    labels.mutate(args);
  };
}
