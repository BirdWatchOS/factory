// Channel access: which private channels hide what from whom (docs/plans/board/05-identity-access.md#channels-and-members).
//
// A private channel hides itself and every channel under it from everyone who is not its
// member, board owners included. To see eng/db/x, a caller must be a member of every private
// channel among eng, eng/db and eng/db/x. Each read or write loads the board's private
// channels and the caller's memberships in them once, and can() (lib/caller.ts) checks paths
// against them.
import type { GenericDatabaseReader } from "convex/server";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { LIMITS } from "./validate";

type Reader = GenericDatabaseReader<DataModel>;

export interface ChannelAccess {
  /** Every private channel on the board. Never cut short: a missing one would be public. */
  privatePaths: Set<string>;
  /** The private channels the caller is a member of. */
  memberOf: Set<string>;
}

/** No private channel hides anything: for the board's own writes, such as lease expiry. */
export function systemAccess(): ChannelAccess {
  return { privatePaths: new Set(), memberOf: new Set() };
}

/** "a/b/c" -> ["a", "a/b", "a/b/c"]. */
export function prefixes(path: string): string[] {
  const parts = path.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** The private channels on a path, outermost first, the channel itself included. */
export function privateOnPath(access: ChannelAccess, path: string): string[] {
  if (access.privatePaths.size === 0) return [];
  return prefixes(path).filter((p) => access.privatePaths.has(p));
}

/** The first private channel on the path that the caller is not in, or null when none hides it. */
export function hiddenBy(access: ChannelAccess, path: string): string | null {
  for (const p of privateOnPath(access, path)) if (!access.memberOf.has(p)) return p;
  return null;
}

/** The nearest private channel above this one (not the channel itself), or null. */
export function openTo(access: ChannelAccess, path: string): string | null {
  const above = privateOnPath(access, path).filter((p) => p !== path);
  return above.at(-1) ?? null;
}

/** Does any private channel hide something from this caller? Used to skip work when none does. */
export function hidesAnything(access: ChannelAccess): boolean {
  for (const p of access.privatePaths) if (!access.memberOf.has(p)) return true;
  return false;
}

/** One member row, or null. */
export async function memberRow(
  db: Reader,
  boardId: Id<"boards">,
  channel: string,
  principal: string,
): Promise<Doc<"channelMembers"> | null> {
  return await db
    .query("channelMembers")
    .withIndex("by_board_channel_principal", (q) =>
      q.eq("boardId", boardId).eq("channel", channel).eq("principal", principal),
    )
    .unique();
}

/** Every private channel on a board. Throws rather than return a list cut short. */
export async function privateChannels(
  db: Reader,
  boardId: Id<"boards">,
): Promise<Doc<"channels">[]> {
  const rows = await db
    .query("channels")
    .withIndex("by_board_visibility", (q) => q.eq("boardId", boardId).eq("visibility", "private"))
    .take(LIMITS.privateChannels + 1);
  if (rows.length > LIMITS.privateChannels) {
    throw new Error(`The board has more than ${LIMITS.privateChannels} private channels.`);
  }
  return rows;
}

/** The board's private channels and which of them this principal is in. */
export async function loadAccess(
  db: Reader,
  boardId: Id<"boards">,
  principal: string,
): Promise<ChannelAccess> {
  const rows = await privateChannels(db, boardId);
  const privatePaths = new Set(rows.map((r) => r.path));
  const memberOf = new Set<string>();
  await Promise.all(
    rows.map(async (r) => {
      if (await memberRow(db, boardId, r.path, principal)) memberOf.add(r.path);
    }),
  );
  return { privatePaths, memberOf };
}

/**
 * Can this principal get past every private channel on the path? Point reads, one per private
 * channel on it, so checking many principals (mentions) stays cheap. `access` is the writer's.
 */
export async function principalPasses(
  db: Reader,
  boardId: Id<"boards">,
  access: ChannelAccess,
  path: string,
  principal: string,
): Promise<boolean> {
  for (const p of privateOnPath(access, path)) {
    if (!(await memberRow(db, boardId, p, principal))) return false;
  }
  return true;
}
