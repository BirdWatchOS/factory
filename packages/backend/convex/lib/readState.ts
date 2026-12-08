// Read state: how far each person has read each channel timeline (channelReads) and each
// thread (threadReads). Marks are keyed by the caller's principal, never by an argument.
// They are not board content: no event, no BoardWrite, and no write when nothing changes.
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { isTaskScope } from "./scope";
import type { BoardWrite } from "./board";
import type { Caller } from "./caller";

type Reader = GenericDatabaseReader<DataModel>;
type Writer = GenericDatabaseWriter<DataModel>;

/**
 * When read state was released (2026-12-07 14:00 UTC). A channel or thread with no mark is
 * unread only when its newest message is newer than this, so older boards do not open as a
 * wall of unread.
 */
export const READS_EPOCH_MS = Date.UTC(2026, 11, 7, 14, 0, 0);

/**
 * With no mark, what is newer than this is unread: read state's release, or when the person
 * joined, whichever is later. Someone who joins later does not open to a wall of unread.
 */
export function unreadSince(joinedAt: number | undefined): number {
  return Math.max(READS_EPOCH_MS, joinedAt ?? 0);
}

/**
 * Is a message unread for someone whose mark is `mark` (null: no mark yet)? joinedAt is when
 * the person joined (Caller.since).
 */
export function isUnread(
  n: number,
  createdAt: number,
  mark: number | null,
  joinedAt?: number,
): boolean {
  return mark === null ? createdAt > unreadSince(joinedAt) : n > mark;
}

/** Only people keep read state. Agents and services acting for them do not move it. */
export function keepsReads(caller: Caller): boolean {
  return caller.kind === "person";
}

export async function channelRead(
  db: Reader,
  boardId: Id<"boards">,
  principal: string,
  channel: string,
): Promise<Doc<"channelReads"> | null> {
  return await db
    .query("channelReads")
    .withIndex("by_principal_board_channel", (q) =>
      q.eq("principal", principal).eq("boardId", boardId).eq("channel", channel),
    )
    .unique();
}

/** Every channel mark the person has on a board, by channel path. */
export async function channelReadsFor(
  db: Reader,
  boardId: Id<"boards">,
  principal: string,
): Promise<Map<string, number>> {
  const rows = await db
    .query("channelReads")
    .withIndex("by_principal_board_channel", (q) =>
      q.eq("principal", principal).eq("boardId", boardId),
    )
    .take(1000);
  return new Map(rows.map((r) => [r.channel, r.readThroughN]));
}

export async function threadRead(
  db: Reader,
  boardId: Id<"boards">,
  principal: string,
  root: number,
): Promise<Doc<"threadReads"> | null> {
  return await db
    .query("threadReads")
    .withIndex("by_principal_board_root", (q) =>
      q.eq("principal", principal).eq("boardId", boardId).eq("root", root),
    )
    .unique();
}

/** A cached thread-mark lookup for one read: root -> readThroughN or null. */
export function threadMarks(db: Reader, boardId: Id<"boards">, principal: string) {
  const cache = new Map<number, Promise<number | null>>();
  return (root: number): Promise<number | null> => {
    let found = cache.get(root);
    if (!found) {
      found = threadRead(db, boardId, principal, root).then((r) => r?.readThroughN ?? null);
      cache.set(root, found);
    }
    return found;
  };
}

interface MarkInput {
  boardId: Id<"boards">;
  principal: string;
  through: number;
  /** Move the mark back as well as forward ("Mark unread from here"). */
  force: boolean;
  now: number;
}

/** Sets a channel mark. Forward only unless force. Returns whether it wrote. */
export async function setChannelRead(
  db: Writer,
  input: MarkInput & { channel: string },
): Promise<boolean> {
  const existing = await channelRead(db, input.boardId, input.principal, input.channel);
  const through = Math.max(0, input.through);
  if (existing) {
    const next = input.force ? through : Math.max(existing.readThroughN, through);
    if (next === existing.readThroughN) return false;
    await db.patch(existing._id, { readThroughN: next, updatedAt: input.now });
    return true;
  }
  await db.insert("channelReads", {
    boardId: input.boardId,
    principal: input.principal,
    channel: input.channel,
    readThroughN: through,
    updatedAt: input.now,
  });
  return true;
}

/** Sets a thread mark. Forward only unless force. Returns whether it wrote. */
export async function setThreadRead(
  db: Writer,
  input: MarkInput & { root: number },
): Promise<boolean> {
  const existing = await threadRead(db, input.boardId, input.principal, input.root);
  const through = Math.max(0, input.through);
  if (existing) {
    const next = input.force ? through : Math.max(existing.readThroughN, through);
    if (next === existing.readThroughN) return false;
    await db.patch(existing._id, { readThroughN: next, updatedAt: input.now });
    return true;
  }
  await db.insert("threadReads", {
    boardId: input.boardId,
    principal: input.principal,
    root: input.root,
    readThroughN: through,
    updatedAt: input.now,
  });
  return true;
}

/**
 * Your own post never makes a channel or thread unread for you: a person's post moves their
 * channel mark (for a new thread) and the thread's mark forward to it. Posts by an agent
 * profile (user:toan+claude) do not, so the person still sees them as new.
 */
export async function advanceOwnReads(
  w: BoardWrite,
  input: { channel: string; root: number; n: number },
): Promise<void> {
  if (!keepsReads(w.caller) || w.caller.profile !== null) return;
  const base = {
    boardId: w.board._id,
    principal: w.caller.principal,
    through: input.n,
    force: false,
    now: w.now,
  };
  if (input.root === input.n && !isTaskScope(input.channel))
    await setChannelRead(w.db, { ...base, channel: input.channel });
  await setThreadRead(w.db, { ...base, root: input.root });
}
