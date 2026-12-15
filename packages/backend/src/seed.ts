// First-run setup: the main board and the first owner. Run once after the first deploy with
// scripts/seed.ts:
//   SEED_PASSWORD=… pnpm --filter @birdwatch/factory-backend run seed --email … --name …
import * as z from "zod";

import { createAuth } from "./auth";
import { sql } from "./db/sql";
import { internalAction, internalMutation } from "./functions";
import { insertPerson, personByEmail } from "./people";
import { peopleTopic } from "./realtime";

export const ensureMainBoard = internalMutation({
  args: { by: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const existing = await ctx.db.maybe<{ id: string }>(
      sql`select id from boards where key = 'main'`,
    );
    if (!existing) {
      await ctx.db.insert("boards", {
        name: "main",
        key: "main",
        nextMessage: 1,
        nextSeq: 1,
        createdAt: Date.now(),
        createdBy: a.by,
      });
      ctx.changed(peopleTopic());
    }
    return null;
  },
});

export const setup = internalAction({
  args: { email: z.string(), password: z.string(), name: z.string() },
  returns: z.strictObject({ handle: z.string(), created: z.boolean() }),
  handler: async (ctx, a): Promise<{ handle: string; created: boolean }> => {
    const email = a.email.trim().toLowerCase();
    const existing = await ctx.runQuery(personByEmail, { email });
    if (existing) {
      await ctx.runMutation(ensureMainBoard, { by: `user:${existing.handle}` });
      return { handle: existing.handle, created: false };
    }
    const auth = createAuth({ allowSignUp: true });
    const { user } = await auth.api.signUpEmail({
      body: { email, password: a.password, name: a.name },
    });
    const handle: string = await ctx.runMutation(insertPerson, {
      authUserId: user.id,
      email,
      name: a.name,
      role: "owner",
    });
    await ctx.runMutation(ensureMainBoard, { by: `user:${handle}` });
    return { handle, created: true };
  },
});
