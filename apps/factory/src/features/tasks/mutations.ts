// Task writes. Every task change is an optimistic update (data/optimistic.ts), so the
// status, lists and counts move when you act and roll back if the server refuses.
// One TanStack mutation carries every change of one task.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import {
  type QueryClient,
  useMutation,
  type UseMutationResult,
  useQueryClient,
} from "@tanstack/react-query";

import type { OptimisticLocalStore, OptimisticUpdate } from "~/data/local-store";
import { sendMutation, useBoardMutation } from "~/data/mutations";
import {
  type Actor,
  pendingMessage,
  addTaskEverywhere,
  addPendingPost,
  patchMessageEverywhere,
  labelledMessage,
  patchTaskEverywhere,
  type TaskTransition,
} from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { localFileViews } from "~/features/files/local-previews";
import { api, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "~/lib/api";
import { errorText, newKey, type TaskState, type TaskView } from "~/lib/board";

interface TaskRef {
  board: string;
  /** The task's message number, as a string. */
  id: string;
}

/** One change to one task, as the existing task controls ask for it. */
export type TaskCommand = TaskRef &
  (
    | { kind: "status"; status: TaskState }
    | { kind: "assign"; assignee: string | null }
    | { kind: "needs"; needs: string[]; blockedBy: TaskView["blockedBy"] }
    | { kind: "answer"; channel: string | null; text: string }
  );

/** Sends the writes of one task command, each with its optimistic update. */
interface TaskWriter {
  mutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
    options?: { optimisticUpdate?: OptimisticUpdate<FunctionArgs<Mutation>> },
  ): Promise<FunctionReturnType<Mutation>>;
}

function taskWriter(queryClient: QueryClient): TaskWriter {
  return {
    mutation: (mutation, args, options) =>
      sendMutation(queryClient, mutation, args, options?.optimisticUpdate),
  };
}

function patchTask(board: string, id: string, change: TaskTransition, me: Actor) {
  return (store: OptimisticLocalStore) =>
    patchTaskEverywhere(store, board, id, change, me, Date.now());
}

/** Sends a task change with the matching optimistic update. */
export async function runTaskCommand(
  client: TaskWriter,
  me: Actor,
  command: TaskCommand,
): Promise<unknown> {
  const { board, id } = command;
  const base = { board, id };
  switch (command.kind) {
    case "status":
      return await client.mutation(
        api.board.updateTask,
        { ...base, status: command.status },
        {
          optimisticUpdate: patchTask(board, id, { kind: "status", status: command.status }, me),
        },
      );
    case "assign":
      return await client.mutation(
        api.board.updateTask,
        { ...base, assignee: command.assignee },
        {
          optimisticUpdate: patchTask(
            board,
            id,
            { kind: "assign", assignee: command.assignee },
            me,
          ),
        },
      );
    case "needs": {
      const current = command.blockedBy.map((b) => b.id);
      return await client.mutation(
        api.board.setBlockers,
        {
          ...base,
          add: command.needs.filter((id) => !current.includes(id)),
          remove: current.filter((id) => !command.needs.includes(id)),
        },
        {
          optimisticUpdate: patchTask(board, id, { kind: "needs", needs: command.needs }, me),
        },
      );
    }
    case "answer": {
      const idempotencyKey = newKey();
      return await client.mutation(
        api.board.post,
        { board, re: id, text: command.text, idempotencyKey },
        {
          optimisticUpdate: (store) =>
            addPendingPost(
              store,
              {
                board,
                channel: command.channel,
                re: id,
                text: command.text,
                idempotencyKey,
              },
              me,
              Date.now(),
            ),
        },
      );
    }
  }
}

/**
 * Changes one task at a time: `mutate(command)`. `isPending` is true while a change is on its
 * way; errors show as a toast.
 */
export function useTaskCommand(): UseMutationResult<unknown, Error, TaskCommand> {
  const queryClient = useQueryClient();
  const me = useMe();
  return useMutation<unknown, Error, TaskCommand>({
    mutationKey: ["task"],
    mutationFn: (command) => runTaskCommand(taskWriter(queryClient), me, command),
    onError: (error) => toastManager.add({ type: "error", title: errorText(error) }),
  });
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
          text: args.text ?? "",
          idempotencyKey: args.idempotencyKey,
          ...(args.labels ? { labels: args.labels } : {}),
          attachments: localFileViews(args.attachments),
          task: {
            ...(args.blockedBy ? { blockedBy: args.blockedBy } : {}),
            ...(args.assignee !== undefined ? { assignee: args.assignee } : {}),
          },
        },
        me,
        now,
      ),
      channel: null,
      title,
    };
    addTaskEverywhere(store, args.board, root);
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

/** Sets and removes a message's labels, shown at once. */
export function useSetLabels() {
  return useBoardMutation(api.board.labels, (store, args) =>
    patchMessageEverywhere(store, args.board, args.id, (m) =>
      labelledMessage(m, {
        ...(args.set ? { set: args.set } : {}),
        ...(args.unset ? { unset: args.unset } : {}),
      }),
    ),
  );
}
