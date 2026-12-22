// Direct messages (D152; docs/plans/board/12-completeness.md#direct-messages): private
// conversations between people only, one to one, groups of up to 9 people, or only yourself
// (notes). Each conversation is a hidden direct board of its own (migrations/
// 0009_direct_messages.sql): a boards row of kind 'direct' with one everyone channel `dm`, one
// hidden root, and the messages as replies to it. So it has its own lock, numbers, event sequence
// and live channel, and it reuses the thread code: replies, read marks, paging, reactions,
// edits, files.
//
// The gate: a direct board is found only by the functions on the allowlist (DIRECT_FUNCTIONS,
// lib/board.ts BoardReach), and passed only by a person in the web app who is a member
// (lib/caller.ts directGate). Owners and every token get board_not_found. Members never change:
// "Add people" starts a new conversation.
import type * as z from "zod";

import type { Board, Message, Person } from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import type { MutationCtx } from "../functions";
import { boardTopic } from "../realtime";
import type { LiveHint } from "../realtime-channels";
import {
  BoardWrite,
  checkIdempotency,
  findBoard,
  hintDirectMembers,
  lockBoard,
  storeIdempotency,
} from "./board";
import { type Caller, withAccess } from "./caller";
import { ensureChannel, postMessage } from "./content";
import { fail } from "./errors";
import { requestHash } from "./hash";
import { setThreadRead } from "./readState";
import { plainText } from "./text";
import * as check from "./validate";
import type { directConversationV, directListV } from "./validators";

type Reader = Db;
type Ctx = { db: Db; caller: Caller };
type WriteCtx = MutationCtx & { caller: Caller; tokenId?: string };

export type DirectConversationView = z.infer<typeof directConversationV>;

/** Most people in one conversation, the caller included (8 others, as Slack allows). */
export const MAX_DIRECT_PEOPLE = 9;
/** The one channel of a direct board. */
export const DIRECT_CHANNEL = "dm";
/** A direct board's key: dm- and 10 lowercase base32 characters. */
export const DIRECT_KEY = /^dm-[a-z2-7]{10}$/;
/** Working boards may not take a name that starts like a direct board's key. */
export const DIRECT_PREFIX = "dm-";
/** Conversations per page of direct.list. */
export const DIRECT_PAGE = 50;
const EXCERPT = 280;

/**
 * The functions that may reach a direct board (BoardReach direct: true). Every other function
 * answers board_not_found for one, so a direct message is never linked, made a task, labelled,
 * listed in Activity or the events feed, or read by a token.
 */
export const DIRECT_FUNCTIONS = [
  "board.thread",
  "board.post",
  "board.edit",
  "board.remove",
  "board.react",
  "board.markThreadRead",
  "board.search",
  "board.searchWithTotal",
  "files.startUpload",
  "files.finishUpload",
  "files.describe",
  "files.listFiles",
  "direct.start",
  "direct.find",
  "direct.list",
  "direct.info",
  "direct.close",
  "direct.mute",
  "direct.markUnread",
  "direct.typing",
] as const;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A fresh direct board key: dm- and 10 random base32 characters. */
export function newDirectKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return DIRECT_PREFIX + Array.from(bytes, (b) => BASE32[b % 32]).join("");
}

/** The sorted members' principals joined by ",": one conversation per set of people. */
export function memberKey(principals: readonly string[]): string {
  return [...new Set(principals)].sort().join(",");
}

/**
 * The people of a conversation, the caller included, as sorted principals. People only: an
 * agent profile, a service or a load-test person is refused. `start`: a deactivated person is
 * refused too (find still finds the conversation, so its history shows).
 */
export async function directPeople(
  db: Reader,
  caller: Caller,
  people: readonly string[],
  options: { start: boolean },
): Promise<string[]> {
  if (caller.kind !== "person" || caller.profile !== null || caller.viewer !== true) {
    fail("forbidden", "Direct messages are for people in the web app only.");
  }
  if (caller.loadBoardId) fail("forbidden", "Load-test people can't send direct messages.");
  const handles = new Set<string>();
  for (const raw of people) {
    const text = raw.trim().replace(/^@/, "");
    if (text.includes("+") || text.startsWith("service:")) {
      fail("invalid_request", "Direct messages are for people only, never agents or services.");
    }
    const handle = (text.startsWith("user:") ? text.slice("user:".length) : text).toLowerCase();
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(handle)) {
      fail("invalid_request", `${raw} is not a person.`);
    }
    if (handle !== caller.handle) handles.add(handle);
  }
  if (handles.size + 1 > MAX_DIRECT_PEOPLE) {
    fail(
      "too_large",
      `A conversation has at most ${MAX_DIRECT_PEOPLE} people: you and ${MAX_DIRECT_PEOPLE - 1} others.`,
    );
  }
  const wanted = [...handles];
  const found =
    wanted.length === 0
      ? []
      : await db.many<Person>(
          sql`select * from people where handle = any(${wanted}::text[]) order by handle`,
        );
  for (const handle of wanted) {
    const person = found.find((p) => p.handle === handle);
    if (!person || person.loadBoardId !== null) fail("invalid_request", `No person @${handle}.`);
    if (options.start && person.disabledAt !== null) {
      fail("forbidden", `${person.name}'s account is deactivated.`);
    }
  }
  return [caller.principal, ...wanted.map((h) => `user:${h}`)].sort();
}

interface ConversationRow {
  boardId: string;
  key: string;
  root: number;
  lastMessageAt: number;
  closedAt: number | null;
  muted: boolean;
  unreadFrom: number | null;
  unread: number;
  lastN: number | null;
  lastText: string | null;
  lastFiles: boolean | null;
}

/**
 * The caller's conversations, one row each, with the unread count (replies by others after the
 * caller's thread mark, and every reply from Mark unread's message on, whoever wrote it, as in
 * Slack; at most 100), the last live message and its text. `where` narrows the list.
 */
function conversationRows(db: Reader, principal: string, where: SqlQuery) {
  return db.many<ConversationRow>(
    sql`select dm.board_id, b.key, dc.root, dc.last_message_at, dm.closed_at, dm.muted,
          dm.unread_from,
          (select count(*)::int from (
              select 1 from messages u
              where u.board_id = dm.board_id and u.re = dc.root and not u.deleted
                and ((u.author ->> 'principal' <> ${principal}::text
                      and u.n > coalesce(tr.read_through_n, 0))
                     or (dm.unread_from is not null and u.n >= dm.unread_from))
              limit 100
            ) c) as unread,
          r.last_reply_n as last_n, lm.text as last_text,
          exists (select 1 from message_files mf
                  where mf.board_id = dm.board_id and mf.n = r.last_reply_n) as last_files
        from direct_members dm
        join direct_conversations dc on dc.board_id = dm.board_id
        join boards b on b.id = dm.board_id
        join messages r on r.board_id = dm.board_id and r.n = dc.root
        left join messages lm on lm.board_id = dm.board_id and lm.n = r.last_reply_n
          and not lm.deleted
        left join thread_reads tr on tr.board_id = dm.board_id and tr.principal = dm.principal
          and tr.root = dc.root
        where dm.principal = ${principal}::text and ${where}
        order by dc.last_message_at desc, dm.board_id desc
        limit ${DIRECT_PAGE + 1}`,
  );
}

/** The views of these conversation rows, with every member, in one more query. */
async function viewsOf(db: Reader, rows: readonly ConversationRow[]) {
  if (rows.length === 0) return [];
  const members = await db.many<{
    boardId: string;
    principal: string;
    handle: string | null;
    name: string | null;
    disabledAt: number | null;
  }>(
    sql`select dm.board_id, dm.principal, p.handle, p.name, p.disabled_at
        from direct_members dm
        left join people p on p.handle = substr(dm.principal, 6)
        where dm.board_id = any(${rows.map((r) => r.boardId)}::uuid[])
        order by dm.added_at, dm.principal`,
  );
  return rows.map((row): DirectConversationView => ({
    key: row.key,
    members: members
      .filter((m) => m.boardId === row.boardId)
      .map((m) => {
        const handle = m.handle ?? m.principal.slice(m.principal.indexOf(":") + 1);
        return {
          principal: m.principal,
          handle,
          name: m.name ?? handle,
          // A person whose row is gone shows as deactivated too.
          disabled: m.handle === null || m.disabledAt !== null,
        };
      }),
    root: String(row.root),
    lastMessageAt: row.lastMessageAt,
    excerpt:
      row.lastText === null
        ? ""
        : plainText(row.lastText).replace(/\s+/g, " ").trim().slice(0, EXCERPT) ||
          (row.lastFiles ? "Shared a file" : ""),
    lastMessage: row.lastText === null || row.lastN === null ? null : String(row.lastN),
    unread: row.unread,
    muted: row.muted,
    closed: row.closedAt !== null && row.closedAt >= row.lastMessageAt,
  }));
}

/** One conversation the caller is in, by its key; null when there is none. */
async function conversationByKey(
  db: Reader,
  caller: Caller,
  key: string,
): Promise<DirectConversationView | null> {
  if (!DIRECT_KEY.test(key.toLowerCase())) return null;
  const rows = await conversationRows(db, caller.principal, sql`b.key = ${key.toLowerCase()}`);
  return (await viewsOf(db, rows))[0] ?? null;
}

/** The direct board for a key, gated: the caller must be a member (lib/caller.ts directGate). */
async function gatedBoard(db: Db, caller: Caller, key: string, lock: boolean) {
  const board = lock
    ? await lockBoard(db, key, { direct: true })
    : await findBoard(db, key, { direct: true });
  if (board.kind !== "direct") fail("board_not_found", `No board named ${key}.`);
  return { board, caller: await withAccess(db, board, caller, [DIRECT_CHANNEL]) };
}

function notFound(key: string): never {
  fail("board_not_found", `No direct message conversation ${key}.`);
}

/** A new message in a conversation: its time moves the conversation up every member's list. */
export async function touchConversation(w: BoardWrite): Promise<void> {
  if (w.board.kind !== "direct") return;
  await w.db.exec(
    sql`update direct_conversations set last_message_at = ${w.now}::bigint
        where board_id = ${w.board.id}::uuid`,
  );
}

/**
 * A post on a direct board: only a reply in the conversation, with no labels or title. The
 * hidden root can't be edited, deleted or reacted to.
 */
export function checkDirectPost(
  w: BoardWrite,
  input: { channel?: unknown; re?: unknown; title?: unknown; labels?: Record<string, string> },
): void {
  if (w.board.kind !== "direct") return;
  if (input.channel !== undefined || input.re === undefined) {
    fail("invalid_request", "A direct message is a reply in its conversation.");
  }
  if (input.title !== undefined) fail("invalid_request", "Direct messages have no title.");
  if (input.labels && Object.keys(input.labels).length > 0) {
    fail("invalid_request", "Direct messages have no labels.");
  }
}

/** Refuses a change to a direct board's hidden root, as if it did not exist. */
export async function refuseHiddenRoot(w: BoardWrite, n: number): Promise<void> {
  if (w.board.kind !== "direct") return;
  const conv = await w.db.maybe<{ root: number }>(
    sql`select root from direct_conversations where board_id = ${w.board.id}::uuid`,
  );
  if (!conv || conv.root === n) fail("message_not_found", `No message #${n}.`);
}

// ---------- the direct.* functions (src/direct.ts) ----------

/** The conversation with exactly these people (and the caller), or null. Never creates one. */
export async function findDirect(
  ctx: Ctx,
  a: { people: string[] },
): Promise<DirectConversationView | null> {
  const principals = await directPeople(ctx.db, ctx.caller, a.people, { start: false });
  const rows = await conversationRows(
    ctx.db,
    ctx.caller.principal,
    sql`dc.member_key = ${memberKey(principals)}`,
  );
  return (await viewsOf(ctx.db, rows))[0] ?? null;
}

/**
 * Starts the conversation with these people (and the caller), or finds the one they already
 * have, and posts `text` in it when given. A new conversation is a new direct board with its
 * members, its channel `dm` and its hidden root, made under an advisory lock on the member key,
 * so two starts at once make one. Starting a conversation you closed opens it again in your
 * sidebar. A text sent again with the same idempotency key posts once.
 */
export async function startDirect(
  ctx: WriteCtx,
  a: { people: string[]; text?: string | undefined; idempotencyKey?: string | undefined },
): Promise<DirectConversationView> {
  const principals = await directPeople(ctx.db, ctx.caller, a.people, { start: false });
  const key = memberKey(principals);
  const text = a.text ?? "";
  if (text.trim() !== "") check.text(text);
  const clientKey = check.idempotencyKey(a.idempotencyKey);
  await ctx.db.exec(sql`select pg_advisory_xact_lock(hashtext(${`direct:${key}`}))`);
  const existing = await ctx.db.maybe<{ boardId: string; root: number; boardKey: string }>(
    sql`select dc.board_id, dc.root, b.key as board_key from direct_conversations dc
        join boards b on b.id = dc.board_id where dc.member_key = ${key}`,
  );
  const now = Date.now();
  let boardKey: string;
  let root: number;
  let w: BoardWrite;
  if (existing) {
    boardKey = existing.boardKey;
    root = existing.root;
    const gated = await gatedBoard(ctx.db, ctx.caller, boardKey, true);
    w = new BoardWrite(ctx, gated.board, gated.caller);
    const reopened = await ctx.db.maybe<{ principal: string }>(
      sql`update direct_members set closed_at = null
          where board_id = ${existing.boardId}::uuid and principal = ${ctx.caller.principal}
            and closed_at is not null
          returning principal`,
    );
    if (reopened) await hintDirectMembers(ctx, gated.board, [ctx.caller.principal]);
  } else {
    // A deactivated person can't be messaged anew; a conversation they are in carries on.
    await directPeople(ctx.db, ctx.caller, a.people, { start: true });
    boardKey = newDirectKey();
    const board = await ctx.db.insert("boards", {
      name: boardKey,
      key: boardKey,
      kind: "direct",
      nextMessage: 1,
      nextSeq: 1,
      createdAt: now,
      createdBy: ctx.caller.actor,
    });
    for (const principal of principals) {
      await ctx.db.insert("direct_members", {
        boardId: board.id,
        principal,
        addedAt: now,
        closedAt: null,
        muted: false,
        unreadFrom: null,
      });
    }
    const gated = await gatedBoard(ctx.db, ctx.caller, boardKey, true);
    w = new BoardWrite(ctx, gated.board, gated.caller);
    await ensureChannel(w, DIRECT_CHANNEL);
    root = w.takeMessageNumber();
    await w.db.insert("messages", {
      boardId: board.id,
      n: root,
      channel: DIRECT_CHANNEL,
      re: null,
      replyTo: null,
      title: null,
      text: "",
      author: w.by,
      labels: [],
      reactions: [],
      mentions: [],
      createdAt: w.now,
      editedAt: null,
      deleted: false,
      deletedBy: null,
      revision: 1,
      version: w.peekSeq(),
      replyCount: 0,
      lastReplyN: null,
      lastPostN: root,
      lastActivityAt: w.now,
      isTask: false,
      replyActors: null,
      clientKey: null,
    });
    await w.event("direct.started", {
      subject: root,
      channel: DIRECT_CHANNEL,
      payload: { members: principals },
    });
    await w.db.insert("direct_conversations", {
      boardId: board.id,
      memberKey: key,
      root,
      createdBy: ctx.caller.actor,
      createdAt: now,
      lastMessageAt: now,
    });
  }
  if (text.trim() !== "") {
    // The key is checked on the conversation's own board, once it is found or made.
    const hash = requestHash("direct.start", { people: key, text });
    if (!(await checkIdempotency(w, clientKey, hash))) {
      const posted = await postMessage(w, { re: root, text, clientKey });
      await touchConversation(w);
      await storeIdempotency(w, clientKey, hash, { message: String(posted.message.n) });
    }
  }
  await w.commit();
  const view = await conversationByKey(ctx.db, ctx.caller, boardKey);
  if (!view) throw new Error("A started conversation has no view.");
  return view;
}

/**
 * The caller's conversations, newest activity first, a page at a time. A conversation with no
 * live message is listed only for the person who started it, as in Slack: adding a file on New
 * message starts it before anything is sent, and the others see it once a message arrives.
 */
export async function directList(
  ctx: Ctx,
  a: { cursor?: string | undefined },
): Promise<z.infer<typeof directListV>> {
  const principal = ctx.caller.principal;
  let where = sql`(r.reply_count > 0 or split_part(dc.created_by, '+', 1) = ${principal}::text)`;
  if (a.cursor !== undefined && a.cursor !== "") {
    const match = /^(\d{1,16})\.([0-9a-f-]{36})$/.exec(a.cursor);
    if (!match) fail("invalid_cursor", "The cursor is not one we issued.");
    where = sql`${where}
      and (dc.last_message_at, dm.board_id) < (${Number(match[1])}::bigint, ${match[2]!}::uuid)`;
  }
  const rows = await conversationRows(ctx.db, principal, where);
  const page = rows.slice(0, DIRECT_PAGE);
  const last = page.at(-1);
  return {
    conversations: await viewsOf(ctx.db, page),
    next: rows.length > DIRECT_PAGE && last ? `${last.lastMessageAt}.${last.boardId}` : null,
  };
}

/** One conversation the caller is in, or board_not_found. */
export async function directInfo(ctx: Ctx, a: { key: string }): Promise<DirectConversationView> {
  return (await conversationByKey(ctx.db, ctx.caller, a.key)) ?? notFound(a.key);
}

/** Changes the caller's own row of a conversation, and tells the caller's tabs. */
async function patchMember(
  ctx: WriteCtx,
  key: string,
  set: SqlQuery,
): Promise<{ board: Board; caller: Caller }> {
  const gated = await gatedBoard(ctx.db, ctx.caller, key, false);
  await ctx.db.exec(
    sql`update direct_members set ${set}
        where board_id = ${gated.board.id}::uuid and principal = ${ctx.caller.principal}`,
  );
  await hintDirectMembers(ctx, gated.board, [ctx.caller.principal]);
  return gated;
}

/** Hides the conversation from the caller's sidebar until a newer message. */
export async function closeDirect(ctx: WriteCtx, a: { key: string }): Promise<null> {
  await patchMember(ctx, a.key, sql`closed_at = ${Date.now()}::bigint`);
  return null;
}

/** Mute: no unread count for the caller. It still turns bold. */
export async function muteDirect(ctx: WriteCtx, a: { key: string; muted: boolean }): Promise<null> {
  await patchMember(ctx, a.key, sql`muted = ${a.muted}`);
  return null;
}

/**
 * Mark unread: the conversation is unread for the caller from this message on, until they read
 * it again. Moves their thread mark back to just before it too, so the New line shows there.
 */
export async function markDirectUnread(
  ctx: WriteCtx,
  a: { key: string; from: string | number },
): Promise<null> {
  const from = check.messageNumber(a.from);
  const gated = await gatedBoard(ctx.db, ctx.caller, a.key, false);
  const conv = await ctx.db.one<{ root: number }>(
    sql`select root from direct_conversations where board_id = ${gated.board.id}::uuid`,
  );
  const message = await ctx.db.maybe<Pick<Message, "n" | "re">>(
    sql`select n, re from messages where board_id = ${gated.board.id}::uuid and n = ${from}`,
  );
  if (!message || message.re !== conv.root) fail("message_not_found", `No message #${from}.`);
  const now = Date.now();
  await ctx.db.exec(
    sql`update direct_members set unread_from = ${from}::bigint, closed_at = null
        where board_id = ${gated.board.id}::uuid and principal = ${ctx.caller.principal}`,
  );
  await setThreadRead(ctx.db, {
    boardId: gated.board.id,
    principal: ctx.caller.principal,
    root: conv.root,
    through: from - 1,
    force: true,
    now,
  });
  ctx.changed(boardTopic(gated.board.key));
  await hintDirectMembers(ctx, gated.board, [ctx.caller.principal]);
  return null;
}

/**
 * A thread mark moved in a conversation (lib/ops.ts markThreadRead): reading forward clears its
 * Mark unread, and either way the caller's own channel gets a hint, so their sidebar on any board
 * shows the new count.
 */
export async function afterDirectRead(
  ctx: Pick<WriteCtx, "db" | "after"> & { caller: Caller },
  board: Pick<Board, "id" | "key">,
  forward: boolean,
): Promise<void> {
  const boardId = board.id;
  if (forward) {
    await ctx.db.exec(
      sql`update direct_members set unread_from = null
          where board_id = ${boardId}::uuid and principal = ${ctx.caller.principal}
            and unread_from is not null`,
    );
  }
  await hintDirectMembers(ctx, board, [ctx.caller.principal]);
}

/** "Maya is typing…": a hint on the conversation's own live channel. No storage. */
export async function directTyping(
  ctx: Ctx & { after: (task: () => Promise<unknown>) => void },
  a: { key: string },
  publish: ((channel: string, hint: LiveHint) => Promise<void>) | undefined,
): Promise<null> {
  const gated = await gatedBoard(ctx.db, ctx.caller, a.key, false);
  if (publish) {
    const channel = boardTopic(gated.board.key);
    const hint: LiveHint = { kind: "typing", board: gated.board.key, by: ctx.caller.actor };
    ctx.after(() => publish(channel, hint));
  }
  return null;
}

/** The ids of the caller's direct boards, for search (lib/search.ts). */
export async function directBoardsOf(db: Reader, caller: Caller): Promise<Board[]> {
  if (caller.viewer !== true || caller.kind !== "person" || caller.profile !== null) return [];
  return await db.many<Board>(
    sql`select b.* from direct_members dm join boards b on b.id = dm.board_id
        where dm.principal = ${caller.principal} and b.kind = 'direct'
        order by b.id limit 1000`,
  );
}
