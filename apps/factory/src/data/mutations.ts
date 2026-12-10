// Writes go through TanStack Query's useMutation (isPending, useMutationState, retries by hand)
// and Convex's own mutation queue. Optimistic changes are Convex optimistic updates, not
// TanStack onMutate: the Convex bridge writes Convex's local result into the TanStack cache on
// every push, so it would overwrite onMutate data, while Convex keeps its own optimistic layer
// across pushes and drops it when the server answers or refuses.
//
// No TanStack `scope`: a scoped mutation waits for the one before it, so its optimistic row
// would not show until then. Convex already sends one client's mutations in order.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { useConvexAction, useConvexMutation } from "@convex-dev/react-query";
import { type MutationKey, useMutation, type UseMutationResult } from "@tanstack/react-query";
import type { OptimisticUpdate } from "convex/browser";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
} from "convex/server";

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
  const send = useConvexMutation(mutation);
  const run = optimistic ? send.withOptimisticUpdate(optimistic) : send;
  const { mutationKey, gcTime, errorToast, onSuccess, onError, onSettled } = options;
  return useMutation<FunctionReturnType<Mutation>, Error, FunctionArgs<Mutation>>({
    mutationKey: mutationKey ?? [getFunctionName(mutation)],
    mutationFn: (args) => run(args),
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
 * A Convex action (people.invite, people.createToken and the like) as a TanStack mutation.
 * Convex has no optimistic updates for actions; show `isPending` instead. Only cached data that
 * is not live (a convexAction read) can change at once, in `onMutate`: the Convex bridge never
 * writes over it.
 */
export function useBoardAction<Action extends FunctionReference<"action">>(
  action: Action,
  options: BoardMutationOptions<FunctionArgs<Action>, FunctionReturnType<Action>> & {
    /** Runs when the call is sent, before its answer. */
    onMutate?: (args: FunctionArgs<Action>) => void;
  } = {},
): UseMutationResult<FunctionReturnType<Action>, Error, FunctionArgs<Action>> {
  const run = useConvexAction(action);
  const { mutationKey, gcTime, errorToast, onMutate, onSuccess, onError, onSettled } = options;
  return useMutation<FunctionReturnType<Action>, Error, FunctionArgs<Action>>({
    mutationKey: mutationKey ?? [getFunctionName(action)],
    mutationFn: (args) => run(args),
    ...(gcTime !== undefined ? { gcTime } : {}),
    onMutate: (args) => onMutate?.(args),
    onSuccess: (result, args) => onSuccess?.(result, args),
    onError: (error, args) => {
      reportError(error, args, errorToast);
      onError?.(error, args);
    },
    onSettled: (result, error, args) => onSettled?.(result, error, args),
  });
}
