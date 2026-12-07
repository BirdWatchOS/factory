// The writes a message row makes, each shown on screen before the server answers. Convex keeps
// the optimistic change until the server confirms it, and drops it if the server refuses (the
// default error toast then says why). Recipes from data/optimistic.ts.
import { useBoardMutation } from "~/data/mutations";
import {
  type Actor,
  editedMessage,
  labelledMessage,
  patchMessageEverywhere,
  removeMessageEverywhere,
  toggleReaction,
} from "~/data/optimistic";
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
    patchMessageEverywhere(store, a.board, a.id, (m) => editedMessage(m, a.text, now));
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
