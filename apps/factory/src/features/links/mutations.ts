// Keep the chosen root's display facts until Convex confirms (or rolls back) the link.
import type { FunctionArgs } from "convex/server";

import { useBoardMutation } from "~/data/mutations";
import { type ReadableLink, type ThreadData, useMe } from "~/data/queries";
import { api } from "~/lib/api";

import { pickedThread, type PickedRoot, sortLinks } from "./link-model";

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
