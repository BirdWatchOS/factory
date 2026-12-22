// Read state: how far each person has read each channel timeline (channel_reads) and each
// thread (thread_reads). Marks are keyed by the caller's principal, never by an argument.
// They are not board content: no event, no BoardWrite, and no write when nothing changes.
// A mark changes what the person's sidebar and inbox show, so the mutation that moves one
// publishes the board's live update channel (ctx.changed(boardTopic(board.key))).
import type { ChannelRead, ThreadRead } from "../db/rows";
import { type Db, sql } from "../db/sql";
import { boardTopic } from "../realtime";
import { isTaskScope } from "./scope";
import type { BoardWrite } from "./board";
import type { Caller } from "./caller";

type Reader = Db;
type Writer = Db;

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
  boardId: string,
  principal: string,
  channel: string,
): Promise<ChannelRead | null> {
  return await db.maybe<ChannelRead>(
    sql`select * from channel_reads
        where principal = ${principal} and board_id = ${boardId} and channel = ${channel}`,
  );
}

/** Every channel mark the person has on a board, by channel path. */
export async function channelReadsFor(
  db: Reader,
  boardId: string,
  principal: string,
): Promise<Map<string, number>> {
  const rows = await db.many<Pick<ChannelRead, "channel" | "readThroughN">>(
    sql`select channel, read_through_n from channel_reads
        where principal = ${principal} and board_id = ${boardId}
        order by channel limit 1000`,
  );
  return new Map(rows.map((r) => [r.channel, r.readThroughN]));
}

export async function threadRead(
  db: Reader,
  boardId: string,
  principal: string,
  root: number,
): Promise<ThreadRead | null> {
  return await db.maybe<ThreadRead>(
    sql`select * from thread_reads
        where principal = ${principal} and board_id = ${boardId} and root = ${root}`,
  );
}

/** A cached thread-mark lookup for one read: root -> readThroughN or null. */
export function threadMarks(db: Reader, boardId: string, principal: string) {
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
  boardId: string;
  principal: string;
  through: number;
  /** Move the mark back as well as forward ("Mark unread from here"). */
  force: boolean;
  now: number;
}

/**
 * The update an upsert applies to an existing mark: with force, any change; without, only a
 * move forward. When the condition fails, nothing is written and no row comes back.
 */
function moves(table: "channel_reads" | "thread_reads", force: boolean) {
  return sql.raw(`${table}.read_through_n ${force ? "<>" : "<"} excluded.read_through_n`);
}

/**
 * Sets a channel mark. Forward only unless force. Returns whether it wrote. The caller
 * publishes the board's live update channel when it did.
 */
export async function setChannelRead(
  db: Writer,
  input: MarkInput & { channel: string },
): Promise<boolean> {
  const through = Math.max(0, input.through);
  const rows = await db.many<{ id: string }>(
    sql`insert into channel_reads ${sql.values({
      boardId: input.boardId,
      principal: input.principal,
      channel: input.channel,
      readThroughN: through,
      updatedAt: input.now,
    })}
        on conflict (principal, board_id, channel) do update
          set read_through_n = excluded.read_through_n, updated_at = excluded.updated_at
          where ${moves("channel_reads", input.force)}
        returning id`,
  );
  return rows.length > 0;
}

/**
 * Sets a thread mark. Forward only unless force. Returns whether it wrote. The caller
 * publishes the board's live update channel when it did. Force is Mark unread: it also sets
 * marked_unread, which a move forward keeps only while live replies remain after the new mark.
 */
export async function setThreadRead(
  db: Writer,
  input: MarkInput & { root: number },
): Promise<boolean> {
  const through = Math.max(0, input.through);
  const flag = input.force
    ? sql`true`
    : sql`thread_reads.marked_unread and exists (
        select 1 from messages m
        where m.board_id = excluded.board_id and m.re = excluded.root
          and m.n > excluded.read_through_n and not m.deleted)`;
  // Mark unread at the mark it already has still marks the thread unread.
  const when = input.force
    ? sql`(${moves("thread_reads", true)} or not thread_reads.marked_unread)`
    : moves("thread_reads", false);
  const rows = await db.many<{ id: string }>(
    sql`insert into thread_reads ${sql.values({
      boardId: input.boardId,
      principal: input.principal,
      root: input.root,
      readThroughN: through,
      markedUnread: input.force,
      updatedAt: input.now,
    })}
        on conflict (principal, board_id, root) do update
          set read_through_n = excluded.read_through_n, updated_at = excluded.updated_at,
            marked_unread = ${flag}
          where ${when}
        returning id`,
  );
  return rows.length > 0;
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
    boardId: w.board.id,
    principal: w.caller.principal,
    through: input.n,
    force: false,
    now: w.now,
  };
  let wrote = false;
  if (input.root === input.n && !isTaskScope(input.channel))
    wrote = await setChannelRead(w.db, { ...base, channel: input.channel });
  wrote = (await setThreadRead(w.db, { ...base, root: input.root })) || wrote;
  if (wrote) w.ctx.changed(boardTopic(w.board.key));
}
