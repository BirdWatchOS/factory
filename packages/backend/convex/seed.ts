// First-run setup: the main board and the first owner. Run once after deploying:
//   npx convex run seed:setup '{"email":"…","password":"…","name":"…"}'
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { createAuth } from "./auth";

export const ensureMainBoard = internalMutation({
  args: { by: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const existing = await ctx.db
      .query("boards")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    if (!existing) {
      const boardId = await ctx.db.insert("boards", {
        name: "main",
        key: "main",
        nextMessage: 1,
        nextSeq: 1,
        createdAt: Date.now(),
        createdBy: a.by,
      });
      await ctx.db.insert("boardKeys", { key: "main", boardId });
    }
    return null;
  },
});

export const setup = internalAction({
  args: { email: v.string(), password: v.string(), name: v.string() },
  returns: v.object({ handle: v.string(), created: v.boolean() }),
  handler: async (ctx, a): Promise<{ handle: string; created: boolean }> => {
    const email = a.email.trim().toLowerCase();
    const existing = await ctx.runQuery(internal.people.personByEmail, { email });
    if (existing) {
      await ctx.runMutation(internal.seed.ensureMainBoard, { by: `user:${existing.handle}` });
      return { handle: existing.handle, created: false };
    }
    const auth = createAuth(ctx, { allowSignUp: true });
    const { user } = await auth.api.signUpEmail({
      body: { email, password: a.password, name: a.name },
    });
    const handle: string = await ctx.runMutation(internal.people.insertPerson, {
      authUserId: user.id,
      email,
      name: a.name,
      role: "owner",
    });
    await ctx.runMutation(internal.seed.ensureMainBoard, { by: `user:${handle}` });
    return { handle, created: true };
  },
});
