// Shared board helpers: loading a board, appending to its log, and building the views
// that the viewer and the HTTP API return.
import type { Board, FileRow, IdempotencyKey, Message, Task } from "../db/rows";
import { type Db, sql } from "../db/sql";
import type { MutationCtx } from "../functions";
import { boardTopic } from "../realtime";
import { viewChannel } from "./scope";
import { titleOf } from "./text";
import { loadPaths, readableSql, systemAccess } from "./access";
import type { Caller } from "./caller";
import { reactionGlyphs } from "./emoji";
import { fail } from "./errors";
import { fileView, type FileView } from "./files";

type Reader = Db;

export interface Author {
  actor: string;
  principal: string;
  profile: string | null;
}

export async function findBoard(db: Reader, name: string): Promise<Board> {
  const key = name.toLowerCase();
  const board = await db.maybe<Board>(sql`select * from boards where key = ${key}`);
  if (!board) fail("board_not_found", `No board named ${name}.`);
  return board;
}

/**
 * Finds a board and locks its row until the transaction ends. Every board write takes it before
 * it reads anything else of the board, so writes to one board run one after the other: the next
 * waits here, then (read committed, lib/functions.ts) reads the board as the last one left it.
 */
export async function lockBoard(db: Db, name: string): Promise<Board> {
  const key = name.toLowerCase();
  const board = await db.maybe<Board>(sql`select * from boards where key = ${key} for update`);
  if (!board) fail("board_not_found", `No board named ${name}.`);
  return board;
}

/** lockBoard by the board's ID, for system writes; null when the board is gone. */
export async function lockBoardById(db: Db, id: string): Promise<Board | null> {
  return await db.maybe<Board>(sql`select * from boards where id = ${id} for update`);
}

/** A board's ID by its name, for writes that only need the ID (read marks). */
export async function boardIdFor(db: Reader, name: string): Promise<string> {
  const row = await db.maybe<{ id: string }>(
    sql`select id from boards where key = ${name.toLowerCase()}`,
  );
  if (!row) fail("board_not_found", `No board named ${name}.`);
  return row.id;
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

  async commit(): Promise<void> {
    if (this.seq !== this.board.nextSeq || this.nextMessage !== this.board.nextMessage) {
      await this.ctx.db.patch("boards", this.board.id, {
        nextSeq: this.seq,
        nextMessage: this.nextMessage,
      });
      this.ctx.changed(boardTopic(this.board.key));
    }
  }
}

/** A system write, such as lease expiry (timers.ts). Events it appends carry by: null. */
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

export type TaskState = Task["state"];

export interface TaskView {
  state: TaskState;
  owner: string;
  createdBy: string;
  for: string | null;
  needs: string[];
  epoch: number;
  claim: { actor: string; until: number; epoch: number } | null;
  hold: { kind: string | null; reason: string; by: string; at: number } | null;
  result: string | null;
  reason: string | null;
  updatedAt: number;
}

export function liveClaim(task: Task, now: number): boolean {
  return task.state === "claimed" && task.claim !== null && task.claim.until > now;
}

/** The task as readers see it. Time decides: a lapsed claim shows as ready. */
export function taskView(task: Task, now: number): TaskView {
  const live = liveClaim(task, now);
  const lapsed = task.state === "claimed" && !live;
  return {
    state: lapsed ? "ready" : task.state,
    owner: task.owner,
    createdBy: task.createdBy,
    for: task.assignee,
    needs: task.needs.map(String),
    epoch: task.epoch,
    claim:
      live && task.claim
        ? { actor: task.claim.actor, until: task.claim.until, epoch: task.epoch }
        : null,
    hold: task.hold,
    result: task.result,
    reason: task.reason,
    updatedAt: task.updatedAt,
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
  now: number,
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
  if (m.re === null) view.title = m.deleted ? "" : (m.title ?? (titleOf(m.text) || `#${m.n}`));
  if (m.clientKey !== null) view.clientKey = m.clientKey;
  if (m.reactions.length > 0) view.reactionGlyphs = reactionGlyphs(m.reactions.map((r) => r.emoji));
  if (files.length > 0 && !m.deleted) view.attachments = files.map(fileView);
  if (task) {
    const t = taskView(task, now);
    view.task = t;
    view.labels["board.task"] = t.state;
  }
  return view;
}

/** Readable task numbers per call, so each need is looked up once. */
export type NeedCache = Map<string, boolean>;

/**
 * The needs (task IDs) the caller may see: a task in a channel they cannot read is left out,
 * so a private channel's task numbers never show outside it. The needs not in the cache are
 * checked in one query, with the access rule in SQL (lib/access.ts readableSql).
 */
export async function readableNeeds(
  db: Reader,
  board: Board,
  caller: Caller,
  needs: string[],
  cache: NeedCache = new Map(),
): Promise<string[]> {
  if (needs.length === 0 || caller.access?.system) return needs;
  const unknown = [...new Set(needs.filter((id) => !cache.has(id)))];
  if (unknown.length > 0) {
    const ns = unknown.map(Number).filter((n) => Number.isSafeInteger(n) && n >= 1);
    const readable = new Set<number>();
    if (ns.length > 0) {
      const rows = await db.many<{ n: number }>(
        sql`select t.n from tasks t
            where t.board_id = ${board.id} and t.n = any(${ns}::bigint[])
              and ${readableSql(caller, board.id, sql.raw("t.channel"))}`,
      );
      for (const r of rows) readable.add(r.n);
    }
    for (const id of unknown) {
      const n = Number(id);
      cache.set(id, Number.isInteger(n) && readable.has(n));
    }
  }
  return needs.filter((id) => cache.get(id) === true);
}

/** The view with its task's needs limited to what the caller may see. */
export async function redactNeeds<V extends { task?: TaskView }>(
  db: Reader,
  board: Board,
  caller: Caller,
  view: V,
  cache?: NeedCache,
): Promise<V> {
  if (!view.task || view.task.needs.length === 0) return view;
  const needs = await readableNeeds(db, board, caller, view.task.needs, cache);
  if (needs.length === view.task.needs.length) return view;
  return { ...view, task: { ...view.task, needs } };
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
