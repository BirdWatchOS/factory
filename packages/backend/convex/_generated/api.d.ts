/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as authGuard from "../authGuard.js";
import type * as board from "../board.js";
import type * as boardApi from "../boardApi.js";
import type * as codeServerRemote from "../codeServerRemote.js";
import type * as codeServers from "../codeServers.js";
import type * as codeServersNode from "../codeServersNode.js";
import type * as crons from "../crons.js";
import type * as emails from "../emails.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_args from "../lib/args.js";
import type * as lib_authUsers from "../lib/authUsers.js";
import type * as lib_board from "../lib/board.js";
import type * as lib_caller from "../lib/caller.js";
import type * as lib_channels from "../lib/channels.js";
import type * as lib_codeServerBootstrap from "../lib/codeServerBootstrap.js";
import type * as lib_codeServerRemote from "../lib/codeServerRemote.js";
import type * as lib_content from "../lib/content.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_emoji from "../lib/emoji.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_gcp from "../lib/gcp.js";
import type * as lib_hash from "../lib/hash.js";
import type * as lib_links from "../lib/links.js";
import type * as lib_members from "../lib/members.js";
import type * as lib_ops from "../lib/ops.js";
import type * as lib_people from "../lib/people.js";
import type * as lib_readState from "../lib/readState.js";
import type * as lib_reads from "../lib/reads.js";
import type * as lib_returns from "../lib/returns.js";
import type * as lib_scope from "../lib/scope.js";
import type * as lib_search from "../lib/search.js";
import type * as lib_secrets from "../lib/secrets.js";
import type * as lib_tasks from "../lib/tasks.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_validate from "../lib/validate.js";
import type * as lib_validators from "../lib/validators.js";
import type * as migrations from "../migrations.js";
import type * as people from "../people.js";
import type * as seed from "../seed.js";
import type * as timers from "../timers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  authGuard: typeof authGuard;
  board: typeof board;
  boardApi: typeof boardApi;
  codeServerRemote: typeof codeServerRemote;
  codeServers: typeof codeServers;
  codeServersNode: typeof codeServersNode;
  crons: typeof crons;
  emails: typeof emails;
  http: typeof http;
  invites: typeof invites;
  "lib/access": typeof lib_access;
  "lib/args": typeof lib_args;
  "lib/authUsers": typeof lib_authUsers;
  "lib/board": typeof lib_board;
  "lib/caller": typeof lib_caller;
  "lib/channels": typeof lib_channels;
  "lib/codeServerBootstrap": typeof lib_codeServerBootstrap;
  "lib/codeServerRemote": typeof lib_codeServerRemote;
  "lib/content": typeof lib_content;
  "lib/email": typeof lib_email;
  "lib/emoji": typeof lib_emoji;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/gcp": typeof lib_gcp;
  "lib/hash": typeof lib_hash;
  "lib/links": typeof lib_links;
  "lib/members": typeof lib_members;
  "lib/ops": typeof lib_ops;
  "lib/people": typeof lib_people;
  "lib/readState": typeof lib_readState;
  "lib/reads": typeof lib_reads;
  "lib/returns": typeof lib_returns;
  "lib/scope": typeof lib_scope;
  "lib/search": typeof lib_search;
  "lib/secrets": typeof lib_secrets;
  "lib/tasks": typeof lib_tasks;
  "lib/text": typeof lib_text;
  "lib/validate": typeof lib_validate;
  "lib/validators": typeof lib_validators;
  migrations: typeof migrations;
  people: typeof people;
  seed: typeof seed;
  timers: typeof timers;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
};
