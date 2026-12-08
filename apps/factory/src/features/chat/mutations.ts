// The writes a message row makes, each shown on screen before the server answers. Convex keeps
// the optimistic change until the server confirms it, and drops it if the server refuses (the
// default error toast then says why). Recipes from data/optimistic.ts.
import { useBoardMutation } from "~/data/mutations";
import {
  type Actor,
  addPendingThread,
  pendingMessage,
  rowKey,
  editedMessage,
  labelledMessage,
  patchMessageEverywhere,
  removeMessageEverywhere,
  toggleReaction,
} from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { api } from "~/lib/api";

/** Reactions: always send `remove` explicitly, since the server only adds without it. */
export function useReactMutation(me: Actor) {
  return useBoardMutation(api.board.react, (store, a) =>
    patchMessageEverywhere(store, a.board, a.id, (m) =>
      toggleReaction(m, a.emoji, me.actor, a.remove === true),
    ),
  );
}

/** Edits: the new text and "(edited)" show at once. */
export function useEditMutation() {
  return useBoardMutation(api.board.edit, (store, a) => {
    const now = Date.now();
    patchMessageEverywhere(store, a.board, a.id, (m) => {
      const edited = a.text === undefined ? m : editedMessage(m, a.text, now);
      return a.title === undefined ? edited : { ...edited, title: a.title.trim(), editedAt: now };
    });
    if (a.title !== undefined) {
      const title = a.title.trim();
      for (const { args, value } of store.getAllQueries(api.board.threads)) {
        if (!value || args.board !== a.board) continue;
        store.setQuery(api.board.threads, args, {
          ...value,
          threads: value.threads.map((t) => (t.root.id === a.id ? { ...t, title } : t)),
        });
      }
      for (const { args, value } of store.getAllQueries(api.board.tasks)) {
        if (!value || args.board !== a.board) continue;
        store.setQuery(api.board.tasks, args, {
          ...value,
          tasks: value.tasks.map((t) => (t.root.id === a.id ? { ...t, title } : t)),
        });
      }
    }
  });
}

/** Deletes: the row turns into "This message was deleted." and its counts drop at once. */
export function useRemoveMutation(me: Actor) {
  return useBoardMutation(api.board.remove, (store, a) =>
    removeMessageEverywhere(store, a.board, a.id, me, Date.now()),
  );
}

/** Labels: chips change at once. */
export function useLabelsMutation() {
  return useBoardMutation(api.board.labels, (store, a) =>
    patchMessageEverywhere(store, a.board, a.id, (m) =>
      labelledMessage(m, {
        ...(a.set ? { set: a.set } : {}),
        ...(a.unset ? { unset: a.unset } : {}),
      }),
    ),
  );
}

/** Every message write, created once per timeline (not once per row). */
export function useMessageMutations(me: Actor) {
  return {
    react: useReactMutation(me),
    edit: useEditMutation(),
    remove: useRemoveMutation(me),
    labels: useLabelsMutation(),
  };
}

/** A titled root appears at the front of each newest-first page (the timeline bottom). */
export function usePostThread() {
  const me = useMe();
  return useBoardMutation(api.board.post, (store, a) => {
    if (!a.channel || !a.title || !a.idempotencyKey || a.re !== undefined) return;
    const now = Date.now(),
      title = a.title.trim();
    const root = {
      ...pendingMessage(
        {
          board: a.board,
          channel: a.channel,
          text: a.text,
          idempotencyKey: a.idempotencyKey,
          ...(a.labels ? { labels: a.labels } : {}),
        },
        me,
        now,
      ),
      title,
    };
    const item = {
      root,
      replies: 0,
      last: null,
      lastActivityAt: now,
      title,
      linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
    };
    for (const { args, value } of store.getAllQueries(api.board.threads)) {
      if (
        !value ||
        args.board !== a.board ||
        args.channel !== a.channel ||
        args.before !== undefined
      )
        continue;
      if (value.threads.some((row) => rowKey(row.root) === rowKey(root))) continue;
      store.setQuery(api.board.threads, args, { ...value, threads: [item, ...value.threads] });
    }
  });
}

export function useLinkMutation() {
  return useBoardMutation(api.board.link);
}

/** Both open panels lose the readable link as soon as it is removed. */
export function useUnlinkMutation() {
  return useBoardMutation(api.board.unlink, (store, a) => {
    const from = String(a.from).replace(/^#/, ""),
      to = String(a.to).replace(/^#/, "");
    for (const { args, value } of store.getAllQueries(api.board.thread)) {
      if (!value || args.board !== a.board) continue;
      const id = String(args.id).replace(/^#/, "");
      const other = id === from ? to : id === to ? from : null;
      if (other === null) continue;
      store.setQuery(api.board.thread, args, {
        ...value,
        links: value.links.filter((link) => !("id" in link) || link.id !== other),
      });
    }
  });
}

export function useNewThread() {
  const me = useMe();
  return useBoardMutation(api.board.post, (store, args) => {
    if (args.channel && args.title && args.idempotencyKey && args.re === undefined) {
      addPendingThread(
        store,
        {
          board: args.board,
          channel: args.channel,
          title: args.title,
          text: args.text,
          idempotencyKey: args.idempotencyKey,
          ...(args.labels ? { labels: args.labels } : {}),
        },
        me,
        Date.now(),
      );
    }
  });
}
