// Reads for the viewer and the HTTP API (docs/plans/board/03-model.md#reading).
// Unreadable channels never appear in results.
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { GenericDatabaseReader, PaginationOptions, PaginationResult } from "convex/server";
import type { Infer } from "convex/values";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { openTo } from "./access";
import {
  cursorFor,
  findTask,
  liveClaim,
  messageView,
  type MessageView,
  type NeedCache,
  parseCursor,
  readableNeeds,
  redactNeeds,
  type TaskState,
  taskView,
} from "./board";
import { can, type Caller } from "./caller";
import { channelRow } from "./channels";
import { kindOf, visibilityOf } from "./members";
import type { sidebarChannelV } from "./validators";
import { channelReadsFor, isUnread, threadMarks, threadRead, unreadSince } from "./readState";
import { fail } from "./errors";
import * as check from "./validate";

type Reader = GenericDatabaseReader<DataModel>;
type Board = Doc<"boards">;

const OPEN: TaskState[] = ["waiting", "ready", "claimed", "blocked"];
const ALL: TaskState[] = [...OPEN, "completed", "failed", "canceled"];

/** "user:toan+claude" -> "claude"; "user:toan" -> "toan"; "service:ci" -> "ci". */
function shortName(actor: string): string {
  const [principal, profile] = actor.split("+", 2) as [string, string | undefined];
  return (
    profile ?? (principal.includes(":") ? principal.slice(principal.indexOf(":") + 1) : principal)
  );
}

/** Longest text plainText parses: a message's limit. Longer input is cut first. */
const PLAIN_INPUT = 10_000;
/** A title comes from the start of a message, so only this much is parsed for one. */
const TITLE_INPUT = 2_000;

const BLOCKS = new Set(["root", "blockquote", "list", "listItem", "table", "tableRow"]);

/** The text of a Markdown tree: words only, blocks on their own lines. */
function treeText(node: Nodes): string {
  switch (node.type) {
    case "text":
      // Without the GFM extension, ~~strike~~ arrives as text.
      return node.value.replace(/~~(?=\S)([^~]*?\S)~~/g, "$1");
    case "inlineCode":
    case "code":
    case "html":
      return node.value;
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "break":
      return "\n";
    case "definition":
    case "thematicBreak":
      return "";
  }
  if (!("children" in node)) return "";
  const parts = (node.children as Nodes[]).map(treeText);
  return BLOCKS.has(node.type) ? parts.filter((p) => p.length > 0).join("\n") : parts.join("");
}

/**
 * A message as plain text: Markdown marks, links, list and quote markers and escaping
 * backslashes are gone, and mention tokens read as names: "@[user:toan]" -> "@toan".
 */
export function plainText(text: string, limit = PLAIN_INPUT): string {
  const plain = treeText(fromMarkdown(text.slice(0, limit)));
  return plain.replace(/@\[([^\]\s]{1,120})\]/g, (_m, actor: string) => `@${shortName(actor)}`);
}

/** A message's title: its first non-empty line as plain text, at most 120 characters. */
export function titleOf(text: string): string {
  const line =
    plainText(text, TITLE_INPUT)
      .split("\n")
      .find((l) => l.trim().length > 0)
      ?.trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/** A message as this caller sees it: task needs they cannot read are left out. */
export async function viewOf(
  db: Reader,
  board: Board,
  m: Doc<"messages">,
  now: number,
  caller: Caller,
  cache?: NeedCache,
): Promise<MessageView> {
  const view = messageView(board, m, m.isTask ? await findTask(db, board, m.n) : null, now);
  return await redactNeeds(db, board, caller, view, cache);
}

async function messageByN(db: Reader, board: Board, n: number): Promise<Doc<"messages"> | null> {
  return await db
    .query("messages")
    .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", n))
    .unique();
}

export const messageOrNull = messageByN;

export async function summaryOf(
  db: Reader,
  board: Board,
  root: Doc<"messages">,
  now: number,
  caller: Caller,
) {
  const last = root.lastReplyN === null ? null : await messageByN(db, board, root.lastReplyN);
  return {
    root: await viewOf(db, board, root, now, caller),
    replies: root.replyCount,
    last: last ? await viewOf(db, board, last, now, caller) : null,
    lastActivityAt: root.lastActivityAt,
  };
}

/** May this caller act as the task's owner? (docs/plans/board/04-tasks.md#who-may-act) */
export function ownerOf(caller: Caller, task: Doc<"tasks">): boolean {
  if (can(caller, task.channel, "manage")) return true;
  if (task.owner !== caller.principal) return false;
  if (caller.profile !== null && caller.actor !== task.createdBy) return false;
  return can(caller, task.channel, "post") || can(caller, task.channel, "label");
}

function labelsMatch(view: MessageView, labels: Record<string, string>): boolean {
  return Object.entries(labels).every(([key, value]) => {
    const actual = view.labels[key];
    return value.split("|").includes(actual ?? "\u0000");
  });
}

function effectiveState(task: Doc<"tasks">, now: number): TaskState {
  return task.state === "claimed" && !liveClaim(task, now) ? "ready" : task.state;
}

// ---------- channels ----------

export async function listChannels(db: Reader, board: Board, caller: Caller) {
  const rows = await db
    .query("channels")
    .withIndex("by_board_path", (q) => q.eq("boardId", board._id))
    .take(1000);
  return rows.filter((c) => can(caller, c.path, "read")).map(channelRow);
}

// ---------- threads ----------

export interface ThreadFilters {
  channel?: string;
  labels?: Record<string, string>;
  state?: string;
  by?: string;
  text?: string;
  before?: number;
  limit?: number;
}

export async function listThreads(
  db: Reader,
  board: Board,
  caller: Caller,
  f: ThreadFilters,
  now: number,
) {
  const scope = check.channelScope(f.channel);
  const limit = check.pageSize(f.limit);
  const labels = f.labels ?? {};
  const states = f.state === "open" ? OPEN : f.state ? [f.state] : null;
  const needle = f.text?.toLowerCase();
  const base =
    scope && !scope.subtree
      ? db.query("messages").withIndex("by_board_channel_re_activity", (q) => {
          const r = q.eq("boardId", board._id).eq("channel", scope.path).eq("re", null);
          return f.before === undefined ? r : r.lt("lastActivityAt", f.before);
        })
      : db.query("messages").withIndex("by_board_re_activity", (q) => {
          const r = q.eq("boardId", board._id).eq("re", null);
          return f.before === undefined ? r : r.lt("lastActivityAt", f.before);
        });
  const threads = [];
  let scanned = 0;
  for await (const root of base.order("desc")) {
    if (++scanned > 2000 || threads.length >= limit) break;
    if (!check.inScope(root.channel, scope) || !can(caller, root.channel, "read")) continue;
    if (f.by && root.author.actor !== f.by) continue;
    if (needle && !root.text.toLowerCase().includes(needle)) continue;
    const summary = await summaryOf(db, board, root, now, caller);
    if (!labelsMatch(summary.root, labels)) continue;
    if (states && (!summary.root.task || !states.includes(summary.root.task.state))) continue;
    threads.push(summary);
  }
  const lastThread = threads.at(-1);
  return {
    threads,
    older: threads.length >= limit && lastThread ? lastThread.lastActivityAt : null,
    cursor: cursorFor(board),
  };
}

/** Most replies a thread read returns: the newest ones. */
export const THREAD_REPLIES = 1000;

export async function getThread(db: Reader, board: Board, caller: Caller, n: number, now: number) {
  const found = await messageByN(db, board, n);
  if (!found) return null;
  const root = found.re === null ? found : await messageByN(db, board, found.re);
  if (!root || !can(caller, root.channel, "read")) return null;
  // The newest replies, so a reply just posted always shows; then oldest first.
  const newest = await db
    .query("messages")
    .withIndex("by_board_re_n", (q) => q.eq("boardId", board._id).eq("re", root.n))
    .order("desc")
    .take(THREAD_REPLIES + 1);
  const truncated = newest.length > THREAD_REPLIES;
  const replies = newest.slice(0, THREAD_REPLIES).reverse();
  const mark = await threadRead(db, board._id, caller.principal, root.n);
  const cache: NeedCache = new Map();
  const task = root.isTask ? await findTask(db, board, root.n) : null;
  const ref = async (k: number) => {
    const t = await findTask(db, board, k);
    const m = await messageByN(db, board, k);
    if (!t || !m || !can(caller, m.channel, "read")) return null;
    return {
      id: String(k),
      title: titleOf(m.text) || `#${k}`,
      state: effectiveState(t, now),
      channel: m.channel,
    };
  };
  const needs = task ? (await Promise.all(task.needs.map(ref))).filter((x) => x !== null) : [];
  const dependentEdges = task
    ? await db
        .query("taskNeeds")
        .withIndex("by_need", (q) => q.eq("boardId", board._id).eq("need", root.n))
        .take(100)
    : [];
  const dependents = (await Promise.all(dependentEdges.map((e) => ref(e.task)))).filter(
    (x) => x !== null,
  );
  return {
    root: await viewOf(db, board, root, now, caller, cache),
    replies: await Promise.all(replies.map((r) => viewOf(db, board, r, now, caller, cache))),
    needs,
    dependents,
    rights: {
      post: can(caller, root.channel, "post"),
      react: can(caller, root.channel, "react"),
      label: can(caller, root.channel, "label"),
      manage: can(caller, root.channel, "manage"),
      owner: task ? ownerOf(caller, task) : false,
    },
    cursor: cursorFor(board),
    /** Your thread mark: the newest message here you have read, or null when you have none. */
    readThrough: mark?.readThroughN ?? null,
    /** Older replies exist beyond the ones returned. */
    ...(truncated ? { truncated: true as const } : {}),
  };
}

// ---------- tasks ----------

export interface TaskFilters {
  state?: string;
  channel?: string;
  labels?: Record<string, string>;
  for?: string;
  owner?: string;
  claimedBy?: string;
  limit?: number;
}

async function tasksInState(db: Reader, board: Board, state: TaskState) {
  return await db
    .query("tasks")
    .withIndex("by_board_state", (q) => q.eq("boardId", board._id).eq("state", state))
    .take(1000);
}

export async function listTasks(
  db: Reader,
  board: Board,
  caller: Caller,
  f: TaskFilters,
  now: number,
) {
  const scope = check.channelScope(f.channel);
  const limit = check.pageSize(f.limit);
  const wanted =
    f.state === undefined || f.state === "open"
      ? OPEN
      : f.state === "all"
        ? ALL
        : [f.state as TaskState];
  if (!wanted.every((s) => ALL.includes(s))) {
    return { tasks: [], cursor: cursorFor(board) };
  }
  const stored = new Set<TaskState>(wanted);
  if (wanted.includes("ready")) stored.add("claimed");
  const rows: Doc<"tasks">[] = [];
  for (const s of stored) rows.push(...(await tasksInState(db, board, s)));
  const picked = rows
    .filter((t) => wanted.includes(effectiveState(t, now)))
    .filter((t) => check.inScope(t.channel, scope) && can(caller, t.channel, "read"))
    .filter((t) => (f.for ? t.assignee === f.for : true))
    .filter((t) => (f.owner ? t.owner === f.owner : true))
    .filter((t) => (f.claimedBy ? liveClaim(t, now) && t.claim?.actor === f.claimedBy : true))
    .sort((a, b) => a.n - b.n);
  const tasks = [];
  for (const t of picked) {
    if (tasks.length >= limit) break;
    const root = await messageByN(db, board, t.n);
    if (!root) continue;
    const summary = await summaryOf(db, board, root, now, caller);
    if (f.labels && !labelsMatch(summary.root, f.labels)) continue;
    tasks.push(summary);
  }
  return { tasks, cursor: cursorFor(board) };
}

export async function taskCounts(db: Reader, board: Board, caller: Caller, now: number) {
  const counts: Record<string, number> = { open: 0, all: 0 };
  for (const s of ALL) counts[s] = 0;
  for (const s of ALL) {
    for (const t of await tasksInState(db, board, s)) {
      if (!can(caller, t.channel, "read")) continue;
      const e = effectiveState(t, now);
      counts[e] = (counts[e] ?? 0) + 1;
      counts.all = (counts.all ?? 0) + 1;
      if (OPEN.includes(e)) counts.open = (counts.open ?? 0) + 1;
    }
  }
  return counts;
}

// ---------- events ----------

/** An event as the caller may see it: no token hash, and no needs they cannot read. */
async function publicEvent(
  db: Reader,
  board: Board,
  caller: Caller,
  e: Doc<"events">,
  cache: NeedCache,
) {
  const { tokenSha256: _hidden, ...payload } = (e.payload ?? {}) as Record<string, unknown>;
  if (Array.isArray(payload.needs)) {
    payload.needs = await readableNeeds(db, board, caller, payload.needs.map(String), cache);
  }
  return {
    seq: e.seq,
    type: e.type,
    at: e.at,
    by: e.by,
    subject: e.subject === null ? null : String(e.subject),
    channel: e.channel,
    payload,
    cause: e.cause,
  };
}

export async function activity(
  db: Reader,
  board: Board,
  caller: Caller,
  f: { before?: number; limit?: number; all?: boolean; kind?: string; channel?: string },
  now: number,
) {
  const limit = check.pageSize(f.limit);
  const scope = check.channelScope(f.channel);
  const rows = [];
  const cache = new Map<number, Doc<"messages"> | null>();
  const needCache: NeedCache = new Map();
  let scanned = 0;
  let lastSeq: number | null = null;
  for await (const e of db
    .query("events")
    .withIndex("by_board_seq", (q) =>
      f.before === undefined
        ? q.eq("boardId", board._id)
        : q.eq("boardId", board._id).lt("seq", f.before),
    )
    .order("desc")) {
    if (++scanned > 1000 || rows.length >= limit) break;
    lastSeq = e.seq;
    if (!f.all && e.type === "task.renewed") continue;
    if (e.channel !== null && (!can(caller, e.channel, "read") || !check.inScope(e.channel, scope)))
      continue;
    if (e.channel === null && scope) continue;
    if (f.kind === "messages" && !e.type.startsWith("message.") && !e.type.startsWith("reaction."))
      continue;
    if (f.kind === "tasks" && !e.type.startsWith("task.")) continue;
    let message = null;
    if (e.subject !== null) {
      if (!cache.has(e.subject)) cache.set(e.subject, await messageByN(db, board, e.subject));
      const m = cache.get(e.subject);
      if (m) {
        const task = m.isTask ? await findTask(db, board, m.n) : null;
        message = await redactNeeds(
          db,
          board,
          caller,
          {
            id: String(m.n),
            re: m.re === null ? null : String(m.re),
            title: titleOf(m.text),
            excerpt: m.text.slice(0, 280),
            deleted: m.deleted,
            ...(task ? { task: taskView(task, now) } : {}),
          },
          needCache,
        );
      }
    }
    rows.push({ event: await publicEvent(db, board, caller, e, needCache), message });
  }
  return { rows, older: rows.length >= limit ? lastSeq : null, cursor: cursorFor(board) };
}

/** Events after a cursor, oldest first, for wait and the event feed. */
export async function eventsAfter(
  db: Reader,
  board: Board,
  caller: Caller,
  f: {
    after?: string;
    limit?: number;
    all?: boolean;
    channel?: string;
    types?: string[];
    subject?: number;
  },
) {
  const after = parseCursor(board, f.after);
  const limit = check.pageSize(f.limit);
  const scope = check.channelScope(f.channel);
  const events = [];
  const needCache: NeedCache = new Map();
  let seq = after;
  const rows = await db
    .query("events")
    .withIndex("by_board_seq", (q) => q.eq("boardId", board._id).gt("seq", after))
    .take(limit * 4);
  for (const e of rows) {
    if (events.length >= limit) break;
    seq = e.seq;
    if (!f.all && e.type === "task.renewed") continue;
    if (e.channel !== null && (!can(caller, e.channel, "read") || !check.inScope(e.channel, scope)))
      continue;
    if (e.channel === null && scope) continue;
    if (
      f.types &&
      f.types.length > 0 &&
      !f.types.some((t) => (t.endsWith(".*") ? e.type.startsWith(t.slice(0, -1)) : e.type === t))
    )
      continue;
    if (f.subject !== undefined && e.subject !== f.subject) continue;
    events.push(await publicEvent(db, board, caller, e, needCache));
  }
  return { events, cursor: `${board.key}:${seq}` };
}

// ---------- inbox ----------

/** Blocked tasks that wait on the caller: their own, and service-owned ones for owners. */
async function needsYouTasks(db: Reader, board: Board, caller: Caller): Promise<Doc<"tasks">[]> {
  const blocked = await db
    .query("tasks")
    .withIndex("by_board_owner_state", (q) =>
      q.eq("boardId", board._id).eq("owner", caller.principal).eq("state", "blocked"),
    )
    .take(100);
  if (caller.role === "owner") {
    const all = await tasksInState(db, board, "blocked");
    blocked.push(...all.filter((t) => t.owner.startsWith("service:")));
  }
  return blocked.filter((t) => can(caller, t.channel, "read")).sort((a, b) => a.n - b.n);
}

/** Most mention threads the inbox lists. */
const INBOX_MENTION_THREADS = 30;

/**
 * The caller's newest mention per thread, newest first, from their last 200 mention rows on
 * this board, and a check for whether one is unread. A mention is read once the thread's mark
 * (or, for a mention in a new thread, the channel's mark) reaches it; with no mark, only
 * mentions after unreadSince (read state's release or when you joined) are unread. Your own
 * mentions are never unread.
 */
async function mentionThreads(db: Reader, board: Board, caller: Caller) {
  const rows = await db
    .query("mentions")
    .withIndex("by_principal_board_at", (q) =>
      q.eq("principal", caller.principal).eq("boardId", board._id),
    )
    .order("desc")
    .take(200);
  const seen = new Set<number>();
  const newest: Doc<"mentions">[] = [];
  for (const row of rows) {
    if (seen.has(row.root)) continue;
    seen.add(row.root);
    newest.push(row);
  }
  const threadMark = threadMarks(db, board._id, caller.principal);
  const channelMarks = await channelReadsFor(db, board._id, caller.principal);
  const unread = async (row: Doc<"mentions">): Promise<boolean> => {
    if (row.by === caller.actor) return false;
    const marks: number[] = [];
    const thread = await threadMark(row.root);
    if (thread !== null) marks.push(thread);
    const channel =
      row.n === row.root && row.channel !== undefined ? channelMarks.get(row.channel) : undefined;
    if (channel !== undefined) marks.push(channel);
    return marks.length === 0 ? row.at > unreadSince(caller.since) : row.n > Math.max(...marks);
  };
  return { rows: newest, unread };
}

/** Is the thread under this root unread for the caller? */
async function threadUnread(
  mark: (root: number) => Promise<number | null>,
  root: Doc<"messages">,
  caller: Caller,
): Promise<boolean> {
  return isUnread(root.lastPostN, root.lastActivityAt, await mark(root.n), caller.since);
}

export async function inbox(db: Reader, board: Board, caller: Caller, now: number) {
  const threadMark = threadMarks(db, board._id, caller.principal);
  const unreadRoots = new Set<number>();
  const toItem = async (n: number) => {
    const m = await messageByN(db, board, n);
    if (!m || !can(caller, m.channel, "read")) return null;
    const unread = await threadUnread(threadMark, m, caller);
    if (unread) unreadRoots.add(m.n);
    return { ...(await summaryOf(db, board, m, now, caller)), unread };
  };

  const needsYou = (
    await Promise.all((await needsYouTasks(db, board, caller)).map((t) => toItem(t.n)))
  ).filter((x) => x !== null);

  const mentions = [];
  const mentioned = await mentionThreads(db, board, caller);
  for (const row of mentioned.rows) {
    if (mentions.length >= INBOX_MENTION_THREADS) break;
    const root = await messageByN(db, board, row.root);
    if (!root || !can(caller, root.channel, "read")) continue;
    const source = row.n === row.root ? root : await messageByN(db, board, row.n);
    const unread = await mentioned.unread(row);
    if (unread) unreadRoots.add(row.root);
    mentions.push({
      thread: await summaryOf(db, board, root, now, caller),
      message: String(row.n),
      by: row.by,
      at: row.at,
      unread,
      excerpt: source ? plainText(source.text).slice(0, 280) : "",
      messageId: String(row.n),
    });
  }

  const assignedRows: Doc<"tasks">[] = [];
  for (const state of OPEN) {
    assignedRows.push(
      ...(await db
        .query("tasks")
        .withIndex("by_board_assignee", (q) =>
          q.eq("boardId", board._id).eq("assigneePrincipal", caller.principal).eq("state", state),
        )
        .take(100)),
    );
  }
  const assigned = (
    await Promise.all(assignedRows.sort((a, b) => a.n - b.n).map((t) => toItem(t.n)))
  ).filter((x) => x !== null);
  return { needsYou, mentions, assigned, cursor: cursorFor(board), unreadCount: unreadRoots.size };
}

/**
 * The roots of the threads the inbox lists (needs you, mentions, assigned), for "Mark all
 * read". It reads only the task and mention index rows that name them, and the root of a
 * mention row from before mention rows kept their channel; no summaries, so it stays light
 * enough to run inside the mark mutation.
 */
export async function inboxRoots(
  db: Reader,
  boardId: Id<"boards">,
  caller: Caller,
): Promise<number[]> {
  const roots = new Set<number>();
  const blocked = await db
    .query("tasks")
    .withIndex("by_board_owner_state", (q) =>
      q.eq("boardId", boardId).eq("owner", caller.principal).eq("state", "blocked"),
    )
    .take(100);
  if (caller.role === "owner") {
    const all = await db
      .query("tasks")
      .withIndex("by_board_state", (q) => q.eq("boardId", boardId).eq("state", "blocked"))
      .take(1000);
    blocked.push(...all.filter((t) => t.owner.startsWith("service:")));
  }
  for (const t of blocked) if (can(caller, t.channel, "read")) roots.add(t.n);
  for (const state of OPEN) {
    const assigned = await db
      .query("tasks")
      .withIndex("by_board_assignee", (q) =>
        q.eq("boardId", boardId).eq("assigneePrincipal", caller.principal).eq("state", state),
      )
      .take(100);
    for (const t of assigned) if (can(caller, t.channel, "read")) roots.add(t.n);
  }
  const rows = await db
    .query("mentions")
    .withIndex("by_principal_board_at", (q) =>
      q.eq("principal", caller.principal).eq("boardId", boardId),
    )
    .order("desc")
    .take(200);
  const seen = new Set<number>();
  let listed = 0;
  for (const row of rows) {
    if (listed >= INBOX_MENTION_THREADS) break;
    if (seen.has(row.root)) continue;
    seen.add(row.root);
    const channel =
      row.channel ??
      (
        await db
          .query("messages")
          .withIndex("by_board_n", (q) => q.eq("boardId", boardId).eq("n", row.root))
          .unique()
      )?.channel;
    if (channel === undefined || !can(caller, channel, "read")) continue;
    listed++;
    roots.add(row.root);
  }
  return [...roots];
}

// ---------- the viewer's channel timeline, sidebar and pickers ----------

/** One root in a channel timeline, with its thread summary. */
async function timelineItem(
  db: Reader,
  board: Board,
  m: Doc<"messages">,
  now: number,
  caller: Caller,
  cache: NeedCache,
) {
  let replyActors = m.replyActors;
  if (replyActors === undefined) {
    // Roots from before replyActors existed: the last reply's author, read once.
    const last = m.lastReplyN === null ? null : await messageByN(db, board, m.lastReplyN);
    replyActors = last && !last.deleted ? [last.author.actor] : [];
  }
  return {
    ...(await viewOf(db, board, m, now, caller, cache)),
    thread: {
      replies: m.replyCount,
      lastReplyAt: m.replyCount > 0 ? m.lastActivityAt : null,
      replyActors,
    },
  };
}

/** A channel's roots, newest first, one page at a time. Empty when the channel is unreadable. */
export async function channelMessages(
  db: Reader,
  board: Board,
  caller: Caller,
  channel: string,
  paginationOpts: PaginationOptions,
  now: number,
) {
  const path = check.channelPath(channel);
  if (!can(caller, path, "read")) {
    return { page: [], isDone: true, continueCursor: "" };
  }
  const cache: NeedCache = new Map();
  const result: PaginationResult<Doc<"messages">> = await db
    .query("messages")
    .withIndex("by_board_channel_re_n", (q) =>
      q.eq("boardId", board._id).eq("channel", path).eq("re", null),
    )
    .order("desc")
    .paginate(paginationOpts);
  return {
    ...result,
    page: await Promise.all(result.page.map((m) => timelineItem(db, board, m, now, caller, cache))),
  };
}

/**
 * Everything the sidebar shows, in one query. Channels are the ones you are in: every
 * everyone channel you can read, and the members-only channels you are a member of.
 */
export async function sidebar(db: Reader, board: Board, caller: Caller, now: number) {
  const rows = await db
    .query("channels")
    .withIndex("by_board_path", (q) => q.eq("boardId", board._id))
    .take(1000);
  const marks = await channelReadsFor(db, board._id, caller.principal);
  const joined = new Set(
    (
      await db
        .query("channelMembers")
        .withIndex("by_principal_board_channel", (q) =>
          q.eq("principal", caller.principal).eq("boardId", board._id),
        )
        .take(5000)
    ).map((m) => m.channel),
  );
  // Typed by the validator, whose new fields are optional so the web app can build rows.
  // No per-channel counters (threadCount, lastActivityAt): every reply changes them, and the
  // sidebar would then change for everyone on every reply. Channels are read in parallel.
  const shown = rows.filter(
    (c) => can(caller, c.path, "read") && (kindOf(c) !== "members" || joined.has(c.path)),
  );
  const channels: Infer<typeof sidebarChannelV>[] = await Promise.all(
    shown.map(async (c) => {
      const mark = marks.get(c.path) ?? null;
      const [newest, mentionRows] = await Promise.all([
        db
          .query("messages")
          .withIndex("by_board_channel_re_n", (q) =>
            q.eq("boardId", board._id).eq("channel", c.path).eq("re", null),
          )
          .order("desc")
          .take(10),
        db
          .query("mentions")
          .withIndex("by_principal_board_channel_n", (q) => {
            const here = q
              .eq("principal", caller.principal)
              .eq("boardId", board._id)
              .eq("channel", c.path);
            return mark === null ? here : here.gt("n", mark);
          })
          .take(100),
      ]);
      const last = newest.find((m) => !m.deleted) ?? null;
      const unread =
        last !== null &&
        last.author.actor !== caller.actor &&
        isUnread(last.n, last.createdAt, mark, caller.since);
      const mentions = mentionRows.filter(
        (r) =>
          r.n === r.root &&
          r.by !== caller.actor &&
          (mark !== null || r.at > unreadSince(caller.since)),
      ).length;
      return {
        path: c.path,
        unread,
        mentions,
        readThroughN: mark,
        lastRootN: last?.n ?? null,
        kind: kindOf(c),
        visibility: visibilityOf(c),
        openTo: openTo(caller.access!, c.path),
      };
    }),
  );

  const openTasks = { waiting: 0, ready: 0, claimed: 0, blocked: 0, open: 0 };
  for (const state of OPEN) {
    for (const t of await tasksInState(db, board, state)) {
      if (!can(caller, t.channel, "read")) continue;
      const e = effectiveState(t, now);
      if (e === "waiting" || e === "ready" || e === "claimed" || e === "blocked") openTasks[e]++;
      openTasks.open++;
    }
  }

  // The same threads the inbox lists, so the badge matches the list.
  let unreadMentions = 0;
  let listed = 0;
  const mentioned = await mentionThreads(db, board, caller);
  for (const row of mentioned.rows) {
    if (listed >= INBOX_MENTION_THREADS) break;
    const channel = row.channel ?? (await messageByN(db, board, row.root))?.channel;
    if (channel === undefined || !can(caller, channel, "read")) continue;
    listed++;
    if (await mentioned.unread(row)) unreadMentions++;
  }

  return {
    channels,
    openTasks,
    needsYou: (await needsYouTasks(db, board, caller)).length,
    unreadMentions,
  };
}

/** Most people mentionables lists. Past this it fails rather than leave people out. */
export const MENTIONABLE_PEOPLE = 2000;
/** Most agent profiles, and most services, it lists (by handle). */
export const MENTIONABLE_ACTORS = 1000;

const byName = (a: { name: string; actor: string }, b: { name: string; actor: string }) => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  return a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0;
};

/**
 * People, agents and services to mention and pick: every person who may sign in, then agent
 * profiles, then services, each sorted by name, so the order never moves. No emails, and no
 * activity times (they change every minute, and the list would be sent again each time).
 */
export async function mentionables(db: Reader) {
  const people = await db.query("people").take(MENTIONABLE_PEOPLE + 1);
  if (people.length > MENTIONABLE_PEOPLE) {
    fail("too_large", `The board has more than ${MENTIONABLE_PEOPLE} people to list.`);
  }
  const byHandle = new Map(people.map((p) => [p.handle, p]));
  const persons = people
    .filter((p) => p.disabledAt === undefined)
    .map((p) => ({
      actor: `user:${p.handle}`,
      principal: `user:${p.handle}`,
      profile: null,
      handle: p.handle,
      kind: "person" as const,
      name: p.name,
    }))
    .sort(byName);
  const [agentRows, serviceRows] = await Promise.all([
    db
      .query("actors")
      .withIndex("by_kind_handle", (q) => q.eq("kind", "agent"))
      .take(MENTIONABLE_ACTORS),
    db
      .query("actors")
      .withIndex("by_kind_handle", (q) => q.eq("kind", "service"))
      .take(MENTIONABLE_ACTORS),
  ]);
  const row = (a: Doc<"actors">) => {
    let owner: string;
    if (a.principal.startsWith("user:")) {
      const person = byHandle.get(a.principal.slice("user:".length));
      if (!person || person.disabledAt !== undefined) return null;
      owner = person.name;
    } else {
      owner = a.principal.slice(a.principal.indexOf(":") + 1);
    }
    return {
      actor: a.actor,
      principal: a.principal,
      profile: a.profile,
      handle: a.handle,
      kind: a.kind,
      name: a.profile ? `${a.profile} via ${owner}` : owner,
    };
  };
  const listed = (rows: Doc<"actors">[]) =>
    rows
      .map(row)
      .filter((x) => x !== null)
      .sort(byName);
  return [...persons, ...listed(agentRows), ...listed(serviceRows)];
}
