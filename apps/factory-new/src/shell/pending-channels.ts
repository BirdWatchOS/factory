// Channel creates still waiting for the server, so the sidebar can show their rows as pending.
// Kept apart from create-channel-dialog.tsx so the sidebar does not pull the dialog into the
// board layout's chunk (the dialog loads lazily, see lazy-dialogs.ts).
import { useMutationState } from "@tanstack/react-query";

/** The mutation key of channel creates on a board, so the sidebar can find the pending ones. */
export function createChannelKey(board: string) {
  return ["createChannel", board] as const;
}

/**
 * Paths of channels being created on this board that the server has not confirmed yet. The
 * sidebar shows their rows as pending, not as links, so nobody opens a channel that does not
 * exist yet.
 */
export function usePendingChannels(board: string): ReadonlySet<string> {
  const paths = useMutationState({
    filters: { mutationKey: createChannelKey(board), status: "pending" },
    select: (mutation) => (mutation.state.variables as { path?: unknown } | undefined)?.path,
  });
  return new Set(paths.filter((path): path is string => typeof path === "string"));
}
