// Reads for the viewer and the HTTP API (docs/plans/board/03-model.md#reading).
// Unreadable channels never appear in results. Every list checks access in SQL before its limit
// (lib/access.ts readableSql), so hidden rows never take a page's places; a point read loads the
// paths it checks (readRoot, BoardRows). Threads, activity and events bound how many rows one
// call checks (THREAD_WINDOW, EVENT_SCAN), and a page that stops there carries a cursor past them.
//
// A read that shows many threads or events reads the rows they need a page at a time, with
// "= any(...)" (BoardRows), not one round trip per row.
import { base64urlnopad } from "@scure/base";
import type * as z from "zod";

import type {
  Actor,
  Board,
  BoardEvent,
  Channel,
  FileRow,
  Mention,
  Message,
  Person,
  Task,
  TaskNeed,
  TaskRun,
} from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import { isTaskScope, TASK_SCOPE, viewChannel } from "./scope";
import { type LinkView, linkViews, linkedSummary, taskInScope } from "./links";
import { plainText, titleOf } from "./text";
import { loadPaths, openTo, readableSql, readRoot } from "./access";
import {
  cursorFor,
  findTask,
  loadBlocking,
  loadRuns,
  messageView,
  type MessageView,
  type NeedCache,
  needCache,
  parseCursor,
  readableNeeds,
  recentReplyActors,
  taskView,
  withRelations,
} from "./board";
import { can, type Caller, type Perm } from "./caller";
import { channelRow } from "./channels";
import { kindOf, visibilityOf } from "./members";
import type { sidebarChannelV, threadSummaryV, activityRowV, linkCandidateV } from "./validators";
import { channelReadsFor, isUnread, keepsReads, threadRead, unreadSince } from "./readState";
import { fail } from "./errors";
import { filesExcerpt, loadMessageFiles, messageFiles } from "./files";
import { actorListedOn, listedOn } from "./people";
import { refuseRun, runMayRead } from "./runScope";
import { runSummary } from "./taskRuns";
import { messageMatchSql } from "./search";
import {
  ACTIVE_STATUSES,
  isTaskPriority,
  isTaskStatus,
  OPEN_STATUSES,
  PRIORITY_IDS,
  priorityNumber,
  STATUS_IDS,
  type TaskStatus,
} from "./taskStatus";
import * as check from "./validate";

type Reader = Db;

/** Events a person's unread and wake-up rules skip: the history 0008 wrote when tasks got statuses. */
const CONVERTED = "converted";

/** Message numbers are Postgres integers: a number outside them names no message. */
const MAX_N = 2_147_483_647;
const storable = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_N;

/** The numbers among ns that `known` has no entry for and a message could have, once each. */
function unknownOf(ns: Iterable<number>, known: Map<number, unknown>): number[] {
  return [...new Set(ns)].filter((n) => storable(n) && !known.has(n));
}

/** A bound for a whole-number column: x rounded up, kept to the range a bigint compares in. */
function bound(x: number): number {
  return Math.min(Math.max(Math.ceil(x), -Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
}

/** The access rule on a column of this read's rows (lib/access.ts readableSql). */
function readable(caller: Caller, boardId: string, column: string, perm: Perm = "read"): SqlQuery {
  return readableSql(caller, boardId, sql.raw(column), perm);
}

type LinkedSummary = Awaited<ReturnType<typeof linkedSummary>>;

/** What linkedSummary returns for a root with no links. */
function noLinks(): LinkedSummary {
  return { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 };
}

/**
 * Messages, tasks and link facts by message number for one read. load(), loadTasks() and
 * prepare() fetch every number not yet read in one query; message() and task() read one
 * number when it was not loaded. Everything comes from the read's one snapshot. The channels of
 * the rows they read are loaded into the caller's access cache, so can() answers for them.
 */
export class BoardRows {
  readonly db: Reader;
  readonly board: Board;
  readonly caller: Caller;
  /** Readable needs, shared by every view in the read. */
  readonly needs: NeedCache = needCache();
  private readonly messages = new Map<number, Message | null>();
  private readonly tasks = new Map<number, Task | null>();
  /** Whether a root has any stored link. */
  private readonly linked = new Map<number, boolean>();
  /** The files each message carries, in order. */
  private readonly files = new Map<number, FileRow[]>();

  constructor(db: Reader, board: Board, caller: Caller) {
    this.db = db;
    this.board = board;
    this.caller = caller;
  }

  /** Loads these channels into the caller's access cache. */
  private async see(channels: Iterable<string>): Promise<void> {
    await loadPaths(this.db, this.caller.access!, channels);
  }

  /** Remembers messages already read. */
  add(messages: readonly Message[]): void {
    for (const m of messages) this.messages.set(m.n, m);
  }

  /** Remembers task rows already read. */
  addTasks(tasks: readonly Task[]): void {
    for (const t of tasks) this.tasks.set(t.n, t);
  }

  /** Reads the messages with these numbers that were not read yet. */
  async load(ns: Iterable<number>): Promise<void> {
    const missing = unknownOf(ns, this.messages);
    if (missing.length === 0) return;
    const rows = await this.db.many<Message>(
      sql`select * from messages where board_id = ${this.board.id} and n = any(${missing}::bigint[])`,
    );
    for (const n of missing) this.messages.set(n, null);
    this.add(rows);
    await this.see(rows.map((m) => m.channel));
  }

  /** Reads the task rows with these numbers that were not read yet. */
  async loadTasks(ns: Iterable<number>): Promise<void> {
    const missing = unknownOf(ns, this.tasks);
    if (missing.length === 0) return;
    const rows = await this.db.many<Task>(
      sql`select * from tasks where board_id = ${this.board.id} and n = any(${missing}::bigint[])`,
    );
    for (const n of missing) this.tasks.set(n, null);
    this.addTasks(rows);
    await this.see(rows.map((t) => t.channel));
  }

  /** Reads the files of the messages with these numbers whose files were not read yet. */
  async loadFiles(ns: Iterable<number>): Promise<void> {
    const missing = unknownOf(ns, this.files);
    if (missing.length === 0) return;
    for (const [n, files] of await loadMessageFiles(this.db, this.board.id, missing)) {
      this.files.set(n, files);
    }
  }

  /** The files a message carries, in order; read now when they were not loaded. */
  async filesOf(n: number): Promise<FileRow[]> {
    if (!storable(n)) return [];
    if (!this.files.has(n)) await this.loadFiles([n]);
    return this.files.get(n) ?? [];
  }

  async message(n: number): Promise<Message | null> {
    if (!storable(n)) return null;
    if (!this.messages.has(n)) await this.load([n]);
    return this.messages.get(n) ?? null;
  }

  async task(n: number): Promise<Task | null> {
    if (!storable(n)) return null;
    if (!this.tasks.has(n)) await this.loadTasks([n]);
    return this.tasks.get(n) ?? null;
  }

  /** Which of these roots have links, in one query. */
  async loadLinks(ns: Iterable<number>): Promise<void> {
    const missing = unknownOf(ns, this.linked);
    if (missing.length === 0) return;
    const rows = await this.db.many<{ n: number }>(
      sql`select a as n from links where board_id = ${this.board.id} and a = any(${missing}::bigint[])
          union
          select b as n from links where board_id = ${this.board.id} and b = any(${missing}::bigint[])`,
    );
    for (const n of missing) this.linked.set(n, false);
    for (const r of rows) this.linked.set(r.n, true);
  }

  /**
   * Reads what these roots' summaries need: their last replies, the task rows of the ones
   * that are tasks, which have links, and the files of the roots and the last replies.
   */
  async prepare(roots: readonly Message[]): Promise<void> {
    if (roots.length === 0) return;
    this.add(roots);
    await this.see(roots.map((r) => r.channel));
    await this.load(roots.flatMap((r) => (r.lastReplyN === null ? [] : [r.lastReplyN])));
    const lasts = roots.flatMap((r) =>
      r.lastReplyN === null ? [] : [this.messages.get(r.lastReplyN) ?? null],
    );
    const taskNs = [...roots, ...lasts].flatMap((m) => (m !== null && m.isTask ? [m.n] : []));
    await this.loadTasks(taskNs);
    // Every need of these tasks in one query, so each view's needs come from the cache.
    const needs = taskNs.flatMap((n) => this.tasks.get(n)?.needs.map(String) ?? []);
    await readableNeeds(this.db, this.board, this.caller, needs, this.needs);
    await loadBlocking(this.db, this.board, this.caller, taskNs, this.needs);
    await loadRuns(this.db, this.board, taskNs, this.needs);
    await this.loadLinks(roots.map((r) => r.n));
    await this.loadFiles(
      [...roots, ...lasts].flatMap((m) => (m === null || m.deleted ? [] : [m.n])),
    );
  }

  /** linkedSummary, with no query for a root known to have no links. */
  async linkedOf(caller: Caller, n: number, now: number): Promise<LinkedSummary> {
    if (this.linked.get(n) === false) return noLinks();
    return await linkedSummary(this.db, this.board, caller, n, now);
  }

  /** linkViews, with no query for a root known to have no links. */
  async linkViewsOf(caller: Caller, n: number, now: number): Promise<LinkView[]> {
    if (this.linked.get(n) === false) return [];
    return await linkViews(this.db, this.board, caller, n, now);
  }

  /** taskInScope, with no query for a root known to have no links. */
  async taskInScopeOf(
    caller: Caller,
    n: number,
    scope: { path: string; subtree: boolean } | null,
  ): Promise<boolean> {
    if (scope && this.linked.get(n) === false) return false;
    return await taskInScope(this.db, this.board, caller, n, scope);
  }
}

/**
 * The caller's thread marks for one read: root -> readThroughN or null. load() fetches the
 * roots not yet read in one query.
 */
function markCache(db: Reader, boardId: string, principal: string) {
  const marks = new Map<number, number | null>();
  const load = async (roots: Iterable<number>): Promise<void> => {
    const missing = unknownOf(roots, marks);
    if (missing.length === 0) return;
    const rows = await db.many<{ root: number; readThroughN: number }>(
      sql`select root, read_through_n from thread_reads
          where principal = ${principal} and board_id = ${boardId} and root = any(${missing}::bigint[])`,
    );
    for (const root of missing) marks.set(root, null);
    for (const r of rows) marks.set(r.root, r.readThroughN);
  };
  const mark = async (root: number): Promise<number | null> => {
    if (!storable(root)) return null;
    if (!marks.has(root)) await load([root]);
    return marks.get(root) ?? null;
  };
  return { load, mark };
}

/**
 * A message as this caller sees it: task needs they cannot read are left out. Its files come
 * from `rows` when given (loaded a page at a time), else from one point read.
 */
export async function viewOf(
  db: Reader,
  board: Board,
  m: Message,
  now: number,
  caller: Caller,
  cache?: NeedCache,
  rows?: BoardRows,
): Promise<MessageView> {
  const task = m.isTask ? await (rows ? rows.task(m.n) : findTask(db, board, m.n)) : null;
  const files = m.deleted
    ? []
    : rows
      ? await rows.filesOf(m.n)
      : await messageFiles(db, board.id, m.n);
  const view = messageView(board, m, task, now, files);
  return await withRelations(db, board, caller, view, task, cache ?? rows?.needs);
}

export async function summaryOf(
  db: Reader,
  board: Board,
  root: Message,
  now: number,
  caller: Caller,
  rows: BoardRows = new BoardRows(db, board, caller),
): Promise<z.infer<typeof threadSummaryV>> {
  const last = root.lastReplyN === null ? null : await rows.message(root.lastReplyN);
  return {
    title: root.deleted ? "" : (root.title ?? (titleOf(root.text) || `#${root.n}`)),
    linked: await rows.linkedOf(caller, root.n, now),
    root: await viewOf(db, board, root, now, caller, undefined, rows),
    replies: root.replyCount,
    replyActors: root.replyActors ?? (await recentReplyActors(db, board.id, root.n)),
    last: last ? await viewOf(db, board, last, now, caller, undefined, rows) : null,
    lastActivityAt: root.lastActivityAt,
  };
}

function labelsMatch(view: MessageView, labels: Record<string, string>): boolean {
  return Object.entries(labels).every(([key, value]) => {
    const actual = view.labels[key];
    return value.split("|").includes(actual ?? "\u0000");
  });
}

// ---------- channels ----------

export async function listChannels(db: Reader, board: Board, caller: Caller) {
  const rows = await db.many<Channel>(
    sql`select * from channels c
        where c.board_id = ${board.id} and ${readable(caller, board.id, "c.path")}
        order by c.path collate "C" limit 1000`,
  );
  return rows.map(channelRow);
}

// ---------- threads ----------

export interface ThreadFilters {
  order?: "activity" | "posted";
  channel?: string;
  labels?: Record<string, string>;
  /** Threads with a linked task in this status: a status id, or open. */
  status?: string;
  by?: string;
  text?: string;
  before?: number | string;
  from?: number | string;
  limit?: number;
}

function threadBefore(
  before: number | string | undefined,
): { at: number; key?: number } | undefined {
  if (before === undefined) return undefined;
  const parts = typeof before === "number" ? [before] : before.split(":");
  if (
    parts.length <= 2 &&
    parts.every((part) => String(part).trim() !== "" && Number.isFinite(Number(part)))
  ) {
    return { at: Number(parts[0]), key: parts.length === 2 ? Number(parts[1]) : undefined };
  }
  return fail("invalid_request", "before must be the older value from the previous page.");
}

/**
 * Most roots one thread list checks against the access rule, hidden ones included. The check
 * costs a few microseconds a root, so this bounds a call's cost when the caller can read almost
 * nothing.
 */
export const THREAD_WINDOW = 5000;

/** Most readable roots one thread list looks at for its text, label and status filters. */
const THREAD_SCAN = 2000;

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
  const statuses: readonly TaskStatus[] | null =
    f.status === undefined || f.status === ""
      ? null
      : f.status === "open"
        ? OPEN_STATUSES
        : statusList(f.status);
  const needle = f.text?.toLowerCase();
  const posted = f.order === "posted";
  if (f.from !== undefined && !posted)
    fail("invalid_request", "from is only supported with posted order.");
  const fromN = f.from !== undefined ? Number(f.from) : undefined;
  if (fromN !== undefined && (!Number.isSafeInteger(fromN) || fromN <= 0))
    fail("invalid_request", "from must be a positive integer message number.");
  const beforeN = posted && f.before !== undefined ? Number(f.before) : undefined;
  if (beforeN !== undefined && (!Number.isSafeInteger(beforeN) || beforeN <= 0))
    fail("invalid_request", "before must be a positive integer message number.");
  const older = posted ? undefined : threadBefore(f.before);
  // Roots newest first: by number (posted), or by last activity with the number breaking ties
  // (activity), so the "<lastActivityAt>:<n>" cursor names one place in the order. A cursor
  // without the number starts below that time.
  let below: { at: number; n: number } | undefined =
    older === undefined
      ? undefined
      : older.key === undefined || !Number.isInteger(older.at)
        ? { at: bound(older.at), n: 0 }
        : { at: bound(older.at), n: bound(older.key) };
  let belowN = beforeN;
  // The channel and author filters pick the roots the list looks at: the window, at most
  // THREAD_WINDOW of them from where the page starts. The access rule runs in SQL on the
  // window's roots before each batch's limit, so roots the caller cannot read never use up a page.
  const filters = [
    sql`m.board_id = ${board.id} and m.re is null and m.channel <> ${TASK_SCOPE}::text`,
    ...(scope
      ? [
          scope.subtree
            ? sql`(m.channel = ${scope.path}::text or starts_with(m.channel, ${`${scope.path}/`}::text))`
            : sql`m.channel = ${scope.path}::text`,
        ]
      : []),
    ...(f.by ? [sql`m.author ->> 'actor' = ${f.by}::text`] : []),
    ...(fromN === undefined ? [] : [sql`m.n >= ${fromN}::bigint`]),
  ];
  const belowSql = (at: typeof below, n: number | undefined): SqlQuery =>
    posted
      ? n === undefined
        ? sql.empty
        : sql`and m.n < ${n}::bigint`
      : at === undefined
        ? sql.empty
        : sql`and (m.last_activity_at, m.n) < (${at.at}::bigint, ${at.n}::bigint)`;
  const order = posted ? sql`m.n desc` : sql`m.last_activity_at desc, m.n desc`;
  const windowSql = sql`select m.* from messages m
    where ${sql.join(filters, " and ")} ${belowSql(below, belowN)}
    order by ${order}`;
  const page = (size: number): Promise<Message[]> =>
    db.many<Message>(
      sql`select m.* from (${windowSql} limit ${THREAD_WINDOW}) m
          where ${readable(caller, board.id, "m.channel")} ${belowSql(below, belowN)}
          order by ${order} limit ${size}`,
    );
  const cursorOf = (root: { lastActivityAt: number; n: number }) =>
    posted ? String(root.n) : `${root.lastActivityAt}:${root.n}`;
  const rows = new BoardRows(db, board, caller);
  const threads = [];
  let lastRoot: Message | undefined;
  let lastScanned: Message | undefined;
  let scanned = 0;
  // How the scan ended: the page filled, THREAD_SCAN readable roots were looked at, or the
  // roots in the window ran out.
  let ended: "full" | "scan" | "window" = "window";
  const full = () => fromN === undefined && threads.length >= limit;
  scan: while (!full()) {
    if (scanned >= THREAD_SCAN) {
      ended = "scan";
      break;
    }
    const size = Math.min(THREAD_SCAN - scanned, fromN === undefined ? Math.max(limit, 20) : 500);
    const batch = await page(size);
    const candidates = batch.filter(
      (root) =>
        !(
          needle &&
          !root.text.toLowerCase().includes(needle) &&
          !(root.title ?? "").toLowerCase().includes(needle)
        ),
    );
    await rows.prepare(candidates);
    const passed = new Set(candidates);
    for (const root of batch) {
      if (full()) break scan;
      if (scanned >= THREAD_SCAN) {
        ended = "scan";
        break scan;
      }
      scanned++;
      lastScanned = root;
      if (!passed.has(root)) continue;
      const summary = await summaryOf(db, board, root, now, caller, rows);
      if (!labelsMatch(summary.root, labels)) continue;
      if (
        statuses &&
        !(await rows.linkViewsOf(caller, root.n, now)).some(
          (v) => "id" in v && v.kind === "task" && v.status && statuses.includes(v.status),
        )
      )
        continue;
      threads.push(summary);
      lastRoot = root;
    }
    if (batch.length < size) break;
    const last = batch.at(-1)!;
    below = { at: last.lastActivityAt, n: last.n };
    belowN = last.n;
  }
  if (full()) ended = "full";
  // A full page ends at its last thread. A page that stopped at THREAD_SCAN ends at the last
  // root it looked at. One that checked its whole window ends at the window's oldest root when
  // older roots may follow. With from, the list has no next page.
  let next: string | null = null;
  if (fromN === undefined) {
    if (ended === "full" && lastRoot) next = cursorOf(lastRoot);
    else if (ended === "scan" && lastScanned) next = cursorOf(lastScanned);
    else if (ended === "window") {
      const edge = await db.maybe<Message>(sql`${windowSql} offset ${THREAD_WINDOW - 1} limit 1`);
      if (edge) next = cursorOf(edge);
    }
  }
  const fresh = await newRepliesOf(
    db,
    board,
    caller,
    threads.map((thread) => Number(thread.root.id)),
  );
  return {
    threads: threads.map((thread) => {
      const newReplies = fresh.get(Number(thread.root.id));
      return newReplies ? { ...thread, newReplies } : thread;
    }),
    older: next,
    cursor: cursorFor(board),
  };
}

/**
 * The live replies after the caller's thread mark, by root, in the threads they marked unread
 * (a topic card's "N new replies"). Only Mark unread sets that (thread_reads.marked_unread);
 * opening a thread or posting in it never does, and reading on past its last live reply clears
 * it. Your own replies count here: your posts move your mark past them, so one of yours after
 * the mark is there only because you marked unread from it. Agent profiles keep no marks of
 * their own, and get none.
 */
async function newRepliesOf(
  db: Reader,
  board: Board,
  caller: Caller,
  roots: number[],
): Promise<Map<number, number>> {
  const counts = new Map<number, number>();
  if (!keepsReads(caller) || caller.profile !== null || roots.length === 0) return counts;
  const rows = await db.many<{ root: number | string; count: number }>(
    sql`select r.root, count(m.n)::int as count
        from thread_reads r
        join messages m
          on m.board_id = r.board_id and m.re = r.root and m.n > r.read_through_n and not m.deleted
        where r.board_id = ${board.id} and r.principal = ${caller.principal}
          and r.marked_unread and r.root = any(${roots}::bigint[])
        group by r.root`,
  );
  for (const row of rows) counts.set(Number(row.root), row.count);
  return counts;
}

/** Replies one thread read returns: the default and the most (`limit`). */
export const THREAD_PAGE = 200;

/**
 * Which replies a thread read returns. No cursor: the newest. before: the newest older than that
 * message. after: the oldest newer than it. around: about half on each side, from that message.
 */
export interface ThreadPage {
  before?: number;
  after?: number;
  around?: number;
  limit: number;
}

/**
 * A thread page: the root and up to `limit` replies, oldest first. `older` and `next` are the
 * page's edges, to pass back as before and after; each is null when nothing lies past it. A
 * reply's number with no cursor reads the page around that reply. Range scans on
 * messages_board_re_n (board_id, re, n) supply every order.
 */
export async function getThread(
  db: Reader,
  board: Board,
  caller: Caller,
  n: number,
  now: number,
  page: ThreadPage = { limit: THREAD_PAGE },
) {
  if (!storable(n)) return null;
  const root = await readRoot(db, board, caller, n);
  if (!root) return null;
  // A task run reads only its task and its open linked roots (lib/runScope.ts).
  if (caller.onlyTask && !runMayRead(caller, root.n)) refuseRun(caller.onlyTask);
  const rows = new BoardRows(db, board, caller);
  rows.add([root]);
  const limit = Math.max(1, Math.min(page.limit, THREAD_PAGE));
  const around =
    page.around ??
    (page.before === undefined && page.after === undefined && n !== root.n ? n : undefined);
  const { list, older, next, lo, hi } = await threadReplies(db, board, root, {
    ...page,
    ...(around !== undefined ? { around } : {}),
    limit,
  });
  const mark = await threadRead(db, board.id, caller.principal, root.n);
  const cache = rows.needs;
  const task = root.isTask ? await rows.task(root.n) : null;
  // The first 100 dependents the caller can read: hidden ones never use up the list.
  const dependentEdges = task
    ? await db.many<TaskNeed>(
        sql`select tn.* from task_needs tn
            join messages dm on dm.board_id = tn.board_id and dm.n = tn.task
            where tn.board_id = ${board.id} and tn.need = ${root.n}
              and ${readable(caller, board.id, "dm.channel")}
            order by tn.task, tn.id limit 100`,
      )
    : [];
  // Every need and dependent in two queries.
  const refs = [...(task?.needs ?? []), ...dependentEdges.map((e) => e.task)];
  await rows.load(refs);
  await rows.loadTasks(refs);
  const ref = async (k: number) => {
    const t = await rows.task(k);
    const m = await rows.message(k);
    if (!t || !m || !can(caller, m.channel, "read")) return null;
    return {
      id: String(k),
      title: m.deleted ? "" : (m.title ?? (titleOf(m.text) || `#${k}`)),
      status: t.status,
      channel: viewChannel(m.channel),
      ...(t.assignee ? { assignee: t.assignee } : {}),
    };
  };
  const needs = task ? (await Promise.all(task.needs.map(ref))).filter((x) => x !== null) : [];
  const dependents = (await Promise.all(dependentEdges.map((e) => ref(e.task)))).filter(
    (x) => x !== null,
  );
  // Blockers and blocked tasks in channels the caller cannot read: only their statuses, so the
  // panel can show "A private task" rows and count them, never a number or a title.
  const privateNeeds: Array<{ status: TaskStatus }> = [];
  for (const k of task?.needs ?? []) {
    const t = await rows.task(k);
    const m = await rows.message(k);
    if (t && m && !m.deleted && !can(caller, m.channel, "read")) {
      privateNeeds.push({ status: t.status });
    }
  }
  const privateDependents = task
    ? await db.many<{ status: TaskStatus }>(
        sql`select dt.status from task_needs tn
            join messages dm on dm.board_id = tn.board_id and dm.n = tn.task
            join tasks dt on dt.board_id = tn.board_id and dt.n = tn.task
            where tn.board_id = ${board.id} and tn.need = ${root.n} and not dm.deleted
              and not ${readable(caller, board.id, "dm.channel")}
            order by tn.task, tn.id limit 100`,
      )
    : [];
  // The files of the root and the page, in one query.
  await rows.loadFiles([root, ...list].flatMap((m) => (m.deleted ? [] : [m.n])));
  // A task's history: its last 200 task events and label changes, newest first, the 0008
  // conversion included.
  const history = task
    ? await db.many<BoardEvent>(
        sql`select * from events e
            where e.board_id = ${board.id} and e.subject = ${root.n}
              and (starts_with(e.type, 'task.') or e.type = 'labels.changed')
            order by e.seq desc limit 200`,
      )
    : [];
  const taskEvents = [];
  for (const e of history) taskEvents.push(await publicEvent(db, board, caller, e, cache));
  const related = cutForRun(caller, {
    needs,
    dependents,
    ...(task ? { privateNeeds, privateDependents } : {}),
    links: await linkViews(db, board, caller, root.n, now),
  });
  return {
    root: await viewOf(db, board, root, now, caller, cache, rows),
    replies: await Promise.all(list.map((r) => viewOf(db, board, r, now, caller, cache, rows))),
    ...related,
    rights: {
      post: can(caller, root.channel, "post"),
      react: can(caller, root.channel, "react"),
      label: can(caller, root.channel, "label"),
      manage: can(caller, root.channel, "manage"),
    },
    ...(task ? { taskEvents } : {}),
    cursor: cursorFor(board),
    /** Your thread mark: the newest message here you have read, or null when you have none. */
    readThrough: mark?.readThroughN ?? null,
    older,
    next,
    replyCount: root.replyCount,
    ...(await unreadAround(db, board, caller, root.n, mark?.readThroughN ?? null, lo, hi)),
    /** Deprecated: the same as older !== null. Kept for clients from before paging. */
    ...(older !== null ? { truncated: true as const } : {}),
  };
}

/**
 * For a task run's caller, a thread's related roots cut to the ones it may read; the others are
 * listed in hiddenLinks by ID and kind only, with no title, channel or status (lib/runScope.ts).
 * Unchanged for everyone else.
 */
function cutForRun<
  N extends { id: string },
  L extends { kind: "thread" | "task" } & ({ id: string } | { private: true }),
>(
  caller: Caller,
  related: { needs: N[]; dependents: N[]; links: L[] },
): {
  needs: N[];
  dependents: N[];
  links: L[];
  hiddenLinks?: Array<{ id: string; kind: "thread" | "task" }>;
} {
  if (!caller.onlyTask) return related;
  const hiddenLinks: Array<{ id: string; kind: "thread" | "task" }> = [];
  const hide = (id: string, kind: "thread" | "task") => {
    if (!hiddenLinks.some((h) => h.id === id)) hiddenLinks.push({ id, kind });
  };
  const keep = <T extends { id: string }>(list: T[], kind: "thread" | "task") =>
    list.filter((x) => {
      const ok = runMayRead(caller, Number(x.id));
      if (!ok) hide(x.id, kind);
      return ok;
    });
  const links = related.links.filter((l) => {
    if (!("id" in l)) return false;
    const ok = runMayRead(caller, Number(l.id));
    if (!ok) hide(l.id, l.kind);
    return ok;
  });
  return {
    needs: keep(related.needs, "task"),
    dependents: keep(related.dependents, "task"),
    links,
    hiddenLinks,
  };
}

type Edges = { list: Message[]; older: string | null; next: string | null; lo: number; hi: number };

/**
 * One page of a thread's replies, oldest first, with its edges. lo and hi bound the numbers the
 * page covers (for an empty page, the cursor), so the unread counts split around it. An `around`
 * outside this thread is message_not_found.
 */
async function threadReplies(
  db: Reader,
  board: Board,
  root: Message,
  page: ThreadPage,
): Promise<Edges> {
  const { limit } = page;
  const where = sql`board_id = ${board.id} and re = ${root.n}`;
  const below = (x: number, take: number) =>
    db.many<Message>(
      sql`select * from messages where ${where} and n < ${x}::bigint order by n desc limit ${take}`,
    );
  const from = (x: number, take: number) =>
    db.many<Message>(
      sql`select * from messages where ${where} and n >= ${x}::bigint order by n asc limit ${take}`,
    );
  const exists = async (cond: SqlQuery) =>
    (
      await db.one<{ found: boolean }>(
        sql`select exists(select 1 from messages where ${where} and ${cond}) as found`,
      )
    ).found;
  const after = page.around === root.n ? root.n : page.after;
  if (page.around !== undefined && page.around !== root.n) {
    const x = page.around;
    const found = await db.maybe<{ re: number | null }>(
      sql`select re from messages where board_id = ${board.id} and n = ${x}::bigint`,
    );
    if (found?.re !== root.n) fail("message_not_found", `No message #${x} in thread #${root.n}.`);
    // Up to a full page each way, then about half from each side; a short side leaves its room
    // to the other.
    const [lower, upper] = await Promise.all([below(x, limit + 1), from(x, limit + 1)]);
    const half = Math.floor(limit / 2);
    const keepLower = Math.min(lower.length, Math.max(half, limit - upper.length));
    const keepUpper = Math.min(upper.length, limit - keepLower);
    const list = [...lower.slice(0, keepLower).reverse(), ...upper.slice(0, keepUpper)];
    return {
      list,
      older: lower.length > keepLower ? String(list[0]!.n) : null,
      next: upper.length > keepUpper ? String(list.at(-1)!.n) : null,
      lo: list[0]!.n,
      hi: list.at(-1)!.n,
    };
  }
  if (after !== undefined) {
    const upper = await from(after + 1, limit + 1);
    const list = upper.slice(0, limit);
    const first = list[0];
    if (!first) {
      const any = await exists(sql`n <= ${after}::bigint`);
      return { list, older: any ? String(after + 1) : null, next: null, lo: after + 1, hi: after };
    }
    return {
      list,
      older: (await exists(sql`n < ${first.n}::bigint`)) ? String(first.n) : null,
      next: upper.length > limit ? String(list.at(-1)!.n) : null,
      lo: first.n,
      hi: list.at(-1)!.n,
    };
  }
  // The newest replies, or the newest before a message; then oldest first.
  const bound = page.before ?? Number.MAX_SAFE_INTEGER;
  const lower = await below(bound, limit + 1);
  const list = lower.slice(0, limit).reverse();
  const first = list[0];
  if (!first) {
    const newer =
      page.before !== undefined && (await exists(sql`n >= ${page.before}::bigint`))
        ? String(Math.max(page.before - 1, root.n))
        : null;
    return { list, older: null, next: newer, lo: bound, hi: bound - 1 };
  }
  const last = list.at(-1)!;
  return {
    list,
    older: lower.length > limit ? String(first.n) : null,
    next:
      page.before !== undefined && (await exists(sql`n > ${last.n}::bigint`))
        ? String(last.n)
        : null,
    lo: first.n,
    hi: last.n,
  };
}

/**
 * For a person with a thread mark: the first unread reply, and how many unread replies lie
 * before and after the page (lo..hi). Your own replies are never unread; your agent profile's
 * are. Zero and null for everyone else, agent profiles included: they keep no marks of their own.
 */
async function unreadAround(
  db: Reader,
  board: Board,
  caller: Caller,
  root: number,
  mark: number | null,
  lo: number,
  hi: number,
): Promise<{ firstUnread: string | null; unreadOlder: number; unreadNewer: number }> {
  if (!keepsReads(caller) || caller.profile !== null || mark === null) {
    return { firstUnread: null, unreadOlder: 0, unreadNewer: 0 };
  }
  const unread = sql`board_id = ${board.id} and re = ${root} and n > ${mark}::bigint
    and author->>'actor' <> ${caller.actor}`;
  const counts = await db.one<{
    firstUnread: number | string | null;
    unreadOlder: number;
    unreadNewer: number;
  }>(
    sql`select
          (select min(n) from messages where ${unread}) as first_unread,
          (select count(*)::int from messages where ${unread} and n < ${lo}::bigint)
            as unread_older,
          (select count(*)::int from messages where ${unread} and n > ${hi}::bigint)
            as unread_newer`,
  );
  return {
    firstUnread: counts.firstUnread === null ? null : String(counts.firstUnread),
    unreadOlder: counts.unreadOlder,
    unreadNewer: counts.unreadNewer,
  };
}

// ---------- tasks ----------

export interface TaskFilters {
  /** A comma list of status ids, or active (the default), open or all. */
  status?: string;
  /** A comma list of priorities: none, urgent, high, medium, low. */
  priority?: string;
  /** Tasks linked to a readable thread in this channel (or subtree, with /*). */
  channel?: string;
  labels?: Record<string, string>;
  /** me, none, or a person's principal. */
  assignee?: string;
  /** me, or the creator's principal or actor. */
  creator?: string;
  /** Only tasks with an open blocker. */
  blocked?: boolean;
  /** Tasks with an open run, or whose latest run failed (task runs, D150). */
  run?: "active" | "failed";
  /** Full-text search on the task roots (lib/search.ts). */
  q?: string;
  sort?: string;
  /** The next value of the page before. */
  next?: string;
  limit?: number;
}

/** Statuses from a comma list of ids, or active, open or all. */
export function statusList(raw: string | undefined): TaskStatus[] {
  if (raw === undefined || raw === "" || raw === "active") return [...ACTIVE_STATUSES];
  if (raw === "open") return [...OPEN_STATUSES];
  if (raw === "all") return [...STATUS_IDS];
  const ids = [...new Set(raw.split(",").map((x) => x.trim()))];
  for (const id of ids) {
    if (!isTaskStatus(id)) {
      fail(
        "invalid_status",
        `status is a comma list of ${STATUS_IDS.join(", ")}, or active, open or all.`,
      );
    }
  }
  return ids as TaskStatus[];
}

/** Priority numbers from a comma list of ids; null for none given. */
function priorityList(raw: string | undefined): number[] | null {
  if (raw === undefined || raw === "") return null;
  const ids = [...new Set(raw.split(",").map((x) => x.trim()))];
  for (const id of ids) {
    if (!isTaskPriority(id)) {
      fail("invalid_priority", `priority is a comma list of ${PRIORITY_IDS.join(", ")}.`);
    }
  }
  return ids.map((id) => priorityNumber(id as (typeof PRIORITY_IDS)[number]));
}

/** A principal from user:<handle>, @handle or a bare handle; any other text as it is. */
function principalOf(raw: string): string {
  if (raw.includes(":")) return raw;
  return `user:${raw.replace(/^@/, "").toLowerCase()}`;
}

/**
 * The sorts of the task list: each a list of columns of the task row and their directions, the
 * root's number last, so every order is total. Urgent sorts first and No priority last.
 */
const SORTS: Record<string, Array<{ expr: string; value: (t: Task) => number; desc: boolean }>> = {
  updated: [
    { expr: "t.updated_at", value: (t) => t.updatedAt, desc: true },
    { expr: "t.n", value: (t) => t.n, desc: true },
  ],
  created: [
    { expr: "t.created_at", value: (t) => t.createdAt, desc: true },
    { expr: "t.n", value: (t) => t.n, desc: true },
  ],
  created_asc: [
    { expr: "t.created_at", value: (t) => t.createdAt, desc: false },
    { expr: "t.n", value: (t) => t.n, desc: false },
  ],
  status_changed: [
    {
      expr: "coalesce(t.status_changed_at, t.created_at)",
      value: (t) => t.statusChangedAt ?? t.createdAt,
      desc: true,
    },
    { expr: "t.n", value: (t) => t.n, desc: true },
  ],
  priority: [
    {
      expr: "(case when t.priority = 0 then 5 else t.priority end)",
      value: (t) => (t.priority === 0 ? 5 : t.priority),
      desc: false,
    },
    { expr: "t.updated_at", value: (t) => t.updatedAt, desc: true },
    { expr: "t.n", value: (t) => t.n, desc: true },
  ],
};

function sortOf(raw: string | undefined) {
  const key = raw === undefined || raw === "" ? "updated" : raw;
  const sort = SORTS[key];
  if (!sort) {
    fail("invalid_request", `sort is one of ${Object.keys(SORTS).join(", ")}.`);
  }
  return sort;
}

/** The rows after a cursor's values in this sort, lexicographically. */
function afterSql(sort: (typeof SORTS)[string], values: number[], i = 0): SqlQuery {
  const col = sort[i]!;
  const v = values[i]!;
  const past = col.desc
    ? sql`${sql.raw(col.expr)} < ${v}::bigint`
    : sql`${sql.raw(col.expr)} > ${v}::bigint`;
  if (i === sort.length - 1) return past;
  return sql`(${past} or (${sql.raw(col.expr)} = ${v}::bigint and ${afterSql(sort, values, i + 1)}))`;
}

function encodeTaskCursor(values: number[]): string {
  return base64urlnopad.encode(new TextEncoder().encode(JSON.stringify(values)));
}

function decodeTaskCursor(raw: string, length: number): number[] {
  try {
    const values = JSON.parse(new TextDecoder().decode(base64urlnopad.decode(raw))) as unknown;
    if (
      Array.isArray(values) &&
      values.length === length &&
      values.every((v) => Number.isSafeInteger(v))
    ) {
      return values as number[];
    }
  } catch {
    // Falls through to the refusal.
  }
  return fail("invalid_cursor", "next is not a value the task list gave.");
}

/**
 * The task list's conditions on tasks `t` and their roots `m`, in SQL: every filter but status
 * and priority, which the counts leave out one at a time.
 */
function taskFilterSql(board: Board, caller: Caller, f: TaskFilters): SqlQuery {
  const where: SqlQuery[] = [
    sql`t.board_id = ${board.id}`,
    readable(caller, board.id, "t.channel"),
  ];
  if (f.assignee !== undefined && f.assignee !== "") {
    if (f.assignee === "none") where.push(sql`t.assignee is null`);
    else {
      const who = f.assignee === "me" ? caller.principal : principalOf(f.assignee);
      where.push(sql`t.assignee = ${who}::text`);
    }
  }
  if (f.creator !== undefined && f.creator !== "") {
    const who = f.creator === "me" ? caller.principal : principalOf(f.creator);
    where.push(sql`(t.owner = ${who}::text or t.created_by = ${who}::text)`);
  }
  for (const [key, value] of Object.entries(f.labels ?? {})) {
    const values = value.split("|");
    // board.task is every task's status, as label filters and grants have always seen it.
    if (key === "board.task") where.push(sql`t.status = any(${values}::text[])`);
    else {
      where.push(sql`exists (
        select 1 from jsonb_array_elements(m.labels) l
        where l ->> 'key' = ${key}::text and l ->> 'value' = any(${values}::text[]))`);
    }
  }
  // Any open blocker counts, one in a channel the caller cannot read too: the task shows the
  // Blocked flag for it ("Blocked by a private task", task.privateBlockers).
  if (f.blocked) {
    where.push(sql`exists (
      select 1 from task_needs tn
      join tasks bt on bt.board_id = tn.board_id and bt.n = tn.need
      where tn.board_id = t.board_id and tn.task = t.n
        and bt.status = any(${[...OPEN_STATUSES]}::text[]))`);
  }
  // Agent running: an open run. Agent failed: the latest run ended failed, lost, at a limit or
  // with no reply in 7 days. A stopped run is a person's choice, not a failure.
  if (f.run === "active") {
    where.push(sql`exists (select 1 from task_runs r
      where r.board_id = t.board_id and r.task_n = t.n and r.ended_at is null)`);
  } else if (f.run === "failed") {
    where.push(sql`exists (select 1 from (
        select r.outcome, r.seen_at from task_runs r
        where r.board_id = t.board_id and r.task_n = t.n
        order by r.started_at desc nulls last, r.id desc limit 1
      ) last
      where last.outcome in ('failed', 'lost', 'limit', 'expired'))`);
  } else if (f.run !== undefined) {
    fail("invalid_request", "run is active or failed.");
  }
  // The list filters as you type (Find tasks): each word matches the start of a word.
  if (f.q !== undefined && f.q.trim() !== "") {
    where.push(messageMatchSql(f.q, { wordStarts: true }) ?? sql`false`);
  }
  const scope = check.channelScope(f.channel);
  if (scope) {
    const inScope = scope.subtree
      ? sql`(lm.channel = ${scope.path}::text or starts_with(lm.channel, ${`${scope.path}/`}::text))`
      : sql`lm.channel = ${scope.path}::text`;
    where.push(sql`exists (
      select 1 from links l
      join messages lm on lm.board_id = l.board_id and lm.n = (case when l.a = t.n then l.b else l.a end)
      where l.board_id = t.board_id and (l.a = t.n or l.b = t.n)
        and not lm.deleted and not lm.is_task and lm.channel <> ${TASK_SCOPE}::text
        and ${inScope} and ${readable(caller, board.id, "lm.channel")})`);
  }
  return sql.join(where, " and ");
}

/**
 * One page of tasks the caller can read, in the sort's order, with every filter and the access
 * rule in SQL before the limit; and the counts per status (every filter but status) and per
 * priority (every filter but priority). Each status group of the Tasks page pages on its own
 * with status=<id> and its own next.
 */
export async function listTasks(
  db: Reader,
  board: Board,
  caller: Caller,
  f: TaskFilters,
  now: number,
) {
  const limit = check.pageSize(f.limit);
  const statuses = statusList(f.status);
  const priorities = priorityList(f.priority);
  const sort = sortOf(f.sort);
  const after = f.next ? decodeTaskCursor(f.next, sort.length) : null;
  const base = taskFilterSql(board, caller, f);
  // One status (each status group of the Tasks page) is an equality, so Postgres reads the page
  // in order from that status's index (tasks_board_status_changed, migration 0013) and stops at
  // the limit; with any() of a list it sorts every row of the status first.
  const byStatus =
    statuses.length === 1
      ? sql`t.status = ${statuses[0]!}::text`
      : sql`t.status = any(${statuses}::text[])`;
  const byPriority = priorities === null ? sql`true` : sql`t.priority = any(${priorities}::int[])`;
  const from = sql`from tasks t join messages m on m.board_id = t.board_id and m.n = t.n`;
  const order = sql.join(sort.map((c) => sql.raw(`${c.expr} ${c.desc ? "desc" : "asc"}`)));
  const page = await db.many<Task>(
    sql`select t.* ${from}
        where ${base} and ${byStatus} and ${byPriority}
          ${after === null ? sql.empty : sql`and ${afterSql(sort, after)}`}
        order by ${order} limit ${limit + 1}`,
  );
  const shown = page.slice(0, limit);
  const last = shown.at(-1);
  const next =
    page.length > limit && last ? encodeTaskCursor(sort.map((c) => c.value(last))) : null;

  const statusRows = await db.many<{ status: TaskStatus; count: number }>(
    sql`select t.status, count(*)::int as count ${from}
        where ${base} and ${byPriority} group by t.status`,
  );
  const priorityRows = await db.many<{ priority: number; count: number }>(
    sql`select t.priority, count(*)::int as count ${from}
        where ${base} and ${byStatus} group by t.priority`,
  );
  const counts = {
    backlog: 0,
    todo: 0,
    in_progress: 0,
    in_review: 0,
    done: 0,
    canceled: 0,
    active: 0,
    all: 0,
  };
  for (const r of statusRows) {
    counts[r.status] += r.count;
    counts.all += r.count;
    if (ACTIVE_STATUSES.includes(r.status)) counts.active += r.count;
  }
  const priorityCounts = { none: 0, urgent: 0, high: 0, medium: 0, low: 0 };
  for (const r of priorityRows) {
    const id = PRIORITY_IDS[r.priority];
    if (id) priorityCounts[id] += r.count;
  }

  const rows = new BoardRows(db, board, caller);
  rows.addTasks(shown);
  await rows.load(shown.map((t) => t.n));
  const roots: Message[] = [];
  for (const t of shown) {
    const root = await rows.message(t.n);
    if (root) roots.push(root);
  }
  await rows.prepare(roots);
  const tasks = [];
  for (const root of roots) tasks.push(await summaryOf(db, board, root, now, caller, rows));
  return { tasks, cursor: cursorFor(board), next, counts, priorityCounts };
}

/**
 * Up to 100 open tasks the caller can read in each open status assigned to their principal, in
 * one query.
 */
async function assignedTasks(db: Reader, boardId: string, caller: Caller): Promise<Task[]> {
  return await db.many<Task>(
    sql`select t.* from unnest(${[...OPEN_STATUSES]}::text[]) with ordinality as s(status, i)
        cross join lateral (
          select * from tasks tk
          where tk.board_id = ${boardId} and tk.assignee = ${caller.principal}
            and tk.status = s.status and ${readable(caller, boardId, "tk.channel")}
          order by tk.created_at, tk.id limit 100
        ) t
        order by s.i, t.created_at, t.id`,
  );
}

/**
 * Which of these tasks someone else assigned or moved since the caller last read them: a
 * task.assigned or task.status_changed event not by the caller, after their thread mark last
 * moved or was touched (ops.ts touchMoved), or after they joined with no mark. The 0008
 * conversion's events and "assign the mover" never count.
 */
export async function movedSinceRead(
  db: Reader,
  boardId: string,
  caller: Caller,
  ns: readonly number[],
): Promise<Set<number>> {
  if (ns.length === 0) return new Set();
  const rows = await db.many<{ n: number }>(
    sql`select distinct e.subject as n from events e
        left join thread_reads r
          on r.board_id = e.board_id and r.root = e.subject and r.principal = ${caller.principal}
        where e.board_id = ${boardId} and e.subject = any(${[...ns]}::bigint[])
          and e.type in ('task.assigned', 'task.status_changed')
          and e.cause is distinct from ${CONVERTED}::text
          and e.cause is distinct from 'started'
          and (e.by is null or e.by ->> 'principal' <> ${caller.principal}::text)
          and e.at > coalesce(r.updated_at, ${unreadSince(caller.since)}::bigint)`,
  );
  return new Set(rows.map((r) => r.n));
}

// ---------- events ----------

/** Payload lists of task IDs that name blockers: each is cut to the tasks the caller can read. */
const BLOCKER_LISTS = ["needs", "blockedBy", "added", "removed"];

/**
 * An event as the caller may see it: no blockers they cannot read, and no claim token hash. The
 * log holds none since migrations/0012_drop_task_claims.sql; reads drop the key anyway, so a hash
 * never reaches a reader.
 */
async function publicEvent(
  db: Reader,
  board: Board,
  caller: Caller,
  e: BoardEvent,
  cache: NeedCache,
) {
  const { tokenSha256: _hidden, ...payload } = (e.payload ?? {}) as Record<string, unknown>;
  if (e.type.startsWith("task.")) {
    for (const key of BLOCKER_LISTS) {
      const list = payload[key];
      if (Array.isArray(list)) {
        payload[key] = await readableNeeds(db, board, caller, list.map(String), cache);
      }
    }
  }
  return {
    seq: e.seq,
    type: e.type,
    at: e.at,
    by: e.by,
    subject: e.subject === null ? null : String(e.subject),
    channel: e.channel === null ? null : viewChannel(e.channel),
    payload,
    cause: e.cause,
  };
}

const LINK_EVENTS = ["link.added", "link.removed", "task.moved"];

/** The two roots a link or move event names, as numbers. */
function eventEnds(e: BoardEvent): number[] {
  if (!LINK_EVENTS.includes(e.type)) return [];
  const payload = e.payload as Record<string, unknown>;
  return [Number(payload.from), Number(payload.to)];
}

/** A link or move event's end ("from" or "to") as a message number, or NULL. */
function eventEndSql(key: "from" | "to"): SqlQuery {
  const value = sql.raw(`(e.payload ->> '${key}')`);
  return sql`(case when ${value} ~ '^[0-9]{1,15}$' then ${value}::bigint end)`;
}

/**
 * The conditions an event row must meet to be shown, in SQL, in two parts. `filters` are the
 * caller's filters: cheap, so they pick the events a page looks at. `access` is the access rule,
 * checked on those events before the page's limit, so hidden events never use up a page. An
 * event with no channel is board-wide: shown unless a channel filter is set. A link or move
 * event also needs both its ends readable. skipConverted leaves out the history 0008 wrote when
 * tasks got statuses (cause converted).
 */
function eventWhere(
  caller: Caller,
  board: Board,
  f: {
    all?: boolean;
    scope: { path: string; subtree: boolean } | null;
    kind?: string;
    types?: string[];
    subject?: number;
    skipConverted?: boolean;
  },
): { filters: SqlQuery; access: SqlQuery } {
  const where: SqlQuery[] = [sql`e.board_id = ${board.id}`];
  if (f.skipConverted) where.push(sql`e.cause is distinct from ${CONVERTED}::text`);
  if (f.scope) {
    where.push(
      f.scope.subtree
        ? sql`(e.channel = ${f.scope.path}::text or starts_with(e.channel, ${`${f.scope.path}/`}::text))`
        : sql`e.channel = ${f.scope.path}::text`,
    );
  }
  if (f.kind === "messages") {
    where.push(sql`(starts_with(e.type, 'message.') or starts_with(e.type, 'reaction.'))`);
  } else if (f.kind === "tasks") {
    where.push(sql`starts_with(e.type, 'task.')`);
  }
  if (f.types && f.types.length > 0) {
    const exact = f.types.filter((t) => !t.endsWith(".*"));
    const starts = f.types.filter((t) => t.endsWith(".*")).map((t) => t.slice(0, -1));
    where.push(
      sql`(e.type = any(${exact}::text[])
           or exists (select 1 from unnest(${starts}::text[]) as tp(p) where starts_with(e.type, tp.p)))`,
    );
  }
  if (f.subject !== undefined) where.push(sql`e.subject = ${bound(f.subject)}::bigint`);
  const end = (key: "from" | "to") =>
    sql`exists (
      select 1 from messages le
      where le.board_id = e.board_id and le.n = ${eventEndSql(key)}
        and ${readable(caller, board.id, "le.channel")}
    )`;
  const access = sql`${readable(caller, board.id, "e.channel")}
    and (e.type not in (${sql.join(LINK_EVENTS.map((t) => sql`${t}::text`))})
         or (${end("from")} and ${end("to")}))`;
  return { filters: sql.join(where, " and "), access };
}

/**
 * Most events one activity or events call checks against the access rule, hidden ones
 * included. The check costs a few microseconds an event, so this bounds a call's cost when the
 * caller can read almost nothing. A page that stops here comes back short, with a cursor past
 * every event it checked.
 */
export const EVENT_SCAN = 10_000;

/**
 * Reads, for a page of events, the messages they name (subjects and link ends), the roots of
 * the replies among them, and the task rows of the tasks among them.
 */
async function prepareEvents(rows: BoardRows, events: readonly BoardEvent[]): Promise<void> {
  if (events.length === 0) return;
  const ns = events.flatMap((e) => [...(e.subject === null ? [] : [e.subject]), ...eventEnds(e)]);
  await rows.load(ns);
  const messages: Message[] = [];
  for (const n of ns) {
    const m = await rows.message(n);
    if (m) messages.push(m);
  }
  await rows.load(messages.flatMap((m) => (m.re === null ? [] : [m.re])));
  await rows.loadTasks(messages.flatMap((m) => (m.isTask ? [m.n] : [])));
  // A message with no text shows its files as its excerpt.
  await rows.loadFiles(messages.flatMap((m) => (!m.deleted && m.text.trim() === "" ? [m.n] : [])));
}

export async function activity(
  db: Reader,
  board: Board,
  caller: Caller,
  f: { before?: number; limit?: number; all?: boolean; kind?: string; channel?: string },
) {
  const limit = check.pageSize(f.limit);
  const scope = check.channelScope(f.channel);
  const out = [];
  const rows = new BoardRows(db, board, caller);
  const needCache = rows.needs;
  const below = f.before === undefined ? undefined : bound(f.before);
  // One page of the events the caller may see, newest first: every filter and the access rule
  // run in SQL, over at most the newest EVENT_SCAN events that match the filters.
  // The default view leaves out the 0008 conversion's events; all shows them.
  const where = eventWhere(caller, board, {
    all: f.all,
    scope,
    kind: f.kind,
    skipConverted: !f.all,
  });
  const matching = sql`${where.filters}
    ${below === undefined ? sql.empty : sql`and e.seq < ${below}::bigint`}`;
  const page = await db.many<BoardEvent>(
    sql`select e.* from (
          select e.* from events e where ${matching} order by e.seq desc limit ${EVENT_SCAN}
        ) e
        where ${where.access}
        order by e.seq desc limit ${limit}`,
  );
  // A full page ends at its last event. A short one ends at the oldest event it checked, when
  // the scan stopped before the oldest matching event; otherwise there is nothing older.
  const older =
    page.length >= limit
      ? page.at(-1)!.seq
      : ((
          await db.maybe<{ seq: number }>(
            sql`select e.seq from events e where ${matching}
                order by e.seq desc offset ${EVENT_SCAN - 1} limit 1`,
          )
        )?.seq ?? null);
  await prepareEvents(rows, page);
  for (const e of page) {
    let message: z.infer<typeof activityRowV>["message"] = null;
    if (e.subject !== null) {
      const m = await rows.message(e.subject);
      if (m) {
        const task = m.isTask ? await rows.task(m.n) : null;
        message = await withRelations(
          db,
          board,
          caller,
          {
            id: String(m.n),
            re: m.re === null ? null : String(m.re),
            title:
              m.re === null
                ? m.deleted
                  ? ""
                  : (m.title ?? (titleOf(m.text) || `#${m.n}`))
                : titleOf(m.text),
            kind: await activityKind(rows, m),
            excerpt: await excerptOf(rows, m, m.text),
            deleted: m.deleted,
            ...(task ? { task: taskView(task) } : {}),
          },
          task,
          needCache,
        );
      }
    }
    const other = await activityOther(rows, caller, e);
    out.push({
      event: await publicEvent(db, board, caller, e, needCache),
      message,
      ...(other ? { other } : {}),
    });
  }
  return { rows: out, older, cursor: cursorFor(board) };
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
  const cache = needCache();
  // Every filter and the access rule run in SQL, over at most the next EVENT_SCAN events that
  // match the filters, so the page holds only events the caller may see. The 0008
  // conversion's events never wake a waiting agent.
  const where = eventWhere(caller, board, {
    all: f.all,
    scope,
    types: f.types,
    subject: f.subject,
    skipConverted: true,
  });
  const matching = sql`${where.filters} and e.seq > ${bound(after)}::bigint`;
  const rows = await db.many<BoardEvent>(
    sql`select e.* from (
          select e.* from events e where ${matching} order by e.seq limit ${EVENT_SCAN}
        ) e
        where ${where.access}
        order by e.seq limit ${limit}`,
  );
  const events = [];
  for (const e of rows) events.push(await publicEvent(db, board, caller, e, cache));
  // The cursor moves past skipped events. A full page ends at its last event, since more may
  // follow. A short page whose scan stopped early ends at the newest event it checked. Any
  // other short page saw every event up to the board's newest, read in this read's one
  // snapshot with the board row (boardFor), so the cursor is the board's newest event.
  let seq: number;
  if (rows.length >= limit) {
    seq = rows.at(-1)!.seq;
  } else {
    const edge = await db.maybe<{ seq: number }>(
      sql`select e.seq from events e where ${matching}
          order by e.seq offset ${EVENT_SCAN - 1} limit 1`,
    );
    seq = edge ? edge.seq : Math.max(after, board.nextSeq - 1);
  }
  return { events, cursor: `${board.key}:${seq}` };
}

// ---------- inbox ----------

/** Most mention threads the inbox lists. */
const INBOX_MENTION_THREADS = 30;

/**
 * The caller's last 200 mention rows on a board in threads they can read, newest first. A row
 * from before mention rows kept their channel is checked through its root's channel. Someone
 * mentioning themselves is never an Inbox item, so rows written by the actor they name are left out.
 */
async function mentionRows(db: Reader, boardId: string, caller: Caller): Promise<Mention[]> {
  return await db.many<Mention>(
    sql`select mn.* from mentions mn
        left join messages r on r.board_id = mn.board_id and r.n = mn.root
        where mn.principal = ${caller.principal} and mn.board_id = ${boardId}
          and mn.by <> mn.actor
          and coalesce(mn.channel, r.channel) is not null
          and ${readable(caller, boardId, "coalesce(mn.channel, r.channel)")}
        order by mn.at desc, mn.n desc, mn.id desc limit 200`,
  );
}

/** The newest row per thread, newest first. */
function newestPerThread(rows: readonly Mention[]): Mention[] {
  const seen = new Set<number>();
  const newest: Mention[] = [];
  for (const row of rows) {
    if (seen.has(row.root)) continue;
    seen.add(row.root);
    newest.push(row);
  }
  return newest;
}

/**
 * The caller's newest mention per thread, newest first, from their last 200 mention rows on
 * this board, and a check for whether one is unread. A mention is read once the thread's mark
 * (or, for a mention in a new thread, the channel's mark) reaches it; with no mark, only
 * mentions after unreadSince (read state's release or when you joined) are unread. Your own
 * mentions are never unread. Every thread mark the rows need is read in one query.
 */
async function mentionThreads(
  db: Reader,
  board: Board,
  caller: Caller,
  marks: ReturnType<typeof markCache>,
  channelMarks?: Map<string, number>,
) {
  const newest = newestPerThread(await mentionRows(db, board.id, caller));
  await marks.load(newest.map((row) => row.root));
  const channels = channelMarks ?? (await channelReadsFor(db, board.id, caller.principal));
  const unread = async (row: Mention): Promise<boolean> => {
    if (row.by === caller.actor) return false;
    const list: number[] = [];
    const thread = await marks.mark(row.root);
    if (thread !== null) list.push(thread);
    const channel =
      row.n === row.root && row.channel !== null ? channels.get(row.channel) : undefined;
    if (channel !== undefined) list.push(channel);
    return list.length === 0 ? row.at > unreadSince(caller.since) : row.n > Math.max(...list);
  };
  return { rows: newest, unread };
}

/** Is the thread under this root unread for the caller? */
async function threadUnread(
  mark: (root: number) => Promise<number | null>,
  root: Message,
  caller: Caller,
): Promise<boolean> {
  return isUnread(root.lastPostN, root.lastActivityAt, await mark(root.n), caller.since);
}

export async function inbox(db: Reader, board: Board, caller: Caller, now: number) {
  const marks = markCache(db, board.id, caller.principal);
  const rows = new BoardRows(db, board, caller);
  const unreadRoots = new Set<number>();
  const toItem = async (n: number, moved = false) => {
    const m = await rows.message(n);
    if (!m || !can(caller, m.channel, "read")) return null;
    const unread = moved || (await threadUnread(marks.mark, m, caller));
    if (unread) unreadRoots.add(m.n);
    return { ...(await summaryOf(db, board, m, now, caller, rows)), unread };
  };
  /** Reads the roots of these tasks, their thread marks and their summaries' rows together. */
  const prepareTasks = async (tasks: readonly Task[]) => {
    rows.addTasks(tasks);
    const ns = tasks.map((t) => t.n);
    await rows.load(ns);
    await marks.load(ns);
    const roots: Message[] = [];
    for (const n of ns) {
      const m = await rows.message(n);
      if (m && can(caller, m.channel, "read")) roots.push(m);
    }
    await rows.prepare(roots);
  };

  const mentions = [];
  const mentioned = await mentionThreads(db, board, caller, marks);
  for (let i = 0; i < mentioned.rows.length; i++) {
    if (mentions.length >= INBOX_MENTION_THREADS) break;
    if (i % INBOX_MENTION_THREADS === 0) {
      // The next rows' roots and messages, and their summaries' rows, read together.
      const next = mentioned.rows.slice(i, i + INBOX_MENTION_THREADS);
      await rows.load(next.flatMap((row) => [row.root, row.n]));
      const roots: Message[] = [];
      for (const row of next) {
        const root = await rows.message(row.root);
        if (root && can(caller, root.channel, "read")) roots.push(root);
      }
      await rows.prepare(roots);
    }
    const row = mentioned.rows[i]!;
    const root = await rows.message(row.root);
    if (!root || !can(caller, root.channel, "read")) continue;
    const source = row.n === row.root ? root : await rows.message(row.n);
    const unread = await mentioned.unread(row);
    if (unread) unreadRoots.add(row.root);
    mentions.push({
      thread: await summaryOf(db, board, root, now, caller, rows),
      message: String(row.n),
      by: row.by,
      at: row.at,
      unread,
      excerpt: source ? await excerptOf(rows, source, plainText(source.text)) : "",
      messageId: String(row.n),
    });
  }

  const assignedRows = (await assignedTasks(db, board.id, caller)).sort((a, b) => a.n - b.n);
  await prepareTasks(assignedRows);
  const moved = await movedSinceRead(
    db,
    board.id,
    caller,
    assignedRows.map((t) => t.n),
  );
  const assigned = (await Promise.all(assignedRows.map((t) => toItem(t.n, moved.has(t.n))))).filter(
    (x) => x !== null,
  );
  const runItems = await inboxRunRows(db, board.id, caller);
  await prepareTasks(
    runItems.map((r) => r.task).filter((t, i, all) => all.findIndex((x) => x.n === t.n) === i),
  );
  const runs = [];
  for (const item of runItems) {
    const root = await rows.message(item.run.taskN);
    if (!root || root.deleted || !can(caller, root.channel, "read")) continue;
    unreadRoots.add(root.n);
    runs.push({
      thread: await summaryOf(db, board, root, now, caller, rows),
      run: runSummary(item.run),
      reason: item.reason,
      unread: true,
    });
  }
  return { mentions, assigned, runs, cursor: cursorFor(board), unreadCount: unreadRoots.size };
}

/** Most run items the Inbox lists, of each reason. */
export const INBOX_RUNS = 50;

/**
 * The Inbox's task run items (D150; docs/plans/board/04-tasks.md): **Run ended** for the sender
 * and the task's assignee, from a task's latest run once it ended, until one of them opens the
 * task (task_runs.seen_at); and **Waiting for you** while a run waits on a question it asked the
 * caller (the latest task.run_asked) and the caller has not replied in the task since. Only
 * people keep these, as they keep read state.
 */
async function inboxRunRows(
  db: Reader,
  boardId: string,
  caller: Caller,
): Promise<Array<{ run: TaskRun; task: Task; reason: "run_ended" | "waiting" }>> {
  if (!keepsReads(caller)) return [];
  const me = caller.principal;
  // From the board's unseen ended runs (task_runs_unseen), never from every task: a board with
  // no runs costs one index probe. Only a task's latest run counts.
  const ended = await db.many<TaskRun>(
    sql`select r.* from task_runs r
        join tasks t on t.board_id = r.board_id and t.n = r.task_n
        where r.board_id = ${boardId} and r.ended_at is not null and r.seen_at is null
          and (r.sent_by = ${me} or t.assignee = ${me})
          and not exists (
            select 1 from task_runs later
            where later.board_id = r.board_id and later.task_n = r.task_n
              and (coalesce(later.started_at, -1), later.id)
                > (coalesce(r.started_at, -1), r.id))
          and ${readable(caller, boardId, "t.channel")}
        order by r.ended_at desc limit ${INBOX_RUNS}`,
  );
  const waiting = await db.many<TaskRun>(
    sql`select r.* from task_runs r
        join tasks t on t.board_id = r.board_id and t.n = r.task_n
        cross join lateral (
          select e.payload from events e
          where e.board_id = r.board_id and e.subject = r.task_n and e.type = 'task.run_asked'
            and e.payload->>'run' = r.id::text
          order by e.seq desc limit 1
        ) w
        where r.board_id = ${boardId} and r.state = 'waiting' and r.ended_at is null
          and ${readable(caller, boardId, "t.channel")}
          and w.payload->>'asked' = ${me}
          and not exists (
            select 1 from messages m
            where m.board_id = r.board_id and m.re = r.task_n and not m.deleted
              and m.author->>'principal' = ${me}
              and m.n > coalesce((w.payload->>'message')::bigint, 0))
        order by r.task_n desc limit ${INBOX_RUNS}`,
  );
  const ns = [...new Set([...waiting, ...ended].map((r) => r.taskN))];
  if (ns.length === 0) return [];
  const tasks = new Map(
    (
      await db.many<Task>(
        sql`select * from tasks where board_id = ${boardId} and n = any(${ns}::bigint[])`,
      )
    ).map((t) => [t.n, t]),
  );
  const items: Array<{ run: TaskRun; task: Task; reason: "run_ended" | "waiting" }> = [];
  for (const [list, reason] of [
    [waiting, "waiting"],
    [ended, "run_ended"],
  ] as const) {
    for (const run of list) {
      const task = tasks.get(run.taskN);
      if (task) items.push({ run, task, reason });
    }
  }
  return items;
}

/** The tasks whose run items the Inbox lists, for "Mark all read" (inboxRoots). */
async function inboxRunRoots(db: Reader, boardId: string, caller: Caller): Promise<number[]> {
  return (await inboxRunRows(db, boardId, caller)).map((r) => r.run.taskN);
}

/**
 * The roots of the threads the inbox lists (mentions, assigned), for "Mark all read". It reads only the task and mention index rows that name them, and the root of a
 * mention row from before mention rows kept their channel; no summaries, so it stays light
 * enough to run inside the mark mutation.
 */
export async function inboxRoots(db: Reader, boardId: string, caller: Caller): Promise<number[]> {
  const roots = new Set<number>();
  for (const t of await assignedTasks(db, boardId, caller)) roots.add(t.n);
  const newest = newestPerThread(await mentionRows(db, boardId, caller));
  for (const row of newest.slice(0, INBOX_MENTION_THREADS)) roots.add(row.root);
  for (const n of await inboxRunRoots(db, boardId, caller)) roots.add(n);
  return [...roots];
}

// ---------- the viewer's channel timeline, sidebar and pickers ----------

/**
 * Everything the sidebar shows, in one query. Channels are the ones you are in: every
 * everyone channel you can read, and the members-only channels you are a member of. Both rules
 * run in SQL, before the limit; then every listed path's private channels load in one query,
 * for openTo.
 */
export async function sidebar(db: Reader, board: Board, caller: Caller) {
  const shown = await db.many<Channel>(
    sql`select * from channels c
        where c.board_id = ${board.id} and ${readable(caller, board.id, "c.path")}
          and (c.member_count is null or exists (
            select 1 from channel_members cm
            where cm.board_id = c.board_id and cm.channel = c.path
              and cm.principal = ${caller.principal}
          ))
        order by c.path collate "C" limit 1000`,
  );
  const marks = await channelReadsFor(db, board.id, caller.principal);
  // Typed by the validator, whose new fields are optional so the web app can build rows.
  // No per-channel counters (threadCount, lastActivityAt): every reply changes them, and the
  // sidebar would then change for everyone on every reply. Every channel's newest live root
  // (of its newest 10) and its count of mentions after your mark (of the first 100) come from
  // one query.
  const paths = shown.map((c) => c.path);
  await loadPaths(db, caller.access!, paths);
  const facts =
    shown.length === 0
      ? []
      : await db.many<{
          path: string;
          mentions: number;
          lastN: number | null;
          lastCreatedAt: number | null;
          lastActor: string | null;
        }>(
          sql`select c.path,
              (select count(*)::int from (
                  select m.n, m.root, m.by, m.at from mentions m
                  where m.principal = ${caller.principal} and m.board_id = ${board.id}
                    and m.channel = c.path and (c.mark is null or m.n > c.mark)
                  order by m.n, m.id limit 100
                ) r
                where r.n = r.root and r.by <> ${caller.actor}
                  and (c.mark is not null or r.at > ${unreadSince(caller.since)}::bigint)
              ) as mentions,
              newest.n as last_n, newest.created_at as last_created_at,
              newest.author ->> 'actor' as last_actor
            from unnest(${paths}::text[], ${paths.map((p) => marks.get(p) ?? null)}::bigint[])
              as c(path, mark)
            left join lateral (
              select t.n, t.created_at, t.author from (
                select n, created_at, author, deleted from messages
                where board_id = ${board.id} and channel = c.path and re is null
                order by n desc limit 10
              ) t
              where not t.deleted
              order by t.n desc limit 1
            ) newest on true`,
        );
  const factsOf = new Map(facts.map((x) => [x.path, x]));
  const channels: z.infer<typeof sidebarChannelV>[] = shown.map((c) => {
    const mark = marks.get(c.path) ?? null;
    const fact = factsOf.get(c.path);
    const lastN = fact?.lastN ?? null;
    const unread =
      lastN !== null &&
      fact?.lastActor !== caller.actor &&
      isUnread(lastN, fact?.lastCreatedAt ?? 0, mark, caller.since);
    return {
      path: c.path,
      unread,
      mentions: fact?.mentions ?? 0,
      readThroughN: mark,
      lastRootN: lastN,
      kind: kindOf(c),
      visibility: visibilityOf(c),
      openTo: openTo(caller.access!, c.path),
    };
  });

  const openTasks = await db.one<{ assignedToMe: number; active: number }>(
    sql`select count(*)::int as active,
          (count(*) filter (where tk.assignee = ${caller.principal}::text))::int as assigned_to_me
        from tasks tk
        where tk.board_id = ${board.id} and tk.status = any(${[...ACTIVE_STATUSES]}::text[])
          and ${readable(caller, board.id, "tk.channel")}`,
  );

  // The same threads the inbox lists, so the badge matches the list.
  let unreadMentions = 0;
  const mentioned = await mentionThreads(
    db,
    board,
    caller,
    markCache(db, board.id, caller.principal),
    marks,
  );
  for (const row of mentioned.rows.slice(0, INBOX_MENTION_THREADS)) {
    if (await mentioned.unread(row)) unreadMentions++;
  }

  // The same assigned tasks the inbox lists, unread by the same rule.
  const assignedRows = await assignedTasks(db, board.id, caller);
  const moved = await movedSinceRead(
    db,
    board.id,
    caller,
    assignedRows.map((t) => t.n),
  );
  const assignedMarks = markCache(db, board.id, caller.principal);
  await assignedMarks.load(assignedRows.map((t) => t.n));
  const assignedRoots = await db.many<Message>(
    sql`select * from messages
        where board_id = ${board.id} and n = any(${assignedRows.map((t) => t.n)}::bigint[])`,
  );
  let unreadAssigned = 0;
  for (const root of assignedRoots) {
    if (moved.has(root.n) || (await threadUnread(assignedMarks.mark, root, caller))) {
      unreadAssigned++;
    }
  }

  return {
    channels,
    openTasks: { assignedToMe: openTasks.assignedToMe, active: openTasks.active },
    unreadMentions,
    unreadAssigned,
    unreadRuns: (await inboxRunRows(db, board.id, caller)).length,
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
 * Load-test people and their agents are listed only for their own board (lib/people.ts
 * listedOn); with no board, never.
 */
export async function mentionables(db: Reader, boardId: string | null) {
  const people = await db.many<Person>(
    sql`select * from people p where ${listedOn(boardId)}
        order by created_at, id limit ${MENTIONABLE_PEOPLE + 1}`,
  );
  if (people.length > MENTIONABLE_PEOPLE) {
    fail("too_large", `The board has more than ${MENTIONABLE_PEOPLE} people to list.`);
  }
  const byHandle = new Map(people.map((p) => [p.handle, p]));
  const persons = people
    .filter((p) => p.disabledAt === null)
    .map((p) => ({
      actor: `user:${p.handle}`,
      principal: `user:${p.handle}`,
      profile: null,
      handle: p.handle,
      kind: "person" as const,
      name: p.name,
    }))
    .sort(byName);
  const actorsOfKind = (kind: "agent" | "service") =>
    db.many<Actor>(
      sql`select * from actors a where kind = ${kind} and ${actorListedOn(boardId)}
          order by handle collate "C", first_seen_at, id limit ${MENTIONABLE_ACTORS}`,
    );
  const [agentRows, serviceRows] = await Promise.all([
    actorsOfKind("agent"),
    actorsOfKind("service"),
  ]);
  const row = (a: Actor) => {
    let owner: string;
    if (a.principal.startsWith("user:")) {
      const person = byHandle.get(a.principal.slice("user:".length));
      if (!person || person.disabledAt !== null) return null;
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
  const listed = (rows: Actor[]) =>
    rows
      .map(row)
      .filter((x) => x !== null)
      .sort(byName);
  return [...persons, ...listed(agentRows), ...listed(serviceRows)];
}

async function activityOther(
  rows: BoardRows,
  caller: Caller,
  e: BoardEvent,
): Promise<z.infer<typeof activityRowV>["other"]> {
  if (!LINK_EVENTS.includes(e.type)) return undefined;
  const payload = e.payload as Record<string, unknown>;
  const n = Number(payload.from) === e.subject ? Number(payload.to) : Number(payload.from);
  if (!Number.isSafeInteger(n) || n < 1) return undefined;
  const m = await rows.message(n);
  if (!m || m.deleted || !can(caller, m.channel, "read")) return undefined;
  const task = m.isTask ? await rows.task(m.n) : null;
  return {
    id: String(m.n),
    kind: m.isTask || isTaskScope(m.channel) ? "task" : "thread",
    title: m.title ?? (titleOf(m.text) || `#${m.n}`),
    channel: viewChannel(m.channel),
    ...(task ? { status: task.status } : {}),
  };
}

/**
 * An activity or inbox excerpt: the message's text, or for a live message with no text, its files
 * ("Shared report.pdf", "Shared 3 files"). At most 280 characters.
 */
async function excerptOf(rows: BoardRows, m: Message, text: string): Promise<string> {
  if (m.deleted || text.trim() !== "") return text.slice(0, 280);
  return filesExcerpt(await rows.filesOf(m.n)).slice(0, 280);
}

async function activityKind(rows: BoardRows, m: Message): Promise<"task" | "thread"> {
  const root = m.re === null ? m : await rows.message(m.re);
  return root && (root.isTask || isTaskScope(root.channel)) ? "task" : "thread";
}

// ---------- link suggestions ----------

/** The most recently opened roots the link picker suggests. */
export const SUGGESTED_RECENT = 5;
/** The most tasks of a root's linked threads the link picker suggests. */
export const SUGGESTED_RELATED = 20;

/** A root as the link picker lists it. */
export type LinkCandidate = z.infer<typeof linkCandidateV>;

async function candidateOf(
  rows: BoardRows,
  caller: Caller,
  n: number,
): Promise<LinkCandidate | null> {
  const m = await rows.message(n);
  if (!m || m.deleted || m.re !== null || !can(caller, m.channel, "read")) return null;
  const task = m.isTask ? await rows.task(n) : null;
  return {
    id: String(n),
    kind: m.isTask || isTaskScope(m.channel) ? "task" : "thread",
    title: m.title ?? (titleOf(m.text) || `#${n}`),
    channel: viewChannel(m.channel),
    ...(task ? { status: task.status } : {}),
  };
}

/**
 * What the link picker suggests before the person types (D154): recent, the roots the person
 * opened last (the web app keeps their numbers and sends them newest first), as far as the caller
 * can still read them; and related, the tasks linked to the threads `root` links to, newest
 * first, without `root` itself and the roots it already links to. A root the caller cannot read
 * (or a reply, or a deleted root) suggests no related tasks.
 */
export async function linkSuggestions(
  db: Reader,
  board: Board,
  caller: Caller,
  root: number | null,
  recent: readonly number[],
): Promise<{ recent: LinkCandidate[]; related: LinkCandidate[] }> {
  if (root !== null && !storable(root)) root = null;
  const recentNs = [...new Set(recent)].filter((n) => storable(n) && n !== root);
  // Only a root the caller can read suggests its neighbours: otherwise the list would show that
  // a private root exists and which tasks it links to.
  const from = root === null ? null : await readRoot(db, board, caller, root);
  const readableRoot = from !== null && from.n === root && !from.deleted;
  const relatedRows =
    root === null || !readableRoot
      ? []
      : await db.many<{ n: number }>(
          sql`with threads as (
                select m.n from links l
                join messages m on m.board_id = l.board_id
                  and m.n = case when l.a = ${root} then l.b else l.a end
                where l.board_id = ${board.id} and (l.a = ${root} or l.b = ${root})
                  and not m.is_task and not m.deleted and m.re is null
                  and ${readable(caller, board.id, "m.channel")}
              ), ends as (
                select case when l.a = t.n then l.b else l.a end as n
                from threads t
                join links l on l.board_id = ${board.id} and (l.a = t.n or l.b = t.n)
              )
              select distinct e.n from ends e
              join messages m on m.board_id = ${board.id} and m.n = e.n
              where m.is_task and not m.deleted and e.n <> ${root}
                and ${readable(caller, board.id, "m.channel")}
                and not exists (
                  select 1 from links x where x.board_id = ${board.id}
                    and x.a = least(e.n, ${root}::bigint) and x.b = greatest(e.n, ${root}::bigint)
                )
              order by e.n desc limit ${SUGGESTED_RELATED}`,
        );
  const relatedNs = relatedRows.map((r) => r.n);
  const rows = new BoardRows(db, board, caller);
  await rows.load([...recentNs, ...relatedNs]);
  await rows.loadTasks([...recentNs, ...relatedNs]);
  const recentViews: LinkCandidate[] = [];
  for (const n of recentNs) {
    if (recentViews.length >= SUGGESTED_RECENT) break;
    const view = await candidateOf(rows, caller, n);
    if (view) recentViews.push(view);
  }
  const relatedViews: LinkCandidate[] = [];
  for (const n of relatedNs) {
    const view = await candidateOf(rows, caller, n);
    if (view) relatedViews.push(view);
  }
  return { recent: recentViews, related: relatedViews };
}
