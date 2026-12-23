// Link writes, shown at once. A link keeps the chosen root's display facts until the server
// confirms (or refuses) it. A blocker change shows on both tasks: the blocked task's Blocked by
// and Blocked flag, and the blocker's Blocking list and count.
import { useQueryClient } from "@tanstack/react-query";

import { noteBoardChange } from "~/data/board-change";
import type { OptimisticLocalStore } from "~/data/local-store";
import { sendMutation, useBoardMutation } from "~/data/mutations";
import {
  findMessage,
  patchMessageEverywhere,
  patchTaskEverywhere,
  withTask,
} from "~/data/optimistic";
import { type ReadableLink, type ThreadData, useMe } from "~/data/queries";
import { api, type FunctionArgs } from "~/lib/api";
import { titleOf } from "~/lib/board";

import { pickedThread, type PickedRoot, sortLinks, type TaskRef } from "./link-model";

type LinkArgs = FunctionArgs<typeof api.board.link>;
const pendingViews = new Map<string, ReadableLink>();
const keyOf = (a: LinkArgs) => `${a.board}:${a.from}:${a.to}`;

function asLink(root: PickedRoot, by: string, at: number, data?: ThreadData): ReadableLink {
  return {
    ...root,
    by,
    at,
    replyCount: data?.replies.length ?? 0,
    lastActivityAt: data?.replies.at(-1)?.createdAt ?? data?.root.createdAt ?? at,
  };
}

/** Set display facts before mutate so the optimistic callback can run synchronously. */
export function useLinkRoot() {
  const me = useMe();
  const mutation = useBoardMutation(
    api.board.link,
    (store, args) => {
      let target = pendingViews.get(keyOf(args));
      if (!target) return;
      const loaded = store
        .getAllQueries(api.board.thread)
        .filter((query) => query.args.board === args.board && query.value);
      const destination = loaded.find((query) => query.value?.root.id === String(args.to))?.value;
      if (destination) target = asLink(pickedThread(destination), me.actor, target.at, destination);
      // Loaded thread lists (the channel timeline, the picker's suggestions) already carry the exact reply count and last activity.
      for (const { args: queryArgs, value } of store.getAllQueries(api.board.threads)) {
        if (!value || queryArgs.board !== args.board) continue;
        const summary = value.threads.find((item) => item.root.id === String(args.to));
        if (summary)
          target = {
            ...target,
            replyCount: summary.replies,
            lastActivityAt: summary.lastActivityAt,
          };
      }
      const source = loaded.find((query) => query.value?.root.id === String(args.from))?.value;
      const mirrored = source ? asLink(pickedThread(source), me.actor, target.at, source) : null;
      for (const { args: queryArgs, value } of loaded) {
        if (!value) continue;
        const view =
          value.root.id === String(args.from)
            ? target
            : value.root.id === String(args.to)
              ? mirrored
              : null;
        if (!view || value.links.some((link) => "id" in link && link.id === view.id)) continue;
        store.setQuery(api.board.thread, queryArgs, {
          ...value,
          links: sortLinks([...value.links, view]),
        });
      }
    },
    {
      onSettled: (_result, _error, args) => {
        pendingViews.delete(keyOf(args));
      },
    },
  );
  return {
    isPending: mutation.isPending,
    mutate: (args: LinkArgs, root: PickedRoot) => {
      pendingViews.set(keyOf(args), asLink(root, me.actor, Date.now()));
      mutation.mutate(args);
    },
  };
}

/** A task reference for a thread's needs or dependents, from the newest loaded copy if any. */
function refOf(store: OptimisticLocalStore, board: string, root: PickedRoot): TaskRef {
  const loaded = findMessage(store, board, root.id);
  const assignee = loaded?.task?.assignee;
  return {
    id: root.id,
    title: loaded ? (loaded.title ?? (titleOf(loaded.text) || `#${root.id}`)) : root.title,
    status: loaded?.task?.status ?? root.status ?? "todo",
    channel: root.channel,
    ...(assignee ? { assignee } : {}),
  };
}

/**
 * The optimistic change of one blocker edge: `blocker` blocks `task` (add) or no longer does.
 * Moves the task's blockedBy (and its Blocked flag in every list), the task thread's needs, the
 * blocker thread's dependents and the blocker's blocking count.
 */
export function applyBlocker(
  store: OptimisticLocalStore,
  board: string,
  edge: { task: PickedRoot; blocker: PickedRoot; add: boolean },
  me: { actor: string; principal: string },
  now: number,
): void {
  const { task, blocker, add } = edge;
  const current = findMessage(store, board, task.id)?.task;
  if (current) {
    const ids = current.blockedBy.map((b) => b.id);
    const next = add
      ? ids.includes(blocker.id)
        ? ids
        : [...ids, blocker.id]
      : ids.filter((id) => id !== blocker.id);
    patchTaskEverywhere(store, board, task.id, { blockedBy: next }, me, now);
    const status = refOf(store, board, blocker).status;
    patchMessageEverywhere(store, board, task.id, (m) =>
      m.task && m.task.blockedBy.some((b) => b.id === blocker.id && b.status !== status)
        ? withTask(m, {
            ...m.task,
            blockedBy: m.task.blockedBy.map((b) => (b.id === blocker.id ? { ...b, status } : b)),
          })
        : m,
    );
  }
  const blockerRef = refOf(store, board, blocker);
  const taskRef = refOf(store, board, task);
  for (const { args, value } of store.getAllQueries(api.board.thread)) {
    if (!value || args.board !== board) continue;
    const id = String(args.id).replace(/^#/, "");
    if (id === task.id) {
      const has = value.needs.some((ref) => ref.id === blocker.id);
      if (add === has) continue;
      store.setQuery(api.board.thread, args, {
        ...value,
        needs: add
          ? [...value.needs, blockerRef]
          : value.needs.filter((ref) => ref.id !== blocker.id),
      });
    } else if (id === blocker.id) {
      const has = value.dependents.some((ref) => ref.id === task.id);
      if (add === has) continue;
      store.setQuery(api.board.thread, args, {
        ...value,
        dependents: add
          ? [...value.dependents, taskRef]
          : value.dependents.filter((ref) => ref.id !== task.id),
      });
    }
  }
  if (current && current.blockedBy.some((b) => b.id === blocker.id) === add) return;
  patchMessageEverywhere(store, board, blocker.id, (m) =>
    m.task
      ? withTask(m, { ...m.task, blocking: Math.max(0, m.task.blocking + (add ? 1 : -1)) })
      : m,
  );
}

/**
 * Adds or removes one blocker: `blocker` blocks `task`. Shown at once on both tasks; the promise
 * fails when the server refuses (a cycle, more than 20, a finished blocker), and the change rolls
 * back.
 */
export function useSetBlocker(): (
  board: string,
  edge: { task: PickedRoot; blocker: PickedRoot; add: boolean },
) => Promise<unknown> {
  const queryClient = useQueryClient();
  const me = useMe();
  return (board, edge) => {
    // A change of its own: Mod+Z no longer undoes the latest task change (data/board-change.ts).
    noteBoardChange();
    return sendMutation(
      queryClient,
      api.board.setBlockers,
      {
        board,
        id: edge.task.id,
        ...(edge.add ? { add: [edge.blocker.id] } : { remove: [edge.blocker.id] }),
      },
      (store) => applyBlocker(store, board, edge, me, Date.now()),
    );
  };
}
