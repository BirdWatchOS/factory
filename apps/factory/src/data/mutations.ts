// Writes go through TanStack Query's useMutation (isPending, useMutationState, retries by hand).
// When a mutation starts, its call joins the line of writes (data/call.ts), so writes reach the
// server in the order they were made, and its optimistic change shows at once (data/writes.ts).
// A refused write puts back what its change replaced. Every board mutation but a read mark is a
// person's change (data/board-change.ts): it ends the latest task change's Undo.
//
// No TanStack `scope`: a scoped mutation waits for the one before it, so its optimistic row
// would not show until then. data/call.ts already sends one tab's writes in order.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import {
  type MutationKey,
  type QueryClient,
  useMutation,
  type UseMutationResult,
  useQueryClient,
} from "@tanstack/react-query";

import { noteBoardChange } from "~/data/board-change";
import { call } from "~/data/call";
import type { OptimisticUpdate } from "~/data/local-store";
import { runWrite } from "~/data/writes";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
} from "~/lib/api";
import { errorText } from "~/lib/board";

export interface BoardMutationOptions<Args, Result> {
  /** Defaults to [function name]. Give a fuller key to find these calls with useMutationState. */
  mutationKey?: MutationKey;
  /**
   * How long a finished call stays in the mutation cache after its last observer unmounts.
   * Sends use Infinity, so a failed send's row survives navigation until it is retried or
   * discarded.
   */
  gcTime?: number;
  /** The error toast. false: none (the caller shows the error itself). Default: errorText. */
  errorToast?: false | ((error: Error, args: Args) => string);
  /**
   * false: the write is no change the person made (a read mark), so Mod+Z still undoes the
   * latest task change (data/board-change.ts). Default: true.
   */
  boardChange?: boolean;
  onSuccess?: (result: Result, args: Args) => void;
  onError?: (error: Error, args: Args) => void;
  onSettled?: (result: Result | undefined, error: Error | null, args: Args) => void;
}

function reportError<Args>(
  error: Error,
  args: Args,
  toast: BoardMutationOptions<Args, unknown>["errorToast"],
) {
  if (toast === false) return;
  toastManager.add({ type: "error", title: toast ? toast(error, args) : errorText(error) });
}

/**
 * Sends one mutation with an optional optimistic update, outside a hook: for a change made of
 * several writes in a row (features/tasks/mutations.ts). Errors are thrown, not shown.
 */
export function sendMutation<Mutation extends FunctionReference<"mutation">>(
  queryClient: QueryClient,
  mutation: Mutation,
  args: FunctionArgs<Mutation>,
  optimistic?: OptimisticUpdate<FunctionArgs<Mutation>>,
): Promise<FunctionReturnType<Mutation>> {
  return runWrite(queryClient, optimistic ? (store) => optimistic(store, args) : undefined, () =>
    call("mutation", mutation, args),
  );
}

/**
 * A board mutation with an optional optimistic update. Returns TanStack's mutation result:
 * `mutate` / `mutateAsync` send, `isPending` drives spinners and disabled states.
 * Errors show a toast unless `errorToast: false`.
 *
 *     const react = useBoardMutation(api.board.react, (store, a) =>
 *       patchMessageEverywhere(store, a.board, a.id, (m) => toggleReaction(m, a.emoji, me.actor, a.remove)));
 */
export function useBoardMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  optimistic?: OptimisticUpdate<FunctionArgs<Mutation>>,
  options: BoardMutationOptions<FunctionArgs<Mutation>, FunctionReturnType<Mutation>> = {},
): UseMutationResult<FunctionReturnType<Mutation>, Error, FunctionArgs<Mutation>> {
  const queryClient = useQueryClient();
  const { mutationKey, gcTime, errorToast, boardChange, onSuccess, onError, onSettled } = options;
  return useMutation<FunctionReturnType<Mutation>, Error, FunctionArgs<Mutation>>({
    mutationKey: mutationKey ?? [getFunctionName(mutation)],
    mutationFn: (args) => {
      if (boardChange !== false) noteBoardChange();
      return sendMutation(queryClient, mutation, args, optimistic);
    },
    ...(gcTime !== undefined ? { gcTime } : {}),
    onSuccess: (result, args) => onSuccess?.(result, args),
    onError: (error, args) => {
      reportError(error, args, errorToast);
      onError?.(error, args);
    },
    onSettled: (result, error, args) => onSettled?.(result, error, args),
  });
}

/**
 * A backend action (people.invite, people.createToken and the like) as a TanStack mutation.
 * Actions cannot be optimistic; show `isPending` instead.
 */
export function useBoardAction<Action extends FunctionReference<"action">>(
  action: Action,
  options: BoardMutationOptions<FunctionArgs<Action>, FunctionReturnType<Action>> = {},
): UseMutationResult<FunctionReturnType<Action>, Error, FunctionArgs<Action>> {
  const queryClient = useQueryClient();
  const { mutationKey, gcTime, errorToast, onSuccess, onError, onSettled } = options;
  return useMutation<FunctionReturnType<Action>, Error, FunctionArgs<Action>>({
    mutationKey: mutationKey ?? [getFunctionName(action)],
    mutationFn: (args) => runWrite(queryClient, undefined, () => call("action", action, args)),
    ...(gcTime !== undefined ? { gcTime } : {}),
    onSuccess: (result, args) => onSuccess?.(result, args),
    onError: (error, args) => {
      reportError(error, args, errorToast);
      onError?.(error, args);
    },
    onSettled: (result, error, args) => onSettled?.(result, error, args),
  });
}
