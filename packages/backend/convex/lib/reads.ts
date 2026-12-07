// Reads for the viewer and the HTTP API (docs/plans/board/03-model.md#reading).
// Unreadable channels never appear in results.
import type { GenericDatabaseReader, PaginationOptions, PaginationResult } from "convex/server";

import type { DataModel, Doc } from "../_generated/dataModel";
import {
  cursorFor,
  findTask,
  liveClaim,
  messageView,
  type MessageView,
  parseCursor,
  type TaskState,
  taskView,
} from "./board";
import { can, type Caller } from "./caller";
import { channelReadsFor, isUnread, READS_EPOCH_MS, threadMarks } from "./readState";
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

/** Text without mention tokens, bold markers or backticks: "@[user:toan]" -> "@toan". */
export function plainText(text: string): string {
  return text
    .replace(/\*\*|`/g, "")
    .replace(/@\[([^\]\s]{1,120})\]/g, (_m, actor: string) => `@${shortName(actor)}`);
}

/** A message's title: its first non-empty line as plain text, at most 120 characters. */
export function titleOf(text: string): string {
  const line =
    text
      .split("\n")
      .find((l) => l.trim().length > 0)
      ?.trim() ?? "";
  const plain = plainText(line.replace(/^#+\s*/, ""));
  return plain.length > 120 ? `${plain.slice(0, 119)}…` : plain;
}

export async function viewOf(
  db: Reader,
  board: Board,
  m: Doc<"messages">,
  now: number,
): Promise<MessageView> {
  return messageView(board, m, m.isTask ? await findTask(db, board, m.n) : null, now);
}

async function messageByN(db: Reader, board: Board, n: number): Promise<Doc<"messages"> | null> {
  return await db
    .query("messages")
    .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", n))
    .unique();
}

export const messageOrNull = messageByN;

export async function summaryOf(db: Reader, board: Board, root: Doc<"messages">, now: number) {
  const last = root.lastReplyN === null ? null : await messageByN(db, board, root.lastReplyN);
  return {
    root: await viewOf(db, board, root, now),
    replies: root.replyCount,
    last: last ? await viewOf(db, board, last, now) : null,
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
  return rows
    .filter((c) => can(caller, c.path, "read"))
    .map((c) => ({
      path: c.path,
      threadCount: c.threadCount,
      lastActivityAt: c.lastActivityAt,
      createdAt: c.createdAt,
    }));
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
    const summary = await summaryOf(db, board, root, now);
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

export async function getThread(db: Reader, board: Board, caller: Caller, n: number, now: number) {
  const found = await messageByN(db, board, n);
  if (!found) return null;
  const root = found.re === null ? found : await messageByN(db, board, found.re);
  if (!root || !can(caller, root.channel, "read")) return null;
  const replies = await db
    .query("messages")
    .withIndex("by_board_re_n", (q) => q.eq("boardId", board._id).eq("re", root.n))
    .take(1000);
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
    root: await viewOf(db, board, root, now),
    replies: await Promise.all(replies.map((r) => viewOf(db, board, r, now))),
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
    const summary = await summaryOf(db, board, root, now);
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

function publicEvent(e: Doc<"events">) {
  const { tokenSha256: _hidden, ...payload } = (e.payload ?? {}) as Record<string, unknown>;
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
        message = {
          id: String(m.n),
          re: m.re === null ? null : String(m.re),
          title: titleOf(m.text),
          excerpt: m.text.slice(0, 280),
          deleted: m.deleted,
          ...(task ? { task: taskView(task, now) } : {}),
        };
      }
    }
    rows.push({ event: publicEvent(e), message });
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
    events.push(publicEvent(e));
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

interface MentionItem {
  row: Doc<"mentions">;
  unread: boolean;
}

/**
 * The caller's newest mention per thread, newest first, from their last 200 mention rows on
 * this board. A mention is read once the thread's mark (or, for a mention in a new thread,
 * the channel's mark) reaches it; with no mark, only mentions after READS_EPOCH_MS are unread.
 */
async function mentionItems(db: Reader, board: Board, caller: Caller): Promise<MentionItem[]> {
  const rows = await db
    .query("mentions")
    .withIndex("by_principal_board_at", (q) =>
      q.eq("principal", caller.principal).eq("boardId", board._id),
    )
    .order("desc")
    .take(200);
  const threadMark = threadMarks(db, board._id, caller.principal);
  const channelMarks = await channelReadsFor(db, board._id, caller.principal);
  const seen = new Set<number>();
  const items: MentionItem[] = [];
  for (const row of rows) {
    if (seen.has(row.root)) continue;
    seen.add(row.root);
    const marks: number[] = [];
    const thread = await threadMark(row.root);
    if (thread !== null) marks.push(thread);
    const channel = row.n === row.root && row.channel ? channelMarks.get(row.channel) : undefined;
    if (channel !== undefined) marks.push(channel);
    const unread =
      row.by !== caller.actor &&
      (marks.length === 0 ? row.at > READS_EPOCH_MS : row.n > Math.max(...marks));
    items.push({ row, unread });
  }
  return items;
}

/** Is the thread under this root unread for the caller? */
async function threadUnread(
  mark: (root: number) => Promise<number | null>,
  root: Doc<"messages">,
): Promise<boolean> {
  return isUnread(root.lastPostN, root.lastActivityAt, await mark(root.n));
}

export async function inbox(db: Reader, board: Board, caller: Caller, now: number) {
  const threadMark = threadMarks(db, board._id, caller.principal);
  const unreadRoots = new Set<number>();
  const toItem = async (n: number) => {
    const m = await messageByN(db, board, n);
    if (!m || !can(caller, m.channel, "read")) return null;
    const unread = await threadUnread(threadMark, m);
    if (unread) unreadRoots.add(m.n);
    return { ...(await summaryOf(db, board, m, now)), unread };
  };

  const needsYou = (
    await Promise.all((await needsYouTasks(db, board, caller)).map((t) => toItem(t.n)))
  ).filter((x) => x !== null);

  const mentions = [];
  for (const { row, unread } of await mentionItems(db, board, caller)) {
    if (mentions.length >= INBOX_MENTION_THREADS) break;
    const root = await messageByN(db, board, row.root);
    if (!root || !can(caller, root.channel, "read")) continue;
    const source = row.n === row.root ? root : await messageByN(db, board, row.n);
    if (unread) unreadRoots.add(row.root);
    mentions.push({
      thread: await summaryOf(db, board, root, now),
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

/** The roots of every unread thread in the caller's inbox, for "Mark all read". */
export async function unreadInboxRoots(
  db: Reader,
  board: Board,
  caller: Caller,
  now: number,
): Promise<number[]> {
  const page = await inbox(db, board, caller, now);
  const roots = new Set<number>();
  for (const item of [...page.needsYou, ...page.assigned]) {
    if (item.unread) roots.add(Number(item.root.id));
  }
  for (const item of page.mentions) if (item.unread) roots.add(Number(item.thread.root.id));
  return [...roots];
}

// ---------- the viewer's channel timeline, sidebar and pickers ----------

/** One root in a channel timeline, with its thread summary. */
async function timelineItem(db: Reader, board: Board, m: Doc<"messages">, now: number) {
  let replyActors = m.replyActors;
  if (replyActors === undefined) {
    // Roots from before replyActors existed: the last reply's author, read once.
    const last = m.lastReplyN === null ? null : await messageByN(db, board, m.lastReplyN);
    replyActors = last && !last.deleted ? [last.author.actor] : [];
  }
  return {
    ...(await viewOf(db, board, m, now)),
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
  const result: PaginationResult<Doc<"messages">> = await db
    .query("messages")
    .withIndex("by_board_channel_re_n", (q) =>
      q.eq("boardId", board._id).eq("channel", path).eq("re", null),
    )
    .order("desc")
    .paginate(paginationOpts);
  return {
    ...result,
    page: await Promise.all(result.page.map((m) => timelineItem(db, board, m, now))),
  };
}

function rightsOn(caller: Caller, channel: string) {
  return {
    post: can(caller, channel, "post"),
    react: can(caller, channel, "react"),
    label: can(caller, channel, "label"),
    manage: can(caller, channel, "manage"),
  };
}

/** A channel's header facts and the caller's rights in it; null when missing or unreadable. */
export async function channelInfo(db: Reader, board: Board, caller: Caller, path: string) {
  if (!channelPathOk(path) || !can(caller, path, "read")) return null;
  const c = await db
    .query("channels")
    .withIndex("by_board_path", (q) => q.eq("boardId", board._id).eq("path", path))
    .unique();
  if (!c) return null;
  return {
    path: c.path,
    threadCount: c.threadCount,
    createdAt: c.createdAt,
    createdBy: c.createdBy,
    lastActivityAt: c.lastActivityAt,
    rights: rightsOn(caller, c.path),
  };
}

function channelPathOk(path: string): boolean {
  try {
    check.channelPath(path);
    return true;
  } catch {
    return false;
  }
}

/** Everything the sidebar shows, in one query. */
export async function sidebar(db: Reader, board: Board, caller: Caller, now: number) {
  const rows = await db
    .query("channels")
    .withIndex("by_board_path", (q) => q.eq("boardId", board._id))
    .take(1000);
  const marks = await channelReadsFor(db, board._id, caller.principal);
  const channels = [];
  for (const c of rows) {
    if (!can(caller, c.path, "read")) continue;
    const newest = await db
      .query("messages")
      .withIndex("by_board_channel_re_n", (q) =>
        q.eq("boardId", board._id).eq("channel", c.path).eq("re", null),
      )
      .order("desc")
      .take(10);
    const last = newest.find((m) => !m.deleted) ?? null;
    const mark = marks.get(c.path) ?? null;
    const unread =
      last !== null && last.author.actor !== caller.actor && isUnread(last.n, last.createdAt, mark);
    const mentionRows = await db
      .query("mentions")
      .withIndex("by_principal_board_channel_n", (q) => {
        const here = q
          .eq("principal", caller.principal)
          .eq("boardId", board._id)
          .eq("channel", c.path);
        return mark === null ? here : here.gt("n", mark);
      })
      .take(100);
    const mentions = mentionRows.filter(
      (r) => r.n === r.root && r.by !== caller.actor && (mark !== null || r.at > READS_EPOCH_MS),
    ).length;
    channels.push({
      path: c.path,
      threadCount: c.threadCount,
      lastActivityAt: c.lastActivityAt,
      unread,
      mentions,
      readThroughN: mark,
      lastRootN: last?.n ?? null,
    });
  }

  const openTasks = { waiting: 0, ready: 0, claimed: 0, blocked: 0, open: 0 };
  for (const state of OPEN) {
    for (const t of await tasksInState(db, board, state)) {
      if (!can(caller, t.channel, "read")) continue;
      const e = effectiveState(t, now);
      if (e === "waiting" || e === "ready" || e === "claimed" || e === "blocked") openTasks[e]++;
      openTasks.open++;
    }
  }

  let unreadMentions = 0;
  let listed = 0;
  for (const { row, unread } of await mentionItems(db, board, caller)) {
    if (listed >= INBOX_MENTION_THREADS) break;
    let channel = row.channel;
    if (channel === undefined) {
      if (!unread) {
        listed++;
        continue;
      }
      channel = (await messageByN(db, board, row.root))?.channel;
    }
    if (channel === undefined || !can(caller, channel, "read")) continue;
    listed++;
    if (unread) unreadMentions++;
  }

  return {
    channels,
    openTasks,
    needsYou: (await needsYouTasks(db, board, caller)).length,
    unreadMentions,
  };
}

/** People and agents to mention and pick, newest activity first. No emails. */
export async function mentionables(db: Reader) {
  const rows = await db.query("actors").withIndex("by_last_seen").order("desc").take(500);
  const people = new Map<string, Promise<Doc<"people"> | null>>();
  const personOf = (principal: string) => {
    let found = people.get(principal);
    if (!found) {
      const handle = principal.slice("user:".length);
      found = db
        .query("people")
        .withIndex("by_handle", (q) => q.eq("handle", handle))
        .unique();
      people.set(principal, found);
    }
    return found;
  };
  const out = [];
  for (const a of rows) {
    let name: string;
    if (a.principal.startsWith("user:")) {
      const person = await personOf(a.principal);
      if (!person || person.disabledAt) continue;
      name = a.profile ? `${a.profile} via ${person.name}` : person.name;
    } else {
      const service = a.principal.slice(a.principal.indexOf(":") + 1);
      name = a.profile ? `${a.profile} via ${service}` : service;
    }
    out.push({
      actor: a.actor,
      principal: a.principal,
      profile: a.profile,
      handle: a.handle,
      kind: a.kind,
      name,
      lastSeenAt: a.lastSeenAt,
    });
  }
  return out;
}
