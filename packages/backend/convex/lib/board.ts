// Shared board helpers: loading a board, appending to its log, and building the views
// that the viewer and the HTTP API return.
import type {
  GenericDatabaseReader,
  GenericDatabaseWriter,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { viewChannel } from "./scope";
import { titleOf } from "./text";
import { hidesAnything, systemAccess } from "./access";
import { can, type Caller } from "./caller";
import { reactionGlyphs } from "./emoji";
import { fail } from "./errors";

export type QueryCtx = GenericQueryCtx<DataModel>;
export type MutationCtx = GenericMutationCtx<DataModel>;
type Reader = GenericDatabaseReader<DataModel>;

export interface Author {
  actor: string;
  principal: string;
  profile: string | null;
}

export async function findBoard(db: Reader, name: string): Promise<Doc<"boards">> {
  const key = name.toLowerCase();
  const board = await db
    .query("boards")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (!board) fail("board_not_found", `No board named ${name}.`);
  return board;
}

/**
 * A board's ID from boardKeys, a copy of key -> ID that never changes, so read marks find the
 * board without reading its doc (every post, reaction and task change patches that doc, and a
 * mark that read it would conflict with all of them). A board from before boardKeys gets its
 * row on its first mark.
 */
export async function boardIdFor(
  db: GenericDatabaseWriter<DataModel>,
  name: string,
): Promise<Id<"boards">> {
  const key = name.toLowerCase();
  const row = await db
    .query("boardKeys")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (row) return row.boardId;
  const board = await findBoard(db, name);
  await db.insert("boardKeys", { key: board.key, boardId: board._id });
  return board._id;
}

export async function findMessage(
  db: Reader,
  board: Doc<"boards">,
  n: number,
): Promise<Doc<"messages">> {
  const message = await db
    .query("messages")
    .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", n))
    .unique();
  if (!message) fail("message_not_found", `No message #${n}.`);
  return message;
}

export async function findTask(
  db: Reader,
  board: Doc<"boards">,
  n: number,
): Promise<Doc<"tasks"> | null> {
  return await db
    .query("tasks")
    .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", n))
    .unique();
}

/** One write to one board. Every mutation that changes board content goes through this. */
export class BoardWrite {
  readonly now: number;
  private seq: number;
  private nextMessage: number;

  constructor(
    readonly ctx: MutationCtx,
    readonly board: Doc<"boards">,
    readonly caller: Caller,
  ) {
    if (!caller.access) throw new Error("A board write needs the caller's channel access.");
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
      boardId: this.board._id,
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
      await this.ctx.db.patch(this.board._id, {
        nextSeq: this.seq,
        nextMessage: this.nextMessage,
      });
    }
  }
}

/** A system write, such as lease expiry (timers.ts). Events it appends carry by: null. */
export class SystemWrite extends BoardWrite {
  constructor(ctx: MutationCtx, board: Doc<"boards">) {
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
  const found = await w.db
    .query("idempotency")
    .withIndex("by_key", (q) =>
      q.eq("boardId", w.board._id).eq("actor", w.caller.actor).eq("key", key),
    )
    .unique();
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
    boardId: w.board._id,
    actor: w.caller.actor,
    key,
    requestHash: hash,
    response,
    createdAt: w.now,
  });
}

// ---------- views ----------

export type TaskState = Doc<"tasks">["state"];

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

export function liveClaim(task: Doc<"tasks">, now: number): boolean {
  return task.state === "claimed" && task.claim !== null && task.claim.until > now;
}

/** The task as readers see it. Time decides: a lapsed claim shows as ready. */
export function taskView(task: Doc<"tasks">, now: number): TaskView {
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
}

export function messageView(
  board: Doc<"boards">,
  m: Doc<"messages">,
  task: Doc<"tasks"> | null,
  now: number,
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
  if (m.clientKey !== undefined) view.clientKey = m.clientKey;
  if (m.reactions.length > 0) view.reactionGlyphs = reactionGlyphs(m.reactions.map((r) => r.emoji));
  if (task) {
    const t = taskView(task, now);
    view.task = t;
    view.labels["board.task"] = t.state;
  }
  return view;
}

/** Can some task be hidden from this caller? Only then are needs checked one by one. */
function mayHideTasks(caller: Caller): boolean {
  if (caller.kind === "service") return caller.principal !== "board";
  return caller.access !== undefined && hidesAnything(caller.access);
}

/** Readable task numbers per call, so each need is looked up once. */
export type NeedCache = Map<string, boolean>;

/**
 * The needs (task IDs) the caller may see: a task in a channel they cannot read is left out,
 * so a private channel's task numbers never show outside it.
 */
export async function readableNeeds(
  db: Reader,
  board: Doc<"boards">,
  caller: Caller,
  needs: string[],
  cache: NeedCache = new Map(),
): Promise<string[]> {
  if (needs.length === 0 || !mayHideTasks(caller)) return needs;
  const kept: string[] = [];
  for (const id of needs) {
    let readable = cache.get(id);
    if (readable === undefined) {
      const n = Number(id);
      const task = Number.isInteger(n) ? await findTask(db, board, n) : null;
      readable = task !== null && can(caller, task.channel, "read");
      cache.set(id, readable);
    }
    if (readable) kept.push(id);
  }
  return kept;
}

/** The view with its task's needs limited to what the caller may see. */
export async function redactNeeds<V extends { task?: TaskView }>(
  db: Reader,
  board: Doc<"boards">,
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
  boardId: Id<"boards">,
  root: number,
): Promise<string[]> {
  const replies = await db
    .query("messages")
    .withIndex("by_board_re_n", (q) => q.eq("boardId", boardId).eq("re", root))
    .order("desc")
    .take(50);
  const actors: string[] = [];
  for (const r of replies) {
    if (r.deleted || actors.includes(r.author.actor)) continue;
    actors.push(r.author.actor);
    if (actors.length === 5) break;
  }
  return actors;
}

export function cursorFor(board: Doc<"boards">): string {
  return `${board.key}:${board.nextSeq - 1}`;
}

export function parseCursor(board: Doc<"boards">, cursor: unknown): number {
  if (cursor === undefined || cursor === null || cursor === "") return board.nextSeq - 1;
  if (typeof cursor !== "string") fail("invalid_cursor", "The cursor is not one we issued.");
  const at = cursor.lastIndexOf(":");
  const seq = Number(cursor.slice(at + 1));
  if (at < 0 || cursor.slice(0, at) !== board.key || !Number.isInteger(seq) || seq < 0) {
    fail("invalid_cursor", "The cursor is not one we issued.");
  }
  return seq;
}
