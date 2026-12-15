// Settings reads, shared by the route loaders and the pages so both use one cache key.
import { boardQuery } from "~/data/board-query";
import { api, type FunctionReturnType } from "~/lib/api";

export const settingsQ = {
  /** People with access. Owners also see emails and disabled people. */
  people: () => boardQuery(api.people.list, {}),
  /** The owner's invitations, newest first (members get none). */
  invites: () => boardQuery(api.people.invites, {}),
  /** Your personal tokens, plus every service key for owners. */
  tokens: () => boardQuery(api.people.tokens, {}),
};

export type Person = FunctionReturnType<typeof api.people.list>[number];
export type InviteRow = FunctionReturnType<typeof api.people.invites>[number];
export type TokenRow = FunctionReturnType<typeof api.people.tokens>[number];
export type Role = Person["role"];
