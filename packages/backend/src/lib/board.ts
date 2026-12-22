// Shared board helpers: loading a board, appending to its log, and building the views
// that the viewer and the HTTP API return.
import type * as z from "zod";

import type {
  Board,
  FileRow,
  IdempotencyKey,
  Message,
  Task,
  TaskRun,
  TaskStatus,
} from "../db/rows";
import { type Db, sql } from "../db/sql";
import type { MutationCtx } from "../functions";
import { boardTopic, personTopic } from "../realtime";
import type { LiveHint } from "../realtime-channels";
import { getRuntime } from "../runtime";
import { isTaskScope, viewChannel } from "./scope";
import { titleOf } from "./text";
import { loadPaths, readableSql, systemAccess } from "./access";
import type { Caller } from "./caller";
import { reactionGlyphs } from "./emoji";
import { fail } from "./errors";
import { fileView, type FileView } from "./files";
import { isOpenStatus, priorityId } from "./taskStatus";
import type { taskViewV } from "./validators";

type Reader = Db;

export interface Author {
  actor: string;
  principal: string;
  profile: string | null;
}

/**
 * How a function reaches a board. `direct: true` lets it reach a direct board (a direct message
 * conversation, D152): only the functions on the direct board allowlist pass it (lib/direct.ts
 * DIRECT_FUNCTIONS). Every other function answers board_not_found for a direct board, as if it
 * did not exist. Membership is checked where the caller is built for the board (lib/caller.ts
 * withAccess, directGate).
 */
export interface BoardReach {
  direct?: boolean;
}

function reachable(board: Board | null, reach: BoardReach): board is Board {
  return board !== null && (board.kind !== "direct" || reach.direct === true);
}

export async function findBoard(db: Reader, name: string, reach: BoardReach = {}): Promise<Board> {
  const key = name.toLowerCase();
  const board = await db.maybe<Board>(sql`select * from boards where key = ${key}`);
  if (!reachable(board, reach)) fail("board_not_found", `No board named ${name}.`);
  return board;
}

/**
 * Finds a board and locks its row until the transaction ends. Every board write takes it before
 * it reads anything else of the board, so writes to one board run one after the other: the next
 * waits here, then (read committed, lib/functions.ts) reads the board as the last one left it.
 */
export async function lockBoard(db: Db, name: string, reach: BoardReach = {}): Promise<Board> {
  const key = name.toLowerCase();
  const board = await db.maybe<Board>(sql`select * from boards where key = ${key} for update`);
  if (!reachable(board, reach)) fail("board_not_found", `No board named ${name}.`);
  return board;
}

/** lockBoard by the board's ID, for system writes; null when the board is gone. */
export async function lockBoardById(db: Db, id: string): Promise<Board | null> {
  return await db.maybe<Board>(sql`select * from boards where id = ${id} for update`);
}

/** A board's ID by its name, for writes that only need the ID (read marks). */
export async function boardIdFor(
  db: Reader,
  name: string,
  reach: BoardReach = {},
): Promise<string> {
  return (await boardRefFor(db, name, reach)).id;
}

/**
 * boardIdFor with the board's kind. A direct board only with `direct: true`; its kind comes back
 * so the caller can check membership (lib/caller.ts directGate).
 */
export async function boardRefFor(
  db: Reader,
  name: string,
  reach: BoardReach = {},
): Promise<{ id: string; kind: "board" | "direct" }> {
  const row = await db.maybe<{ id: string; kind: "board" | "direct" | null }>(
    sql`select id, kind from boards where key = ${name.toLowerCase()}`,
  );
  const kind = row?.kind ?? "board";
  if (!row || (kind === "direct" && reach.direct !== true)) {
    fail("board_not_found", `No board named ${name}.`);
  }
  return { id: row.id, kind };
}

export async function findMessage(db: Reader, board: Board, n: number): Promise<Message> {
  const message = await db.maybe<Message>(
    sql`select * from messages where board_id = ${board.id} and n = ${n}`,
  );
  if (!message) fail("message_not_found", `No message #${n}.`);
  return message;
}

export async function findTask(db: Reader, board: Board, n: number): Promise<Task | null> {
  return await db.maybe<Task>(sql`select * from tasks where board_id = ${board.id} and n = ${n}`);
}

/**
 * One write to one board. Every mutation that changes board content goes through this. Its
 * events take the board's next sequence numbers; commit() stores the counters and tells the
 * board's open tabs that something changed. Two writes to one board conflict on the boards row,
 * so Postgres runs one of them again (src/db/database.ts).
 */
export class BoardWrite {
  readonly now: number;
  /** tokenId: the API token that called, when one did (lib/functions.ts apiMutation). */
  readonly ctx: MutationCtx & { tokenId?: string };
  readonly board: Board;
  readonly caller: Caller;
  private seq: number;
  private nextMessage: number;

  constructor(ctx: MutationCtx & { tokenId?: string }, board: Board, caller: Caller) {
    if (!caller.access) throw new Error("A board write needs the caller's channel access.");
    this.ctx = ctx;
    this.board = board;
    this.caller = caller;
    this.now = Date.now();
    this.seq = board.nextSeq;
    this.nextMessage = board.nextMessage;
  }

  get by(): Author {
    return {
      actor: this.caller.actor,
      principal: this.caller.principal,
      profile: this.caller.profile,
    };
  }

  get db() {
    return this.ctx.db;
  }

  /**
   * Loads these paths into the caller's access cache (lib/access.ts loadPaths), so can(), need()
   * and hidden() may answer for them. Paths already loaded cost nothing.
   */
  async see(...paths: string[]): Promise<void> {
    await loadPaths(this.ctx.db, this.caller.access!, paths);
  }

  takeMessageNumber(): number {
    return this.nextMessage++;
  }

  async event(
    type: string,
    opts: {
      subject?: number | null;
      channel?: string | null;
      payload?: Record<string, unknown>;
      cause?: string | null;
      system?: boolean;
    } = {},
  ): Promise<number> {
    const seq = this.seq++;
    await this.ctx.db.insert("events", {
      boardId: this.board.id,
      seq,
      type,
      at: this.now,
      by: opts.system ? null : this.by,
      subject: opts.subject ?? null,
      channel: opts.channel ?? null,
      payload: opts.payload ?? {},
      cause: opts.cause ?? null,
    });
    return seq;
  }

  /** The sequence number the next event will take. */
  peekSeq(): number {
    return this.seq;
  }

  /**
   * Runs `fn` in a savepoint. When it throws, its writes and the event numbers it took are
   * undone and the error is thrown again; the rest of the write goes on (changing many tasks at
   * once, lib/tasks.ts updateTasks).
   */
  async savepoint<T>(fn: () => Promise<T>): Promise<T> {
    const seq = this.seq;
    const nextMessage = this.nextMessage;
    await this.ctx.db.exec(sql`savepoint board_write_item`);
    try {
      const out = await fn();
      await this.ctx.db.exec(sql`release savepoint board_write_item`);
      return out;
    } catch (error) {
      await this.ctx.db.exec(sql`rollback to savepoint board_write_item`);
      this.seq = seq;
      this.nextMessage = nextMessage;
      throw error;
    }
  }

  /**
   * The same write as another caller, on the board's counters as they are now: for what the
   * server writes as a task run's actor inside a person's or the system's write (lib/taskRuns.ts).
   * Call join() with it afterwards, so this write's counters move past what it took.
   */
  fork(caller: Caller): BoardWrite {
    const board = { ...this.board, nextSeq: this.seq, nextMessage: this.nextMessage };
    return new BoardWrite(this.ctx, board, caller);
  }

  /** Takes back the counters of a fork(): its events and messages are part of this write. */
  join(fork: BoardWrite): void {
    this.seq = fork.seq;
    this.nextMessage = fork.nextMessage;
  }

  async commit(): Promise<void> {
    if (this.seq !== this.board.nextSeq || this.nextMessage !== this.board.nextMessage) {
      await this.ctx.db.patch("boards", this.board.id, {
        nextSeq: this.seq,
        nextMessage: this.nextMessage,
      });
      this.ctx.changed(boardTopic(this.board.key));
      // A direct message conversation sends each member's own channel a hint too, so the
      // Direct messages section of whatever board they are on fetches its list again, and
      // nothing else (D152). Nothing is published on any working board.
      if (this.board.kind === "direct") await hintDirectMembers(this.ctx, this.board);
    }
  }
}

/**
 * After the commit, sends { kind: "direct", board } on the own channel (realtime.ts personTopic)
 * of each member of a direct board, or only of `only`'s principals: their conversation changed.
 * A hint, not a "changed" event, so their tabs fetch only their conversations, never the whole
 * board page they are on.
 */
export async function hintDirectMembers(
  ctx: Pick<MutationCtx, "db" | "after">,
  board: Pick<Board, "id" | "key">,
  only?: readonly string[],
): Promise<void> {
  const principals =
    only ??
    (
      await ctx.db.many<{ principal: string }>(
        sql`select principal from direct_members where board_id = ${board.id}::uuid
            order by principal limit 20`,
      )
    ).map((member) => member.principal);
  const hint: LiveHint = { kind: "direct", board: board.key };
  for (const principal of principals) {
    const channel = personTopic(principal.slice(principal.indexOf(":") + 1));
    ctx.after(async () => await getRuntime().publishHint?.(channel, hint));
  }
}

/** A system write, such as a board recovery run by hand. Events it appends carry by: null. */
export class SystemWrite extends BoardWrite {
  constructor(ctx: MutationCtx, board: Board) {
    super(ctx, board, {
      principal: "board",
      profile: null,
      actor: "board",
      kind: "service",
      role: null,
      grants: [],
      handle: "board",
      access: systemAccess(),
    });
  }
}

// ---------- idempotency ----------

/** Looks up an idempotency key. Returns the stored response on a replay. */
export async function checkIdempotency(
  w: BoardWrite,
  key: string | null,
  hash: string,
): Promise<{ replay: unknown } | null> {
  if (!key) return null;
  const found = await w.db.maybe<IdempotencyKey>(
    sql`select * from idempotency
        where board_id = ${w.board.id} and actor = ${w.caller.actor} and key = ${key}`,
  );
  if (!found) return null;
  if (found.requestHash !== hash) {
    fail("duplicate_id", "This idempotencyKey was already used for a different request.");
  }
  return { replay: found.response };
}

export async function storeIdempotency(
  w: BoardWrite,
  key: string | null,
  hash: string,
  response: unknown,
): Promise<void> {
  if (!key) return;
  await w.db.insert("idempotency", {
    boardId: w.board.id,
    actor: w.caller.actor,
    key,
    requestHash: hash,
    response,
    createdAt: w.now,
  });
}

// ---------- views ----------

export type { TaskStatus };

/** A task as readers see it (validators.ts taskViewV). */
export type TaskView = z.infer<typeof taskViewV>;

/** A task's blockers and the tasks it blocks, as one caller may see them. */
export interface TaskRelations {
  blockedBy: Array<{ id: string; status: TaskStatus }>;
  blocking: number;
  /** Open blockers the caller cannot read (in a private channel): counted, never named. */
  privateBlockers?: number;
}

const NO_RELATIONS: TaskRelations = { blockedBy: [], blocking: 0 };

/**
 * The task as readers see it. relations are its readable blockers and how many readable tasks
 * it blocks (withRelations fills them); without them, none.
 */
export function taskView(task: Task, relations: TaskRelations = NO_RELATIONS): TaskView {
  return {
    status: task.status,
    statusChangedAt: task.statusChangedAt,
    assignee: task.assignee,
    priority: priorityId(task.priority),
    createdBy: task.createdBy,
    blockedBy: relations.blockedBy,
    blocking: relations.blocking,
    ...(relations.privateBlockers ? { privateBlockers: relations.privateBlockers } : {}),
    run: null,
    completedAt: task.completedAt,
    canceledAt: task.canceledAt,
    updatedAt: task.updatedAt,
    descriptionRevision: task.descriptionRevision ?? 0,
  };
}

export interface MessageView {
  id: string;
  board: string;
  channel: string | null;
  title?: string;
  re: string | null;
  replyTo: string | null;
  text: string;
  author: Author;
  labels: Record<string, string>;
  reactions: Record<string, string[]>;
  mentions: string[];
  createdAt: number;
  editedAt: number | null;
  deleted: boolean;
  revision: number;
  version: number;
  /** Roots only: a task, a thread or a direct message. */
  kind?: "task" | "thread" | "direct";
  task?: TaskView;
  /** The idempotency key the message was created with, when it had one. */
  clientKey?: string;
  /** Reaction name -> emoji, for every reaction on the message. */
  reactionGlyphs?: Record<string, string>;
  /** The files the message carries, in order; only when it carries one. */
  attachments?: FileView[];
}

/**
 * A message as readers see it. `files` are the files it carries, in order (lib/files.ts
 * loadMessageFiles); a deleted message shows none.
 */
export function messageView(
  board: Board,
  m: Message,
  task: Task | null,
  _now: number,
  files: readonly FileRow[] = [],
): MessageView {
  const view: MessageView = {
    id: String(m.n),
    board: board.name,
    channel: viewChannel(m.channel),
    re: m.re === null ? null : String(m.re),
    replyTo: m.replyTo === null ? null : String(m.replyTo),
    text: m.text,
    author: m.author,
    labels: Object.fromEntries(m.labels.map((l) => [l.key, l.value])),
    reactions: Object.fromEntries(m.reactions.map((r) => [r.emoji, r.actors])),
    mentions: m.mentions,
    createdAt: m.createdAt,
    editedAt: m.editedAt,
    deleted: m.deleted,
    revision: m.revision,
    version: m.version,
  };
  if (m.re === null) {
    view.title = m.deleted ? "" : (m.title ?? (titleOf(m.text) || `#${m.n}`));
    view.kind =
      board.kind === "direct" ? "direct" : m.isTask || isTaskScope(m.channel) ? "task" : "thread";
  }
  if (m.clientKey !== null) view.clientKey = m.clientKey;
  if (m.reactions.length > 0) view.reactionGlyphs = reactionGlyphs(m.reactions.map((r) => r.emoji));
  if (files.length > 0 && !m.deleted) view.attachments = files.map(fileView);
  if (task) {
    view.task = taskView(task);
    view.labels["board.task"] = task.status;
  }
  return view;
}

/**
 * What one read learned about blockers, so each is looked up once: a blocker's status, or null
 * when the caller cannot read it (or it is gone); the status of each blocker that exists but the
 * caller cannot read; and how many readable tasks a task blocks.
 */
export interface NeedCache {
  readonly status: Map<string, TaskStatus | null>;
  readonly hidden: Map<string, TaskStatus>;
  readonly blocking: Map<number, number>;
  /** Each task's latest run (D150), or null when it has none. */
  readonly runs: Map<number, TaskView["run"]>;
}

export function needCache(): NeedCache {
  return { status: new Map(), hidden: new Map(), blocking: new Map(), runs: new Map() };
}

/**
 * The latest run of each of these tasks, in one query, into the cache (lib/taskRuns.ts
 * runSummary has the same shape): what the run chip and the run card start from.
 */
export async function loadRuns(
  db: Reader,
  board: Pick<Board, "id">,
  ns: readonly number[],
  cache: NeedCache,
): Promise<void> {
  const missing = [...new Set(ns)].filter((n) => Number.isSafeInteger(n) && !cache.runs.has(n));
  if (missing.length === 0) return;
  const rows = await db.many<TaskRun>(
    sql`select distinct on (task_n) * from task_runs
        where board_id = ${board.id}::uuid and task_n = any(${missing}::bigint[])
        order by task_n, started_at desc nulls last, id desc`,
  );
  for (const n of missing) cache.runs.set(n, null);
  for (const run of rows) {
    cache.runs.set(run.taskN, {
      id: run.id,
      state: run.state,
      outcome: run.outcome,
      sender: run.sentBy,
      actor: run.actor,
      host: run.host,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      seenAt: run.seenAt,
    });
  }
}

/**
 * The needs (task IDs) the caller may see, with their statuses: a task in a channel they cannot
 * read is left out, so a private channel's task numbers never show outside it. The needs not in
 * the cache are checked in one query, with the access rule in SQL (lib/access.ts readableSql).
 */
export async function readableBlockers(
  db: Reader,
  board: Board,
  caller: Caller,
  needs: string[],
  cache: NeedCache = needCache(),
): Promise<Array<{ id: string; status: TaskStatus }>> {
  const unknown = [...new Set(needs.filter((id) => !cache.status.has(id)))];
  if (unknown.length > 0) {
    const ns = unknown.map(Number).filter((n) => Number.isSafeInteger(n) && n >= 1);
    const found = new Map<number, TaskStatus>();
    if (ns.length > 0) {
      // Every blocker, with whether the caller may read it: an unreadable one is kept only as
      // its status (privateBlockers), never its number or title.
      const rows = await db.many<{ n: number; status: TaskStatus; readable: boolean }>(
        caller.access?.system
          ? sql`select t.n, t.status, true as readable from tasks t
                where t.board_id = ${board.id} and t.n = any(${ns}::bigint[])`
          : sql`select t.n, t.status,
                  ${readableSql(caller, board.id, sql.raw("t.channel"))} as readable
                from tasks t
                where t.board_id = ${board.id} and t.n = any(${ns}::bigint[])`,
      );
      for (const r of rows) {
        if (r.readable) found.set(r.n, r.status);
        else cache.hidden.set(String(r.n), r.status);
      }
    }
    for (const id of unknown) {
      const n = Number(id);
      cache.status.set(id, (Number.isInteger(n) ? found.get(n) : undefined) ?? null);
    }
  }
  return needs.flatMap((id) => {
    const status = cache.status.get(id);
    return status ? [{ id, status }] : [];
  });
}

/** How many of these needs (already looked up) are open and hidden from the caller. */
export function openHiddenBlockers(cache: NeedCache, needs: readonly string[]): number {
  return [...new Set(needs)].filter((id) => {
    const status = cache.hidden.get(id);
    return status !== undefined && isOpenStatus(status);
  }).length;
}

/** The needs the caller may see (readableBlockers without the statuses). */
export async function readableNeeds(
  db: Reader,
  board: Board,
  caller: Caller,
  needs: string[],
  cache: NeedCache = needCache(),
): Promise<string[]> {
  if (needs.length === 0) return needs;
  return (await readableBlockers(db, board, caller, needs, cache)).map((b) => b.id);
}

/**
 * How many readable tasks each of these tasks blocks, in one query, into the cache. A deleted
 * task's relations are removed with it (lib/tasks.ts onRootDeleted), so every edge counts.
 */
export async function loadBlocking(
  db: Reader,
  board: Board,
  caller: Caller,
  ns: readonly number[],
  cache: NeedCache,
): Promise<void> {
  const missing = [...new Set(ns)].filter((n) => Number.isSafeInteger(n) && !cache.blocking.has(n));
  if (missing.length === 0) return;
  const rows = await db.many<{ need: number; count: number }>(
    sql`select tn.need, count(*)::int as count from task_needs tn
        join tasks dt on dt.board_id = tn.board_id and dt.n = tn.task
        where tn.board_id = ${board.id} and tn.need = any(${missing}::bigint[])
          and ${caller.access?.system ? sql`true` : readableSql(caller, board.id, sql.raw("dt.channel"))}
        group by tn.need`,
  );
  for (const n of missing) cache.blocking.set(n, 0);
  for (const r of rows) cache.blocking.set(r.need, r.count);
}

/**
 * The view with its task's blockers (readable ones, with their statuses) and the number of
 * readable tasks it blocks filled in.
 */
export async function withRelations<V extends { task?: TaskView }>(
  db: Reader,
  board: Board,
  caller: Caller,
  view: V,
  task: Task | null,
  cache: NeedCache = needCache(),
): Promise<V> {
  if (!view.task || !task) return view;
  const needs = task.needs.map(String);
  const blockedBy = await readableBlockers(db, board, caller, needs, cache);
  await loadBlocking(db, board, caller, [task.n], cache);
  await loadRuns(db, board, [task.n], cache);
  const privateBlockers = openHiddenBlockers(cache, needs);
  return {
    ...view,
    task: {
      ...view.task,
      blockedBy,
      blocking: cache.blocking.get(task.n) ?? 0,
      run: cache.runs.get(task.n) ?? null,
      ...(privateBlockers > 0 ? { privateBlockers } : {}),
    },
  };
}

/** Up to 5 distinct authors of a thread's live replies, newest first. Reads at most 50. */
export async function recentReplyActors(
  db: Reader,
  boardId: string,
  root: number,
): Promise<string[]> {
  const replies = await db.many<Message>(
    sql`select * from messages where board_id = ${boardId} and re = ${root}
        order by n desc limit 50`,
  );
  const actors: string[] = [];
  for (const r of replies) {
    if (r.deleted || actors.includes(r.author.actor)) continue;
    actors.push(r.author.actor);
    if (actors.length === 5) break;
  }
  return actors;
}

export function cursorFor(board: Board): string {
  return `${board.key}:${board.nextSeq - 1}`;
}

export function parseCursor(board: Board, cursor: unknown): number {
  if (cursor === undefined || cursor === null || cursor === "") return board.nextSeq - 1;
  if (typeof cursor !== "string") fail("invalid_cursor", "The cursor is not one we issued.");
  const at = cursor.lastIndexOf(":");
  const seq = Number(cursor.slice(at + 1));
  if (at < 0 || cursor.slice(0, at) !== board.key || !Number.isInteger(seq) || seq < 0) {
    fail("invalid_cursor", "The cursor is not one we issued.");
  }
  return seq;
}
