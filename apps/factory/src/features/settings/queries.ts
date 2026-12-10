// Settings reads, shared by the route loaders and the pages so both use one cache key.
import { convexAction, convexQuery } from "@convex-dev/react-query";
import { replaceEqualDeep, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useEffect } from "react";

import { api, type Id } from "~/lib/api";
import { errorCode } from "~/lib/board";

import { type KeptRead, keepState, stateRefetchMs } from "./code-servers";

export const settingsQ = {
  /** People with access. Owners also see emails and disabled people. */
  people: () => convexQuery(api.people.list, {}),
  /** The owner's invitations, newest first (members get none). */
  invites: () => convexQuery(api.people.invites, {}),
  /** Your personal tokens, plus every service key for owners. */
  tokens: () => convexQuery(api.people.tokens, {}),
  /** Code servers: yours, or everyone's for owners. Live, so statuses change on their own. */
  codeServers: () => convexQuery(api.codeServers.list, {}),
  /** The cloud accounts code servers are made in, oldest first, without their keys. */
  cloudAccounts: () => convexQuery(api.codeServers.cloudAccounts, {}),
  /**
   * A server's sign-ins and projects. An action reads them from the server itself each time, so
   * this is not live and Factory keeps no copy. Read it with useServerState, never in a route
   * loader or a suspense read: it must not run while the server renders the page.
   */
  serverState: (id: Id<"codeServers">) => convexAction(api.codeServerRemote.state, { id }),
  /** The repos a server's GitHub sign-in can reach, most recently pushed first, at most 300. */
  serverRepos: (id: Id<"codeServers">) => convexAction(api.codeServerRemote.repos, { id }),
};

export type Person = FunctionReturnType<typeof api.people.list>[number];
export type InviteRow = FunctionReturnType<typeof api.people.invites>[number];
export type TokenRow = FunctionReturnType<typeof api.people.tokens>[number];
export type Grant = NonNullable<TokenRow["can"]>[number];
export type Role = Person["role"];
export type CodeServerRow = FunctionReturnType<typeof api.codeServers.list>[number];
export type CloudAccountRow = FunctionReturnType<typeof api.codeServers.cloudAccounts>[number];
/** One read of a server: whether its helper answered, and its sign-ins and projects when it did. */
export type ServerRead = FunctionReturnType<typeof api.codeServerRemote.state>;
export type ServerState = NonNullable<ServerRead["state"]>;
/** What a server can be signed in to: "github", "claude" (Claude Code) or "codex". */
export type AccountKind = keyof ServerState["accounts"];
export type ServerAccount = ServerState["accounts"][AccountKind];
export type ServerProject = ServerState["projects"][number];
export type ServerRepo = FunctionReturnType<typeof api.codeServerRemote.repos>["repos"][number];

/** What a card needs of its server to read the server's state. */
type StateServer = Pick<CodeServerRow, "id" | "mine" | "status" | "readyAt">;

/**
 * How a server's state is read. On only for your own server while it is Ready. Always stale, so
 * it is read again when the card appears and when the window gets focus. While something is
 * under way it is read again on a timer (stateRefetchMs); now is the card's clock, so the timer
 * and the card's words change together. One try per read: the backend has already waited for
 * the server, and the card says what happened, so there is no error toast. A few reads in a row
 * that get no answer leave the last good state in the cache (keepState).
 */
export function serverStateOptions(server: StateServer, now: number) {
  return {
    ...settingsQ.serverState(server.id),
    enabled: server.mine && server.status === "ready",
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query: { state: { data: KeptRead | undefined } }) =>
      stateRefetchMs(query.state.data, server.readyAt, now),
    // Runs on every write to this query's data, so it is where the last good state can stay.
    structuralSharing: (last: unknown, next: unknown) =>
      replaceEqualDeep(last, keepState(last as KeptRead | undefined, next as KeptRead)),
  };
}

/**
 * Your own Ready server's sign-ins and projects, read from the server (serverStateOptions). A
 * stop ends the sign-ins that wait and the clones that run, so the last read is dropped once the
 * server is not Ready: after the next start the card checks again.
 */
export function useServerState(server: StateServer, now: number) {
  const queryClient = useQueryClient();
  const read = useQuery(serverStateOptions(server, now));
  const { id } = server;
  const ready = server.status === "ready";
  // After useQuery, whose own effect turns the read off first: while it is on, a reset reads again.
  useEffect(() => {
    if (ready) return;
    void queryClient.resetQueries({ queryKey: settingsQ.serverState(id).queryKey, exact: true });
  }, [queryClient, id, ready]);
  return read;
}

/**
 * The repos to pick a project from. The server asks GitHub each time the Add project dialog
 * opens (on: the dialog is open and the server is signed in to GitHub). One try per read: the
 * dialog says what went wrong and offers Try again.
 */
export function useServerRepos(id: Id<"codeServers">, on: boolean) {
  const queryClient = useQueryClient();
  const repos = useQuery({
    ...settingsQ.serverRepos(id),
    enabled: on,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // "conflict" says the card is out of date: most often the server was signed out of GitHub
  // somewhere else. With its state read again, the dialog offers the sign-in. Not after other
  // errors: a server that does not answer says nothing new about its sign-ins.
  const refused = errorCode(repos.error) === "conflict";
  useEffect(() => {
    if (!refused) return;
    const { queryKey } = settingsQ.serverState(id);
    void queryClient.invalidateQueries({ queryKey, exact: true });
  }, [refused, queryClient, id]);
  return repos;
}
