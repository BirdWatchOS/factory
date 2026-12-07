// Function builders. Viewer functions act as the signed-in person; API functions are internal
// and act as the holder of an API token, called by the HTTP API in http.ts.
import { customCtx, customMutation, customQuery } from "convex-helpers/server/customFunctions";
import { v } from "convex/values";

import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import { tokenCaller, touchActor, viewerCaller } from "./caller";

export const authArg = v.object({ token: v.string(), profile: v.union(v.string(), v.null()) });

/** A query for the signed-in person in the viewer. */
export const viewerQuery = customQuery(
  query,
  customCtx(async (ctx) => ({ caller: await viewerCaller(ctx) })),
);

/** A mutation for the signed-in person in the viewer. */
export const viewerMutation = customMutation(
  mutation,
  customCtx(async (ctx) => {
    const caller = await viewerCaller(ctx);
    await touchActor(ctx.db, caller, Date.now());
    return { caller };
  }),
);

/** An internal query for an API token holder. */
export const apiQuery = customQuery(internalQuery, {
  args: { auth: authArg },
  input: async (ctx, { auth }) => {
    const { caller } = await tokenCaller(ctx.db, auth);
    return { ctx: { caller }, args: {} };
  },
});

/** An internal mutation for an API token holder. Records the actor and the token's use. */
export const apiMutation = customMutation(internalMutation, {
  args: { auth: authArg },
  input: async (ctx, { auth }) => {
    const { caller, token } = await tokenCaller(ctx.db, auth);
    const now = Date.now();
    await touchActor(ctx.db, caller, now);
    if (!token.lastUsedAt || now - token.lastUsedAt > 60_000) {
      await ctx.db.patch(token._id, { lastUsedAt: now });
    }
    return { ctx: { caller }, args: {} };
  },
});
