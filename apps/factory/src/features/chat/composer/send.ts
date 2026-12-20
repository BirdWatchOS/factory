// Sending from the composer. The message shows at once (a pending row with the same React key
// as the stored one), then turns normal when the server answers. A refused send keeps its text:
// it goes back into the draft, and the failed call stays in TanStack's mutation cache
// (gcTime: Infinity) so the timeline can show "Not sent · Retry" (useFailedSends).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";

import type { OptimisticLocalStore } from "~/data/local-store";
import { useBoardMutation } from "~/data/mutations";
import { addPendingPost, findMessage } from "~/data/optimistic";
import { type ChannelInfo, type Mentionable, q, useMe } from "~/data/queries";
import { useAddChannelMembers } from "~/features/channels/mutations";
import { localFileViews } from "~/features/files/local-previews";
import type { SendResult } from "~/features/files/waiting-sends";
import { api, type FunctionArgs } from "~/lib/api";
import { actorParts } from "~/lib/board";

import { type ComposerTarget, draftKeyFor, drafts } from "./drafts-store";
import { composerHasText, flushComposerDraft } from "./focus-registry";

export type PostArgs = FunctionArgs<typeof api.board.post>;

/** A bare @handle the server could not turn into a mention. */
export interface MentionWarning {
  handle: string;
  /** Everyone with that handle: none, or more than one. */
  candidates: string[];
}

/** The mutation key of this target's message sends. */
export function sendMutationKey(target: ComposerTarget): readonly string[] {
  return ["post", target.board, draftKeyFor(target)];
}

// ---------- what the composer shows after a send ----------

interface SendNotices {
  /** draftKey -> warnings from the last send there. */
  warnings: Record<string, MentionWarning[]>;
}

const useNotices = create<SendNotices>()(() => ({ warnings: {} }));
const NO_WARNINGS: MentionWarning[] = [];

export function useMentionWarnings(draftKey: string): MentionWarning[] {
  return useNotices((state) => state.warnings[draftKey] ?? NO_WARNINGS);
}

export function dismissMentionWarnings(draftKey: string): void {
  useNotices.setState((state) => {
    const warnings = { ...state.warnings };
    delete warnings[draftKey];
    return { warnings };
  });
}

function setMentionWarnings(draftKey: string, warnings: MentionWarning[]) {
  if (warnings.length === 0) {
    if (useNotices.getState().warnings[draftKey]) dismissMentionWarnings(draftKey);
    return;
  }
  useNotices.setState((state) => ({ warnings: { ...state.warnings, [draftKey]: warnings } }));
}

/** draftKey -> the id of the last message sent there in this tab, for Up to edit. */
const lastSent = new Map<string, string>();

export function lastSentId(draftKey: string): string | null {
  return lastSent.get(draftKey) ?? null;
}

// ---------- mentions of people outside a members-only channel ----------

/** "Bo", "Bo and Ann", "Bo, Ann and Cy". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "user:toan+claude" -> "user:toan": an agent counts as its person. */
function principalOf(actor: string): string {
  return actor.split("+", 1)[0] ?? actor;
}

/**
 * After a send in a members-only channel: the mentioned people who are not members got no
 * inbox item. Says so, and offers to add them when you may (channelInfo.rights.addMembers).
 */
function warnNotInChannel(
  queryClient: QueryClient,
  addMembers: ReturnType<typeof useAddChannelMembers>,
  where: { board: string; channel: string },
  actors: readonly string[],
): void {
  if (actors.length === 0 || where.channel === "") return;
  const known = queryClient.getQueryData<Mentionable[]>(q.mentionables(where.board).queryKey) ?? [];
  const names = [
    ...new Set(
      actors.map((actor) => known.find((m) => m.actor === actor)?.name ?? actorParts(actor).name),
    ),
  ];
  const info = queryClient.getQueryData<ChannelInfo>(
    q.channelInfo(where.board, where.channel).queryKey,
  );
  const place = `# ${where.channel}`;
  const title =
    names.length === 1
      ? `${names[0]} isn't in ${place}, so they weren't notified.`
      : `${joinNames(names)} aren't in ${place}, so they weren't notified.`;
  const members = [...new Set(actors.map(principalOf))];
  const id: string = toastManager.add({
    type: "warning",
    title,
    ...(info?.rights.addMembers
      ? {
          actionProps: {
            children: `Add to ${place}`,
            onClick: () => {
              toastManager.close(id);
              addMembers.mutate(
                { board: where.board, path: where.channel, members },
                {
                  onSuccess: () => {
                    toastManager.add({
                      type: "success",
                      title: `Added to ${place}`,
                      description: "Mention them again to notify them.",
                    });
                  },
                },
              );
            },
          },
        }
      : {}),
  });
}

// ---------- the mutations ----------

function replyChannel(store: OptimisticLocalStore, board: string, root: string): string | null {
  return findMessage(store, board, root)?.channel ?? null;
}

/** Drops this target's finished sends, and failed ones with `idempotencyKey` (resent now). */
export function pruneSends(
  queryClient: QueryClient,
  target: ComposerTarget,
  idempotencyKey?: string,
): void {
  const cache = queryClient.getMutationCache();
  for (const mutation of cache.findAll({ mutationKey: sendMutationKey(target) })) {
    const { status, variables } = mutation.state;
    const key = (variables as { idempotencyKey?: string } | undefined)?.idempotencyKey;
    if (status === "success" || (status === "error" && key === idempotencyKey)) {
      cache.remove(mutation);
    }
  }
}

/** The post mutation for a target, with their optimistic rows. */
export function useSendMutations(target: ComposerTarget) {
  const me = useMe();
  const queryClient = useQueryClient();
  const addMembers = useAddChannelMembers();
  const draftKey = draftKeyFor(target);
  const restore = (text: string, idempotencyKey: string | undefined) => {
    // Only into an empty box; otherwise the failed row's Edit brings the text back. What the
    // open editor holds counts, not only the saved draft, which trails typing by 300ms.
    flushComposerDraft(draftKey);
    if (composerHasText(draftKey) || drafts.get(draftKey).markdown.trim() !== "") return;
    drafts.restore(draftKey, { markdown: text, idempotencyKey: idempotencyKey ?? null }, true);
  };
  const post = useBoardMutation(
    api.board.post,
    (store, a) => {
      addPendingPost(
        store,
        {
          board: a.board,
          channel: a.channel ?? (a.re ? replyChannel(store, a.board, a.re) : ""),
          re: a.re ?? null,
          text: a.text ?? "",
          ...(a.labels ? { labels: a.labels } : {}),
          idempotencyKey: a.idempotencyKey ?? "",
          attachments: localFileViews(a.attachments),
        },
        me,
        Date.now(),
      );
    },
    {
      mutationKey: sendMutationKey(target),
      gcTime: Infinity,
      errorToast: false,
      onSuccess: (result) => {
        lastSent.set(draftKey, result.message.id);
        setMentionWarnings(draftKey, result.warnings);
        if (result.message.channel !== null)
          warnNotInChannel(
            queryClient,
            addMembers,
            { board: result.message.board, channel: result.message.channel },
            result.notInChannel ?? [],
          );
      },
      onError: (_error, a) => restore(a.text ?? "", a.idempotencyKey),
    },
  );
  return { post };
}

export interface SendInput {
  text: string;
  idempotencyKey: string;
  /** The IDs of the finished files it carries, in order. */
  attachments?: string[];
}

/**
 * Sends a message. Replies leave out `after`. The promise settles when the server answers; it
 * never rejects (a refused send shows as a failed row), and says how it went, so a waiting
 * send whose thread is not open can tell the person.
 */
export function useSend(target: ComposerTarget): (input: SendInput) => Promise<SendResult> {
  const queryClient = useQueryClient();
  const { post } = useSendMutations(target);
  return async ({ text, idempotencyKey, attachments }) => {
    pruneSends(queryClient, target, idempotencyKey);
    const files = attachments && attachments.length > 0 ? { attachments } : {};
    const args: PostArgs =
      "root" in target
        ? { board: target.board, re: String(target.root), text, idempotencyKey, ...files }
        : { board: target.board, channel: target.channel, text, idempotencyKey, ...files };
    return await post.mutateAsync(args).then(
      (): SendResult => ({ ok: true }),
      (error: unknown): SendResult => ({ ok: false, error }),
    );
  };
}
