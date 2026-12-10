// Settings reads, shared by the route loaders and the pages so both use one cache key.
import { convexQuery } from "@convex-dev/react-query";
import type { FunctionReturnType } from "convex/server";

import { api } from "~/lib/api";

export const settingsQ = {
  /** People with access. Owners also see emails and disabled people. */
  people: () => convexQuery(api.people.list, {}),
  /** The owner's invitations, newest first (members get none). */
  invites: () => convexQuery(api.people.invites, {}),
  /** Your personal tokens, plus every service key for owners. */
  tokens: () => convexQuery(api.people.tokens, {}),
  /** Code servers: yours, or everyone's for owners. Live, so statuses change on their own. */
  codeServers: () => convexQuery(api.codeServers.list, {}),
  /** The cloud accounts code servers are made in, without their keys. Everyone sees them. */
  cloudAccounts: () => convexQuery(api.codeServers.cloudAccounts, {}),
};

export type Person = FunctionReturnType<typeof api.people.list>[number];
export type InviteRow = FunctionReturnType<typeof api.people.invites>[number];
export type TokenRow = FunctionReturnType<typeof api.people.tokens>[number];
export type Grant = NonNullable<TokenRow["can"]>[number];
export type Role = Person["role"];
export type CodeServerRow = FunctionReturnType<typeof api.codeServers.list>[number];
export type CloudAccountRow = FunctionReturnType<typeof api.codeServers.cloudAccounts>[number];
