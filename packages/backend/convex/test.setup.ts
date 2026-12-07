// Shared setup for the convex-test suites (*.test.ts). Files with more than one dot are not
// deployed, so neither this file nor the tests reach a Convex deployment.
import { convexTest } from "convex-test";

import schema from "./schema";

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, () => Promise<unknown>>;
  }
}

/** Every Convex module, without tests and other files with more than one dot. */
export const modules = Object.fromEntries(
  Object.entries(import.meta.glob("./**/*.*s")).filter(
    ([path]) => (path.split("/").at(-1)!.match(/\./g) ?? []).length === 1,
  ),
);

export type Test = ReturnType<typeof newTest>;

export function newTest() {
  return convexTest(schema, modules);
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

/** Adds a person who may sign in, and returns the test client signed in as them. */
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
      createdAt: now,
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
