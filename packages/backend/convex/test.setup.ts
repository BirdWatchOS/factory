// Shared setup for the convex-test suites (*.test.ts). Files with more than one dot are not
// deployed, so neither this file nor the tests reach a Convex deployment.
import betterAuthTest from "@convex-dev/better-auth/test";
import { convexTest } from "convex-test";

import schema from "./schema";

// import.meta.glob's type comes from vite/client, which the Better Auth test helper loads.
/** Every Convex module, without tests and other files with more than one dot. */
export const modules = Object.fromEntries(
  Object.entries(import.meta.glob("./**/*.*s")).filter(
    ([path]) => (path.split("/").at(-1)!.match(/\./g) ?? []).length === 1,
  ),
);

export type Test = ReturnType<typeof newTest>;

/** A test deployment with Better Auth's component, so its adapter functions run. */
export function newTest() {
  const t = convexTest(schema, modules);
  betterAuthTest.register(t, "betterAuth");
  return t;
}

/** Adds the main board. */
export async function addBoard(t: Test, name = "main"): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("boards", {
      name,
      key: name.toLowerCase(),
      nextMessage: 1,
      nextSeq: 1,
      createdAt: Date.now(),
      createdBy: "user:seed",
    });
  });
}

/**
 * Adds a person who may sign in, and returns the test client signed in as them. They joined a
 * minute ago, so what is posted from now on is new to them.
 */
export async function addPerson(
  t: Test,
  handle: string,
  role: "owner" | "member" = "member",
  name = handle,
) {
  const authUserId = `auth_${handle}`;
  await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("people", {
      authUserId,
      email: `${handle}@example.com`,
      name,
      handle,
      role,
      createdAt: now - 60_000,
    });
    await ctx.db.insert("actors", {
      actor: `user:${handle}`,
      principal: `user:${handle}`,
      profile: null,
      handle,
      kind: "person",
      firstSeenAt: now,
      lastSeenAt: now,
    });
  });
  return t.withIdentity({ subject: authUserId, name });
}

/** A pre-redesign task fixture, inserted without using the new create operation. */
export async function legacyTask(t: Test, principal: string, channel: string, text: string) {
  return await t.run(async (ctx) => {
    const board = (await ctx.db
      .query("boards")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique())!;
    const n = board.nextMessage,
      now = Date.now();
    await ctx.db.patch(board._id, { nextMessage: n + 1 });
    await ctx.db.insert("messages", {
      boardId: board._id,
      n,
      channel,
      re: null,
      replyTo: null,
      text,
      author: { actor: principal, principal, profile: null },
      labels: [],
      reactions: [],
      mentions: [],
      createdAt: now,
      editedAt: null,
      deleted: false,
      deletedBy: null,
      revision: 1,
      version: 1,
      replyCount: 0,
      lastReplyN: null,
      lastPostN: n,
      lastActivityAt: now,
      isTask: true,
    });
    await ctx.db.insert("tasks", {
      boardId: board._id,
      n,
      channel,
      state: "ready",
      owner: principal,
      createdBy: principal,
      assignee: null,
      assigneePrincipal: null,
      needs: [],
      epoch: 0,
      claim: null,
      hold: null,
      result: null,
      reason: null,
      createdAt: now,
      updatedAt: now,
    });
    return { id: String(n) };
  });
}
