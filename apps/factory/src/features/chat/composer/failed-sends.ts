// Sends the server refused, for the "Not sent · Retry · Edit · Discard" rows after the timeline.
// They live in TanStack's mutation cache (gcTime: Infinity), so they survive switching channels.
import { type Mutation, useMutationState, useQueryClient } from "@tanstack/react-query";

import { errorCode, errorText } from "~/lib/board";

import { type ComposerMode, type ComposerTarget, draftKeyFor, drafts } from "./drafts-store";
import { flushComposerDraft, focusComposer } from "./focus-registry";
import { type PostArgs, sendMutationKey, type TaskArgs, useSendMutations } from "./send";

export interface FailedSend {
  /** The send's idempotency key: a stable React key, and the key Retry sends again with. */
  key: string;
  mode: ComposerMode;
  text: string;
  /** Why the server refused it, in words. */
  error: string;
  /** The board error code ("forbidden", "too_large", …), when there is one. */
  code: string | null;
  /** When it was sent. */
  at: number;
  /** Sends it again with the same key, so it can never post twice. */
  retry: () => void;
  /** Moves the text back into the composer to change it. */
  edit: () => void;
  /** Forgets it. */
  discard: () => void;
}

interface FailedEntry {
  id: number;
  mode: ComposerMode;
  args: PostArgs | TaskArgs;
  error: unknown;
  at: number;
}

function selectFailed(mutation: Mutation<unknown, Error, unknown>): FailedEntry {
  return {
    id: mutation.mutationId,
    mode: mutation.options.mutationKey?.[3] === "task" ? "task" : "message",
    args: mutation.state.variables as PostArgs | TaskArgs,
    error: mutation.state.error,
    at: mutation.state.submittedAt,
  };
}

/** The target's failed sends, oldest first. */
export function useFailedSends(target: ComposerTarget): FailedSend[] {
  const queryClient = useQueryClient();
  const { post, task } = useSendMutations(target);
  const draftKey = draftKeyFor(target);
  const failed = useMutationState({
    filters: { mutationKey: sendMutationKey(target), status: "error" },
    select: selectFailed,
  });

  const forget = (id: number) => {
    const cache = queryClient.getMutationCache();
    const mutation = cache.find({ predicate: (m) => m.mutationId === id });
    if (mutation) cache.remove(mutation);
  };
  /** The draft holds this send's text (put back when it failed): clear it, it is handled. */
  const releaseDraft = (key: string) => {
    if (drafts.get(draftKey).idempotencyKey === key)
      drafts.restore(draftKey, { markdown: "", idempotencyKey: null }, true);
  };

  return failed.map((entry) => {
    const key = entry.args.idempotencyKey ?? String(entry.id);
    const text = entry.args.text ?? "";
    return {
      key,
      mode: entry.mode,
      text,
      error: errorText(entry.error),
      code: errorCode(entry.error),
      at: entry.at,
      retry: () => {
        forget(entry.id);
        releaseDraft(key);
        if (entry.mode === "task") task.mutate(entry.args as TaskArgs);
        else post.mutate(entry.args as PostArgs);
      },
      edit: () => {
        forget(entry.id);
        // The box may hold text typed in the last 300ms that is not saved yet: add after it.
        flushComposerDraft(draftKey);
        if (drafts.get(draftKey).idempotencyKey !== key) {
          drafts.restore(
            draftKey,
            { markdown: text, mode: entry.mode, idempotencyKey: null },
            false,
          );
        }
        focusComposer(draftKey);
      },
      discard: () => {
        forget(entry.id);
        releaseDraft(key);
      },
    };
  });
}
