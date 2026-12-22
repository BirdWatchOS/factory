// Sends the server refused, for the "Not sent · Retry · Edit · Discard" rows after the timeline.
// They live in TanStack's mutation cache (gcTime: Infinity), so they survive switching channels.
// Their files are finished uploads no message carries: Edit puts them back in the message box's
// tray with the text, and Discard discards them.
import { type Mutation, useMutationState, useQueryClient } from "@tanstack/react-query";

import { localFile } from "~/features/files/local-previews";
import { type ReadyFile, uploads } from "~/features/files/upload-store";
import { errorCode, errorText } from "~/lib/board";

import { type ComposerTarget, draftKeyFor, drafts } from "./drafts-store";
import { flushComposerDraft, focusComposer } from "./focus-registry";
import { type PostArgs, sendMutationKey, useSendMutations } from "./send";

export interface FailedSend {
  /** The send's idempotency key: a stable React key, and the key Retry sends again with. */
  key: string;
  text: string;
  /** The files it carried, in order, with the names this tab knows them by. */
  files: { id: string; name: string }[];
  /** Why the server refused it, in words. */
  error: string;
  /** The board error code ("forbidden", "too_large", …), when there is one. */
  code: string | null;
  /** When it was sent. */
  at: number;
  /** Sends it again with the same key, so it can never post twice. */
  retry: () => void;
  /** Moves the text and files back into the composer to change them. */
  edit: () => void;
  /** Forgets it and discards its files. */
  discard: () => void;
}

/** A failed send's file as a ready chip, from what this tab knows of it. */
export function readyFile(id: string): ReadyFile {
  const known = localFile(id);
  const view = known?.view;
  return {
    id,
    name: view?.name ?? known?.name ?? "File",
    type: view?.type ?? "application/octet-stream",
    size: view?.size ?? 0,
    width: view?.width ?? known?.width ?? null,
    height: view?.height ?? known?.height ?? null,
    ...(view ? { view } : {}),
  };
}

interface FailedEntry {
  id: number;
  args: PostArgs;
  error: unknown;
  at: number;
}

function selectFailed(mutation: Mutation<unknown, Error, unknown>): FailedEntry {
  return {
    id: mutation.mutationId,
    args: mutation.state.variables as PostArgs,
    error: mutation.state.error,
    at: mutation.state.submittedAt,
  };
}

/** The target's failed sends, oldest first. */
export function useFailedSends(target: ComposerTarget): FailedSend[] {
  const queryClient = useQueryClient();
  // Its `mutate` stays the same across renders (TanStack's result object does not), so the list
  // below stays the same array, and a thread's rows do not render again on every scroll step.
  const post = useSendMutations(target).post.mutate;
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
    const ids = entry.args.attachments ?? [];
    const key = entry.args.idempotencyKey ?? String(entry.id);
    const text = entry.args.text ?? "";
    return {
      key,
      text,
      files: ids.map((id) => ({
        id,
        name: localFile(id)?.name ?? "a file",
      })),
      error: errorText(entry.error),
      code: errorCode(entry.error),
      at: entry.at,
      retry: () => {
        forget(entry.id);
        releaseDraft(key);
        post(entry.args);
      },
      edit: () => {
        forget(entry.id);
        // The box may hold text typed in the last 300ms that is not saved yet: add after it.
        flushComposerDraft(draftKey);
        if (drafts.get(draftKey).idempotencyKey !== key) {
          drafts.restore(draftKey, { markdown: text, idempotencyKey: null }, false);
        }
        if (ids.length > 0) uploads.restore(draftKey, entry.args.board, ids.map(readyFile));
        focusComposer(draftKey);
      },
      discard: () => {
        forget(entry.id);
        releaseDraft(key);
        if (ids.length > 0) uploads.discardFiles(ids);
      },
    };
  });
}
