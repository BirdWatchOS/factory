// Timed jobs. Each claim schedules expireClaim at its lease's end; renewing moves it.
// forgetIdempotencyKeys runs daily (crons.ts) and deletes idempotency keys older than 7 days.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { SystemWrite } from "./lib/board";
import { expireIfLapsed } from "./lib/tasks";

export const expireClaim = internalMutation({
  args: { boardId: v.id("boards"), n: v.number(), epoch: v.number() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const board = await ctx.db.get(args.boardId);
    if (!board) return null;
    const w = new SystemWrite(ctx, board);
    await expireIfLapsed(w, args.n, args.epoch);
    await w.commit();
    return null;
  },
});

const IDEMPOTENCY_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const FORGET_BATCH = 500;

export const forgetIdempotencyKeys = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const cutoff = Date.now() - IDEMPOTENCY_KEEP_MS;
    const old = await ctx.db
      .query("idempotency")
      .withIndex("by_created", (q) => q.lt("createdAt", cutoff))
      .take(FORGET_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    // More left: continue in a fresh transaction.
    if (old.length === FORGET_BATCH) {
      await ctx.scheduler.runAfter(0, internal.timers.forgetIdempotencyKeys, {});
    }
    return null;
  },
});
