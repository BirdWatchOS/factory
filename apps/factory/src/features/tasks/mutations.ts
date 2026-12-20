// Task writes. Every task change is an optimistic update (data/optimistic.ts), so the
// state, lease, lists and counts move when you act and roll back if the server refuses.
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
  applyTaskTransition,
  withTask,
  addPendingPost,
  patchMessageEverywhere,
  labelledMessage,
  patchTaskEverywhere,
  type TaskTransition,
} from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { localFileViews } from "~/features/files/local-previews";
import { api, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "~/lib/api";
import { claims, errorCode, errorText, newKey } from "~/lib/board";

interface TaskRef {
  board: string;
  /** The task's message number, as a string. */
  id: string;
}

/** The claim this tab holds: the token it made and the epoch the server gave it. */
interface ClaimProof {
  epoch: number;
  token: string;
}

/** One change to one task, as the task card asks for it. */
export type TaskCommand = TaskRef &
  (
    | {
        kind: "claim";
        token: string;
        /** The epoch the claim will get (the task's epoch + 1), kept before sending. */
        expectEpoch: number;
        lease?: number;
      }
    | ({ kind: "renew"; lease?: number } & ClaimProof)
    | ({ kind: "release" } & ClaimProof)
    | ({ kind: "complete"; result?: string } & ClaimProof)
    | ({ kind: "fail"; reason: string } & ClaimProof)
    /** The claimant pauses its own claim and asks for something (needs_input). */
    | ({ kind: "pause"; reason: string; holdKind: string } & ClaimProof)
    /** The owner holds a task that nobody has claimed. */
    | { kind: "hold"; reason: string }
    | { kind: "unblock"; needsMet?: boolean }
    | { kind: "reopen"; needsMet?: boolean }
    | { kind: "assign"; for: string | null }
    | { kind: "needs"; needs: string[]; needsMet?: boolean }
    | { kind: "cancel"; reason: string }
    /** Answers a needs_input hold: posts the answer as a reply, then unblocks. */
    | { kind: "answer"; channel: string | null; text: string; needsMet?: boolean }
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

/** Sends one task change with its optimistic update, and keeps this tab's claim token in step. */
async function runTaskCommand(
  client: TaskWriter,
  me: Actor,
  command: TaskCommand,
): Promise<unknown> {
  const { board, id } = command;
  const base = { board, id };
  switch (command.kind) {
    case "claim": {
      // The token is kept before sending, so the card shows your actions with the optimistic
      // claim; the server's epoch replaces the guess when it answers.
      claims.set(board, id, { token: command.token, epoch: command.expectEpoch });
      const lease = command.lease === undefined ? {} : { lease: command.lease };
      try {
        const result = await client.mutation(
          api.board.claim,
          { ...base, token: command.token, ...lease },
          {
            optimisticUpdate: patchTask(board, id, { kind: "claim", ...lease }, me),
          },
        );
        claims.set(board, id, { token: command.token, epoch: result.claim.epoch });
        return result;
      } catch (error) {
        claims.clear(board, id);
        throw error;
      }
    }
    case "renew": {
      const lease = command.lease === undefined ? {} : { lease: command.lease };
      return await claimantChange(board, id, () =>
        client.mutation(
          api.board.renew,
          { ...base, epoch: command.epoch, token: command.token, ...lease },
          { optimisticUpdate: patchTask(board, id, { kind: "renew", ...lease }, me) },
        ),
      );
    }
    case "release":
      return await claimantChange(
        board,
        id,
        () =>
          client.mutation(
            api.board.release,
            { ...base, epoch: command.epoch, token: command.token },
            { optimisticUpdate: patchTask(board, id, { kind: "release" }, me) },
          ),
        true,
      );
    case "complete": {
      const result = command.result?.trim() ? { result: command.result.trim() } : {};
      return await claimantChange(
        board,
        id,
        () =>
          client.mutation(
            api.board.complete,
            { ...base, epoch: command.epoch, token: command.token, ...result },
            {
              optimisticUpdate: patchTask(
                board,
                id,
                { kind: "complete", result: result.result ?? null },
                me,
              ),
            },
          ),
        true,
      );
    }
    case "fail":
      return await claimantChange(
        board,
        id,
        () =>
          client.mutation(
            api.board.fail,
            { ...base, epoch: command.epoch, token: command.token, reason: command.reason },
            {
              optimisticUpdate: patchTask(board, id, { kind: "fail", reason: command.reason }, me),
            },
          ),
        true,
      );
    case "pause":
      return await claimantChange(
        board,
        id,
        () =>
          client.mutation(
            api.board.block,
            {
              ...base,
              epoch: command.epoch,
              token: command.token,
              reason: command.reason,
              kind: command.holdKind,
            },
            {
              optimisticUpdate: patchTask(
                board,
                id,
                { kind: "block", reason: command.reason, holdKind: command.holdKind },
                me,
              ),
            },
          ),
        true,
      );
    case "hold":
      return await client.mutation(
        api.board.block,
        { ...base, reason: command.reason },
        { optimisticUpdate: patchTask(board, id, { kind: "block", reason: command.reason }, me) },
      );
    case "unblock":
      return await client.mutation(api.board.unblock, base, {
        optimisticUpdate: patchTask(board, id, unblockChange(command.needsMet), me),
      });
    case "reopen": {
      const needsMet = command.needsMet === undefined ? {} : { needsMet: command.needsMet };
      return await client.mutation(api.board.reopen, base, {
        optimisticUpdate: patchTask(board, id, { kind: "reopen", ...needsMet }, me),
      });
    }
    case "assign":
      return await client.mutation(
        api.board.assign,
        { ...base, for: command.for },
        { optimisticUpdate: patchTask(board, id, { kind: "assign", for: command.for }, me) },
      );
    case "needs": {
      const needsMet = command.needsMet === undefined ? {} : { needsMet: command.needsMet };
      return await client.mutation(
        api.board.needs,
        { ...base, needs: command.needs },
        {
          optimisticUpdate: patchTask(
            board,
            id,
            { kind: "needs", needs: command.needs, ...needsMet },
            me,
          ),
        },
      );
    }
    case "cancel":
      return await client.mutation(
        api.board.cancel,
        { ...base, reason: command.reason },
        { optimisticUpdate: patchTask(board, id, { kind: "cancel", reason: command.reason }, me) },
      );
    case "answer": {
      // The answer must land before the task resumes, so unblock waits for the post. Both show
      // at once: the post's optimistic update also shows the task unblocked.
      const idempotencyKey = newKey();
      const unblock = unblockChange(command.needsMet);
      await client.mutation(
        api.board.post,
        { board, re: id, text: command.text, idempotencyKey },
        {
          optimisticUpdate: (store) => {
            const now = Date.now();
            addPendingPost(
              store,
              { board, channel: command.channel, re: id, text: command.text, idempotencyKey },
              me,
              now,
            );
            patchTaskEverywhere(store, board, id, unblock, me, now);
          },
        },
      );
      return await client.mutation(api.board.unblock, base, {
        optimisticUpdate: patchTask(board, id, unblock, me),
      });
    }
  }
}

function unblockChange(needsMet: boolean | undefined): TaskTransition {
  return needsMet === undefined ? { kind: "unblock" } : { kind: "unblock", needsMet };
}

/**
 * A change only the claimant may make. When it ends the claim (or the server says the claim
 * moved on), this tab forgets its token.
 */
async function claimantChange<T>(
  board: string,
  id: string,
  send: () => Promise<T>,
  endsClaim = false,
): Promise<T> {
  try {
    const result = await send();
    if (endsClaim) claims.clear(board, id);
    return result;
  } catch (error) {
    if (errorCode(error) === "claim_lost") claims.clear(board, id);
    throw error;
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

/**
 * Creates a task. The new row shows at once in every task list, already
 * claimed by you when the create claims it. A claiming create keeps its token here, so the claim
 * is this tab's even if the dialog has closed.
 */
export function useCreateTask() {
  const me = useMe();
  return useBoardMutation(
    api.board.createTask,
    (store, args) => {
      if (!args.title || !args.idempotencyKey) return;
      const now = Date.now(),
        title = args.title.trim();
      let root = {
        ...pendingMessage(
          {
            board: args.board,
            channel: null,
            text: args.text ?? "",
            idempotencyKey: args.idempotencyKey,
            ...(args.labels ? { labels: args.labels } : {}),
            attachments: localFileViews(args.attachments),
            task: {
              ...(args.needs ? { needs: args.needs } : {}),
              ...(args.for !== undefined ? { for: args.for } : {}),
            },
          },
          me,
          now,
        ),
        channel: null,
        title,
      };
      if (args.claim && root.task) {
        const claimed = withTask(
          root,
          applyTaskTransition(
            root.task,
            { kind: "claim", ...(args.lease !== undefined ? { lease: args.lease } : {}) },
            me,
            now,
          ),
        );
        root = { ...claimed, channel: null, title };
      }
      addTaskEverywhere(store, args.board, root);
      const ids = new Set((args.links ?? []).map((id) => id.replace(/^#/, "")));
      const state = root.task!.state;
      for (const { args: queryArgs, value } of store.getAllQueries(api.board.thread)) {
        if (!value || queryArgs.board !== args.board || !ids.has(queryArgs.id.replace(/^#/, "")))
          continue;
        const link = {
          id: root.id,
          kind: "task" as const,
          title,
          channel: null,
          state,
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
                tasks: [{ id: root.id, title, state }, ...linked.tasks].slice(0, 3),
              },
            };
          }),
        });
      }
    },
    {
      onSuccess: (result, args) => {
        if (args.claim && args.token && result.claim) {
          claims.set(args.board, result.task.id, { token: args.token, epoch: result.claim.epoch });
        }
      },
    },
  );
}

/** Claims the oldest ready task you may take (the server picks it, so nothing shows early). */
export function useClaimNext() {
  return useBoardMutation(api.board.claimNext);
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
