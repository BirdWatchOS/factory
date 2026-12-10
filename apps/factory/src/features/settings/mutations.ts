// Settings writes. Role changes, disabling, and revoking show at once through Convex optimistic
// updates on the lists the pages read; the server's answer replaces them, and a refusal rolls
// them back with an error toast. Invitations and new tokens are actions: they show a spinner.
// Code servers start, stop and delete the same way; their background work then moves the
// status on, live. Adding a cloud account, refreshing and pairing are actions.
import type { OptimisticLocalStore } from "convex/browser";

import { api, type Id } from "~/lib/api";
import { useBoardAction, useBoardMutation } from "~/data/mutations";

import { PENDING_STATUS, withServerStatus } from "./code-servers";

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

// ---------- code servers ----------

function moveServer(
  store: OptimisticLocalStore,
  id: Id<"codeServers">,
  change: (typeof PENDING_STATUS)[keyof typeof PENDING_STATUS],
) {
  const servers = store.getQuery(api.codeServers.list, {});
  if (!servers) return;
  store.setQuery(api.codeServers.list, {}, withServerStatus(servers, id, change));
}

/**
 * Adds a code server with one click: the backend uses what the owners prepared (the oldest cloud
 * account, the standard size, your handle as the name). Errors toast; the new row arrives live.
 */
export function useCreateServer() {
  return useBoardMutation(api.codeServers.create);
}

export function useStartServer() {
  return useBoardMutation(api.codeServers.start, (store, a) =>
    moveServer(store, a.id, PENDING_STATUS.start),
  );
}

export function useStopServer() {
  return useBoardMutation(api.codeServers.stop, (store, a) =>
    moveServer(store, a.id, PENDING_STATUS.stop),
  );
}

export function useRemoveServer() {
  return useBoardMutation(api.codeServers.remove, (store, a) =>
    moveServer(store, a.id, PENDING_STATUS.remove),
  );
}

/** Reads the machine's real state from Google Cloud. Errors toast. */
export function useRefreshServer() {
  return useBoardAction(api.codeServersNode.refresh);
}

/** A one-time pairing token from your own ready server, for Code. Errors toast. */
export function usePairServer() {
  return useBoardAction(api.codeServersNode.pair);
}

/** Owners add a Google Cloud key; it is checked with Google first. The dialog shows errors. */
export function useAddCloudAccount() {
  return useBoardAction(api.codeServersNode.addCloudAccount, { errorToast: false });
}

export function useRemoveCloudAccount() {
  return useBoardMutation(api.codeServers.removeCloudAccount, (store, a) => {
    const accounts = store.getQuery(api.codeServers.cloudAccounts, {});
    if (!accounts) return;
    store.setQuery(
      api.codeServers.cloudAccounts,
      {},
      accounts.filter((account) => account.id !== a.id),
    );
  });
}
