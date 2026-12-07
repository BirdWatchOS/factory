// Settings writes. Role changes, disabling, and revoking show at once through Convex optimistic
// updates on the lists the pages read; the server's answer replaces them, and a refusal rolls
// them back with an error toast. Invitations and new tokens are actions: they show a spinner.
import { api } from "~/lib/api";
import { useBoardAction, useBoardMutation } from "~/data/mutations";

export function useSetRole() {
  return useBoardMutation(api.people.setRole, (store, a) => {
    const people = store.getQuery(api.people.list, {});
    if (!people) return;
    store.setQuery(
      api.people.list,
      {},
      people.map((p) => (p.handle === a.handle ? { ...p, role: a.role } : p)),
    );
  });
}

/**
 * Changes a display name: yours (no principal), or anyone's for an owner. The new name shows at
 * once in the people list and, for yourself, wherever the page reads your own name.
 */
export function useSetName() {
  return useBoardMutation(api.people.setName, (store, a) => {
    const name = a.name.trim();
    const me = store.getQuery(api.board.me, {});
    const target = a.principal ?? me?.principal;
    if (!target) return;
    const people = store.getQuery(api.people.list, {});
    if (people) {
      store.setQuery(
        api.people.list,
        {},
        people.map((p) => (`user:${p.handle}` === target ? { ...p, name } : p)),
      );
    }
    if (me && me.principal === target) store.setQuery(api.board.me, {}, { ...me, name });
  });
}

export function useSetDisabled() {
  return useBoardMutation(api.people.setDisabled, (store, a) => {
    const people = store.getQuery(api.people.list, {});
    if (!people) return;
    const now = Date.now();
    store.setQuery(
      api.people.list,
      {},
      people.map((p) => {
        if (p.handle !== a.handle) return p;
        if (a.disabled) return { ...p, disabledAt: p.disabledAt ?? now };
        const { disabledAt: _dropped, ...rest } = p;
        return rest;
      }),
    );
  });
}

export function useRevokeToken() {
  return useBoardMutation(api.people.revokeToken, (store, a) => {
    const tokens = store.getQuery(api.people.tokens, {});
    if (!tokens) return;
    const now = Date.now();
    store.setQuery(
      api.people.tokens,
      {},
      tokens.map((t) => (t.id === a.id ? { ...t, revokedAt: t.revokedAt ?? now } : t)),
    );
  });
}

export function useRevokeInvite() {
  return useBoardMutation(api.people.revokeInvite, (store, a) => {
    const invites = store.getQuery(api.people.invites, {});
    if (!invites) return;
    store.setQuery(
      api.people.invites,
      {},
      invites.filter((i) => i.id !== a.id),
    );
  });
}

/** Sends an invitation email. The dialog shows errors itself. */
export function useInvite() {
  return useBoardAction(api.people.invite, { errorToast: false });
}

/** Sends an invitation again with a new link. Errors toast. */
export function useResendInvite() {
  return useBoardAction(api.people.resendInvite);
}

/** Makes a personal token or a service key. The dialog shows errors itself. */
export function useCreateToken() {
  return useBoardAction(api.people.createToken, { errorToast: false });
}
