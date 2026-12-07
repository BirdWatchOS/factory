// Better Auth's own rows (users, accounts, sessions) live in its Convex component. These
// helpers change them through the component's adapter functions: ending a person's sessions
// when they are disabled, and removing an account an invitation could not finish.
import type { GenericActionCtx, GenericMutationCtx, GenericQueryCtx } from "convex/server";

import { components } from "../_generated/api";
import type { DataModel } from "../_generated/dataModel";

type Writer =
  | Pick<GenericMutationCtx<DataModel>, "runMutation">
  | Pick<GenericActionCtx<DataModel>, "runMutation">;
type Reader =
  | Pick<GenericQueryCtx<DataModel>, "runQuery">
  | Pick<GenericActionCtx<DataModel>, "runQuery">;

const PAGE = 200;
/** A person has a handful of sessions; this bounds a runaway loop, not real data. */
const MAX_PAGES = 25;

type DeleteInput =
  | { model: "session"; where: Array<{ field: "userId" | "token"; value: string }> }
  | { model: "account"; where: Array<{ field: "userId"; value: string }> };

async function deleteWhere(ctx: Writer, input: DeleteInput): Promise<void> {
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = (await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
      input,
      paginationOpts: { cursor, numItems: PAGE },
    })) as { isDone: boolean; continueCursor: string };
    if (result.isDone) return;
    cursor = result.continueCursor;
  }
}

/** Signs a person out everywhere: deletes every Better Auth session of this user. */
export async function endSessions(ctx: Writer, authUserId: string): Promise<void> {
  await deleteWhere(ctx, { model: "session", where: [{ field: "userId", value: authUserId }] });
}

/** Deletes one session by its token. */
export async function endSession(ctx: Writer, token: string): Promise<void> {
  await deleteWhere(ctx, { model: "session", where: [{ field: "token", value: token }] });
}

/** Deletes a Better Auth user with its sessions and accounts (its password). */
export async function deleteAuthUser(ctx: Writer, authUserId: string): Promise<void> {
  await endSessions(ctx, authUserId);
  await deleteWhere(ctx, { model: "account", where: [{ field: "userId", value: authUserId }] });
  await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
    input: { model: "user", where: [{ field: "_id", value: authUserId }] },
  });
}

/** The Better Auth user ID for an email, or null when there is none. */
export async function authUserIdByEmail(ctx: Reader, email: string): Promise<string | null> {
  const user = (await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model: "user",
    where: [{ field: "email", value: email }],
  })) as { _id: string } | null;
  return user?._id ?? null;
}
