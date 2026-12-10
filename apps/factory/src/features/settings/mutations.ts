// Settings writes. Role changes, disabling, and revoking show at once through Convex optimistic
// updates on the lists the pages read; the server's answer replaces them, and a refusal rolls
// them back with an error toast. Invitations and new tokens are actions: they show a spinner.
// Code servers start, stop and delete the same way; their background work then moves the
// status on, live. Adding a cloud account, refreshing and pairing are actions. So are the
// sign-ins and projects on a server: each one's answer goes into the cached state of its server.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import type { OptimisticLocalStore } from "convex/browser";

import { api, type Id } from "~/lib/api";
import { useBoardAction, useBoardMutation } from "~/data/mutations";

import {
  PENDING_STATUS,
  signOutFailedText,
  withAccount,
  withoutFailedClone,
  withProject,
  withServerStatus,
} from "./code-servers";
import { type AccountKind, type ServerRead, settingsQ } from "./queries";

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
  return useBoardAction(api.codeServerRemote.pair);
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

// ---------- sign-ins and projects on a server ----------

/**
 * What every write to a server does afterwards. change puts the action's answer into the cached
 * state of its server, so the card shows it at once; then the state is read again, which also
 * drops a read that was on its way with older news. Without a change (the action failed) it
 * only reads again: the server may have done part of the work.
 */
export function updateServerState(
  queryClient: QueryClient,
  id: Id<"codeServers">,
  change?: (read: ServerRead) => ServerRead,
) {
  const { queryKey } = settingsQ.serverState(id);
  if (change) {
    queryClient.setQueryData<ServerRead>(queryKey, (read) => (read ? change(read) : read));
  }
  void queryClient.invalidateQueries({ queryKey, exact: true });
}

/**
 * Shows an account as signed out before the server has said so: the person stopped its sign-in.
 * The state is not read again here, because the server still has the sign-in waiting; the
 * action's answer does that (updateServerState).
 */
export function showSignedOut(queryClient: QueryClient, id: Id<"codeServers">, kind: AccountKind) {
  const { queryKey } = settingsQ.serverState(id);
  // A read that is on its way can still have the sign-in waiting.
  void queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData<ServerRead>(queryKey, (read) =>
    read
      ? withAccount(read, kind, { status: "signed_out", login: null, signIn: null, problem: null })
      : read,
  );
}

function useServerStateCache() {
  const queryClient = useQueryClient();
  return (id: Id<"codeServers">, change?: (read: ServerRead) => ServerRead) =>
    updateServerState(queryClient, id, change);
}

/**
 * Starts a sign-in on your server, or returns the one that is waiting. The answer has the link
 * and the code. The sign-in dialog shows errors itself.
 */
export function useStartSignIn() {
  const update = useServerStateCache();
  return useBoardAction(api.codeServerRemote.startSignIn, {
    errorToast: false,
    onSuccess: (account, a) => update(a.id, (read) => withAccount(read, a.kind, account)),
    onError: (_error, a) => update(a.id),
  });
}

/** Finishes a Claude Code sign-in with the code the person pasted. The dialog shows errors. */
export function useFinishSignIn() {
  const update = useServerStateCache();
  return useBoardAction(api.codeServerRemote.finishSignIn, {
    errorToast: false,
    onSuccess: (account, a) => update(a.id, (read) => withAccount(read, "claude", account)),
    onError: (_error, a) => update(a.id),
  });
}

/** Stops a sign-in that is waiting. It leaves the card at once. Errors toast. */
export function useCancelSignIn() {
  const queryClient = useQueryClient();
  const update = useServerStateCache();
  return useBoardAction(api.codeServerRemote.cancelSignIn, {
    onMutate: (a) => showSignedOut(queryClient, a.id, a.kind),
    onSuccess: (account, a) => update(a.id, (read) => withAccount(read, a.kind, account)),
    onError: (_error, a) => update(a.id),
  });
}

/** Signs your server out of one account. Errors toast, and so does a sign-out that did not work. */
export function useSignOut() {
  const queryClient = useQueryClient();
  const update = useServerStateCache();
  return useBoardAction(api.codeServerRemote.signOut, {
    onSuccess: (account, a) => {
      update(a.id, (read) => withAccount(read, a.kind, account));
      if (account.problem === "logout_failed") {
        toastManager.add({ type: "error", title: signOutFailedText(a.kind) });
      }
    },
    onError: (_error, a) => update(a.id),
    // The next GitHub sign-in can be another account, so this one's repos are forgotten: also
    // when the answer was lost, because the server may have signed out all the same.
    onSettled: (_account, _error, a) => {
      if (a.kind !== "github") return;
      queryClient.removeQueries({ queryKey: settingsQ.serverRepos(a.id).queryKey, exact: true });
    },
  });
}

/**
 * Adds a repo as a project: the server clones it in the background, and the answer is its row.
 * Errors toast, unless the caller shows them itself (errorToast: false, as the dialog does).
 */
export function useAddProject(options: { errorToast?: false } = {}) {
  const update = useServerStateCache();
  return useBoardAction(api.codeServerRemote.addProject, {
    ...options,
    onSuccess: (project, a) => update(a.id, (read) => withProject(read, project)),
    onError: (_error, a) => update(a.id),
  });
}

/** Forgets a clone that failed, so its row leaves the list. Errors toast. */
export function useDismissProject() {
  const update = useServerStateCache();
  return useBoardAction(api.codeServerRemote.dismissProject, {
    onSuccess: (_nothing, a) => update(a.id, (read) => withoutFailedClone(read, a.repo)),
    onError: (_error, a) => update(a.id),
  });
}
