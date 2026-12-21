// Function builders. Viewer functions act as the signed-in person; API functions are internal
// and act as the holder of an API token, called by the HTTP API in http.ts.
import * as z from "zod";

import {
  type ActionCtx,
  type ArgsOut,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  query,
  type QueryCtx,
  type Shape,
} from "../functions";
import type { Isolation } from "../db/database";
import { type Caller, tokenCaller, touchActor, viewerCaller } from "./caller";
import { refuseRun } from "./runScope";

export const authArg = z.strictObject({ token: z.string(), profile: z.string().nullable() });

export type ViewerQueryCtx = QueryCtx & { caller: Caller };
/** tokenId: the API token that called (apiMutation), for the audit log. */
export type ViewerMutationCtx = MutationCtx & { caller: Caller; tokenId?: string };

interface Def<C, S extends Shape, R> {
  args?: S;
  returns?: z.ZodType<R>;
  isolation?: Isolation;
  /**
   * API functions only: a task run's token may call it (lib/runScope.ts). Every other API
   * function answers 403 run_scope to a task run before it runs, so a new function is closed to
   * runs until it says otherwise. The handler still checks the run's roots.
   */
  runScope?: boolean;
  handler: (ctx: C, args: ArgsOut<S>) => Promise<R>;
}

/** The function allowlist of the run scope: refuses a task run's caller unless def allows runs. */
function runAllowed(caller: Caller, def: { runScope?: boolean }): void {
  if (caller.onlyTask && def.runScope !== true) refuseRun(caller.onlyTask);
}

/** A query for the signed-in person in the viewer. */
export function viewerQuery<S extends Shape = {}, R = unknown>(def: Def<ViewerQueryCtx, S, R>) {
  return query<S, R>({
    ...(def.args ? { args: def.args } : {}),
    ...(def.returns ? { returns: def.returns } : {}),
    handler: async (ctx, args) => def.handler({ ...ctx, caller: await viewerCaller(ctx) }, args),
  });
}

/**
 * A query for the signed-in person that only server code runs, such as the session file route
 * (apps/factory/src/server/files-api.ts). The web app's RPC cannot call it (api.ts publicFunction).
 */
export function internalViewerQuery<S extends Shape = {}, R = unknown>(
  def: Def<ViewerQueryCtx, S, R>,
) {
  return internalQuery<S, R>({
    ...(def.args ? { args: def.args } : {}),
    ...(def.returns ? { returns: def.returns } : {}),
    handler: async (ctx, args) => def.handler({ ...ctx, caller: await viewerCaller(ctx) }, args),
  });
}

/** A mutation for the signed-in person in the viewer. Records that they acted. */
export function viewerMutation<S extends Shape = {}, R = unknown>(
  def: Def<ViewerMutationCtx, S, R>,
) {
  return mutation<S, R>({
    ...(def.args ? { args: def.args } : {}),
    ...(def.returns ? { returns: def.returns } : {}),
    ...(def.isolation ? { isolation: def.isolation } : {}),
    handler: async (ctx, args) => {
      const caller = await viewerCaller(ctx);
      await touchActor(ctx.db, caller, Date.now());
      return await def.handler({ ...ctx, caller }, args);
    },
  });
}

/**
 * A mutation for the signed-in person that only server code runs, with the identity of the
 * request it serves. The web app's RPC cannot call it (api.ts publicFunction), so a server route
 * that checks the request first, such as the chat route for a new chat, is the only way in.
 * Records that they acted.
 */
export function internalViewerMutation<S extends Shape = {}, R = unknown>(
  def: Def<ViewerMutationCtx, S, R>,
) {
  return internalMutation<S, R>({
    ...(def.args ? { args: def.args } : {}),
    ...(def.returns ? { returns: def.returns } : {}),
    ...(def.isolation ? { isolation: def.isolation } : {}),
    handler: async (ctx, args) => {
      const caller = await viewerCaller(ctx);
      await touchActor(ctx.db, caller, Date.now());
      return await def.handler({ ...ctx, caller }, args);
    },
  });
}

type WithAuth<S extends Shape> = S & { auth: typeof authArg };
type AuthArgs = { auth: z.output<typeof authArg> } & Record<string, unknown>;

/** An internal query for an API token holder. */
export function apiQuery<S extends Shape = {}, R = unknown>(def: Def<ViewerQueryCtx, S, R>) {
  return internalQuery<WithAuth<S>, R>({
    args: { ...(def.args ?? ({} as S)), auth: authArg },
    ...(def.returns ? { returns: def.returns } : {}),
    handler: async (ctx, args) => {
      const { auth, ...rest } = args as unknown as AuthArgs;
      const { caller } = await tokenCaller(ctx.db, auth);
      runAllowed(caller, def);
      return await def.handler({ ...ctx, caller }, rest as unknown as ArgsOut<S>);
    },
  });
}

/**
 * An internal mutation for an API token holder. Records the actor and the token's use, and gives
 * the handler the token's ID (ctx.tokenId) for the audit log.
 */
export function apiMutation<S extends Shape = {}, R = unknown>(def: Def<ViewerMutationCtx, S, R>) {
  return internalMutation<WithAuth<S>, R>({
    args: { ...(def.args ?? ({} as S)), auth: authArg },
    ...(def.returns ? { returns: def.returns } : {}),
    ...(def.isolation ? { isolation: def.isolation } : {}),
    handler: async (ctx, args) => {
      const { auth, ...rest } = args as unknown as AuthArgs;
      const { caller, token } = await tokenCaller(ctx.db, auth);
      runAllowed(caller, def);
      const now = Date.now();
      await touchActor(ctx.db, caller, now);
      if (!token.lastUsedAt || now - token.lastUsedAt > 60_000) {
        await ctx.db.patch("tokens", token.id, { lastUsedAt: now });
      }
      return await def.handler(
        { ...ctx, caller, tokenId: token.id },
        rest as unknown as ArgsOut<S>,
      );
    },
  });
}

export type ApiActionCtx = ActionCtx & { auth: z.output<typeof authArg> };

/**
 * An internal action for an API token holder. It does the outside work (S3) and passes `auth` on
 * to the apiQuery and apiMutation functions it runs, which check the token.
 */
export function apiAction<S extends Shape = {}, R = unknown>(def: Def<ApiActionCtx, S, R>) {
  return internalAction<WithAuth<S>, R>({
    args: { ...(def.args ?? ({} as S)), auth: authArg },
    ...(def.returns ? { returns: def.returns } : {}),
    handler: async (ctx, args) => {
      const { auth, ...rest } = args as unknown as AuthArgs;
      return await def.handler({ ...ctx, auth }, rest as unknown as ArgsOut<S>);
    },
  });
}

/**
 * Board writes run read committed and take the board's row lock as their first board read
 * (lib/board.ts lockBoard). Writes to one board then wait in line, and each reads what the one
 * before it stored, instead of failing on a conflict and starting over.
 */
const BOARD_WRITE: Isolation = "read committed";

/** A board write for the signed-in person in the viewer (board.ts). */
export function boardMutation<S extends Shape = {}, R = unknown>(
  def: Def<ViewerMutationCtx, S, R>,
) {
  return viewerMutation<S, R>({ ...def, isolation: BOARD_WRITE });
}

/** A board write for an API token holder (boardApi.ts). */
export function boardApiMutation<S extends Shape = {}, R = unknown>(
  def: Def<ViewerMutationCtx, S, R>,
) {
  return apiMutation<S, R>({ ...def, isolation: BOARD_WRITE });
}
