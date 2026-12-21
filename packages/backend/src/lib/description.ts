// The task description (D153, P161; docs/plans/board/04-tasks.md): the task root's Markdown text,
// saved as you type, with its own revision and a version history
// (migrations/0010_task_description_versions.sql).
//
// - Its revision (tasks.description_revision) is raised only by a description save, so a title
//   edit or a file change never makes a description save conflict.
// - A save sends the revision its draft started from. A stale one is refused (409
//   revision_conflict, with the current text), and the refused draft is kept as a conflict_draft
//   version first, so nothing is lost; one per editing session, updated in place. A stale save
//   of the text the description already has is no conflict (a retry, or a save sent twice as the
//   page went away). A later save of the same session that succeeds (a merge, Keep mine) clears
//   that session's conflict draft: its text is in the saved one.
// - Every description save raises the root message's revision too, so an edit through
//   PATCH messages/<id> or edit_message that names the revision it read conflicts as well.
// - Squashing: a save by the same author in the same editing session within 10 minutes of the
//   start of their open edit version, with no other version and no refused draft of that session
//   since, continues that version instead of adding one. Any other save adds a version, so every
//   saved text stays in history (Keep mine after a conflict, the same person's other tab).
// - A light save (lightSave) only continues the open version, with the same files and mentions:
//   it locks the task's row, not the board, appends no event, keeps the root's version and sends
//   only a description hint. Every other save is a board write (writeDescription): the board's
//   lock, one task.description_edited event, the normal live update.
// - A version keeps its files: lib/files.ts orphanedFilesSql counts a file a version lists as
//   carried. History keeps 200 versions a task, never deleting its first.
import type { Board, Message, Task, TaskDescriptionVersion } from "../db/rows";
import { type Db, sql } from "../db/sql";
import type { MutationCtx } from "../functions";
import { boardTopic } from "../realtime";
import type { LiveHint } from "../realtime-channels";
import { getRuntime } from "../runtime";
import { loadPaths } from "./access";
import { audit } from "./audit";
import { type BoardWrite, findBoard, findMessage } from "./board";
import { can, type Caller, need, withAccess } from "./caller";
import { resolveMentions, syncMentions } from "./content";
import { fail } from "./errors";
import { ATTACHMENT_ID } from "./fileRules";
import {
  checkAttachmentList,
  checkAttachments,
  fileNotFound,
  markFilesDeleted,
  replaceMessageFiles,
} from "./files";
import * as check from "./validate";

/** A save continues its author's open version for this long after the version started. */
export const SQUASH_MS = 10 * 60_000;
/** Versions kept a task; the oldest beyond it go, never the first. */
export const HISTORY_MAX = 200;
/** Versions in one page of the history. */
export const VERSIONS_PAGE = 50;

/** A task's description as readers see it (validators.ts descriptionV). */
export interface DescriptionView {
  id: string;
  text: string;
  revision: number;
  editedBy: string | null;
  editedAt: number | null;
}

/** One history version as the list shows it (validators.ts descriptionVersionV). */
export interface VersionView {
  id: string;
  revision: number;
  kind: TaskDescriptionVersion["kind"];
  author: string;
  startedAt: number;
  savedAt: number;
  restoredFrom: string | null;
  files: string[];
  text?: string;
}

export interface SaveInput {
  text: string;
  /** The description revision the draft started from. Left out, the save skips the check. */
  revision?: number;
  /** The task root's files after the save, in order. Left out, they stay as they are. */
  attachments?: string[];
  /**
   * Files to add to the task root's list as it is when the save runs (the web editor's new
   * images), so a file someone else attached or removed meanwhile is not undone.
   */
  addAttachments?: string[];
  /** The editor's session: one conflict draft per session. */
  session?: string | null;
  /** Restores this version: a new restore version, with its files back on the task. */
  restoredFrom?: string | null;
}

export type SaveOutcome =
  | { kind: "saved"; description: DescriptionView; version: string }
  | { kind: "conflict"; current: DescriptionView; message: string }
  /** The light save could not take it: it needs a board write (writeDescription). */
  | { kind: "board_write" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((x) => right.has(x));
}

/** The description's text check: at most 50,000 characters, may be empty. */
function checkText(text: unknown): string {
  return check.text(text, { allowEmpty: true, max: check.LIMITS.taskDescription });
}

// ---------- reading ----------

/** The task's row, locked until the write ends; not_a_task for a message that is no task. */
async function lockTask(db: Db, board: Board, n: number): Promise<Task> {
  const task = await db.maybe<Task>(
    sql`select * from tasks where board_id = ${board.id} and n = ${n} for update`,
  );
  if (task) return task;
  await findMessage(db, board, n);
  fail("not_a_task", `#${n} is not a task.`);
}

async function findTaskRow(db: Db, board: Board, n: number): Promise<Task> {
  const task = await db.maybe<Task>(
    sql`select * from tasks where board_id = ${board.id} and n = ${n}`,
  );
  if (task) return task;
  await findMessage(db, board, n);
  fail("not_a_task", `#${n} is not a task.`);
}

/** The task root, when the caller may read it; a deleted task reads as gone. */
async function readableRoot(db: Db, board: Board, caller: Caller, n: number): Promise<Message> {
  const root = await findMessage(db, board, n);
  await loadPaths(db, caller.access!, [root.channel]);
  if (!can(caller, root.channel, "read")) fail("message_not_found", `No message #${n}.`);
  if (root.deleted) fail("message_not_found", `#${n} was deleted.`);
  return root;
}

/** The root's file IDs, in order. */
async function rootFiles(db: Db, board: Board, n: number): Promise<string[]> {
  const rows = await db.many<{ fileId: string }>(
    sql`select file_id from message_files where board_id = ${board.id}::uuid and n = ${n}
        order by position`,
  );
  return rows.map((r) => r.fileId);
}

/** The task's open version: its newest one that is not a conflict draft, or null. */
async function openVersion(
  db: Db,
  board: Board,
  n: number,
): Promise<TaskDescriptionVersion | null> {
  return await db.maybe<TaskDescriptionVersion>(
    sql`select * from task_description_versions
        where board_id = ${board.id} and task_n = ${n} and kind <> 'conflict_draft'
        order by saved_at desc, id desc limit 1`,
  );
}

/**
 * Who edited the description last comes from its history only: the root's editedAt also moves
 * when the task is renamed, and its author is the task's creator.
 */
function viewOf(root: Message, task: Task, open: TaskDescriptionVersion | null): DescriptionView {
  const edited = open && open.kind !== "created" ? { by: open.author, at: open.savedAt } : null;
  return {
    id: String(root.n),
    text: root.text,
    revision: task.descriptionRevision ?? 0,
    editedBy: edited?.by ?? null,
    editedAt: edited?.at ?? null,
  };
}

/** A task's description, for anyone who may read the task. */
export async function getDescription(
  db: Db,
  boardName: string,
  baseCaller: Caller,
  n: number,
): Promise<DescriptionView> {
  const board = await findBoard(db, boardName);
  const caller = await withAccess(db, board, baseCaller);
  const task = await findTaskRow(db, board, n);
  const root = await readableRoot(db, board, caller, n);
  return viewOf(root, task, await openVersion(db, board, n));
}

/**
 * Whether this save may continue the caller's open version, which overwrites that version's text.
 * Only a save that saw that text may: the same author in the same editing session (an API caller
 * sends none), within 10 minutes of its start, with no conflict draft of that session since it
 * started. So the same person's other tab, or a Keep mine after a conflict, adds a version of its
 * own and the text it replaces stays in history.
 */
async function continues(
  db: Db,
  board: Board,
  n: number,
  open: TaskDescriptionVersion | null,
  actor: string,
  now: number,
  input: SaveInput,
): Promise<boolean> {
  if (
    input.restoredFrom ||
    open === null ||
    open.kind !== "edit" ||
    open.author !== actor ||
    (open.editingSession ?? null) !== (input.session ?? null) ||
    now - open.startedAt >= SQUASH_MS
  ) {
    return false;
  }
  const refused = await db.maybe<{ id: string }>(
    sql`select id from task_description_versions
        where board_id = ${board.id} and task_n = ${n} and kind = 'conflict_draft'
          and author = ${actor} and editing_session is not distinct from ${input.session ?? null}::text
          and saved_at >= ${open.startedAt}
        limit 1`,
  );
  return refused === null;
}

/**
 * When a version written now is saved: now, or just after the task's newest version, so the
 * history's order is the order of the saves even within one millisecond.
 */
async function nextSavedAt(db: Db, board: Board, n: number, now: number): Promise<number> {
  const newest = await db.maybe<{ savedAt: number }>(
    sql`select saved_at from task_description_versions
        where board_id = ${board.id} and task_n = ${n}
        order by saved_at desc limit 1`,
  );
  return newest && newest.savedAt >= now ? newest.savedAt + 1 : now;
}

// ---------- conflict drafts ----------

/**
 * Keeps a refused draft as a conflict_draft version, so it is never lost; an editing session
 * keeps one, updated in place, so repeated refusals never push real versions out of history.
 */
async function keepConflictDraft(
  db: Db,
  board: Board,
  n: number,
  actor: string,
  input: SaveInput,
  files: readonly string[],
  now: number,
): Promise<void> {
  const session = input.session ?? null;
  const existing = await db.maybe<{ id: string }>(
    sql`select id from task_description_versions
        where board_id = ${board.id} and task_n = ${n} and kind = 'conflict_draft'
          and author = ${actor} and editing_session is not distinct from ${session}::text
        order by saved_at desc limit 1`,
  );
  const revision = input.revision ?? 0;
  const at = await nextSavedAt(db, board, n, now);
  if (existing) {
    await db.patch("task_description_versions", existing.id, {
      text: input.text,
      files: [...files],
      revision,
      savedAt: at,
    });
    return;
  }
  await db.insert("task_description_versions", {
    boardId: board.id,
    taskN: n,
    revision,
    kind: "conflict_draft",
    text: input.text,
    files: [...files],
    author: actor,
    editingSession: session,
    startedAt: now,
    savedAt: at,
    restoredFrom: null,
  });
  await prune(db, board, n, null);
}

/** A save that succeeded clears its session's conflict draft: its text is in the saved one. */
async function clearSessionDraft(
  db: Db,
  board: Board,
  n: number,
  actor: string,
  session: string | null | undefined,
): Promise<void> {
  if (!session) return;
  await db.exec(
    sql`delete from task_description_versions
        where board_id = ${board.id} and task_n = ${n} and kind = 'conflict_draft'
          and author = ${actor} and editing_session = ${session}`,
  );
}

/** The root's files after a save: the full list sent, or the current list plus those added. */
function filesAfter(files: readonly string[], input: SaveInput): string[] {
  if (input.attachments !== undefined) return input.attachments;
  return input.addAttachments ? union(files, input.addAttachments) : [...files];
}

function conflict(current: DescriptionView, revision: number): SaveOutcome {
  return {
    kind: "conflict",
    current,
    message: `The description of #${current.id} is at revision ${current.revision}, not ${revision}. Your text is kept in its history.`,
  };
}

// ---------- history upkeep ----------

/**
 * Deletes the oldest versions beyond HISTORY_MAX, never the first. The files they listed are
 * deleted once nothing else keeps them (with `ctx`; else the daily file job finds them).
 */
async function prune(
  db: Db,
  board: Board,
  n: number,
  ctx: Pick<MutationCtx, "db" | "after"> | null,
): Promise<void> {
  const gone = await db.many<{ files: string[] }>(
    sql`delete from task_description_versions where id in (
          select id from task_description_versions
          where board_id = ${board.id} and task_n = ${n}
          order by saved_at desc, id desc offset ${HISTORY_MAX}
        )
        and id <> (
          select id from task_description_versions
          where board_id = ${board.id} and task_n = ${n}
          order by saved_at, id limit 1
        )
        returning files`,
  );
  const files = [...new Set(gone.flatMap((r) => r.files))];
  if (ctx && files.length > 0) await markFilesDeleted(ctx, files);
}

/** A task's history, deleted with the task; the files only history kept go too. */
export async function deleteDescriptionHistory(w: BoardWrite, n: number): Promise<void> {
  const gone = await w.db.many<{ files: string[] }>(
    sql`delete from task_description_versions where board_id = ${w.board.id} and task_n = ${n}
        returning files`,
  );
  const files = [...new Set(gone.flatMap((r) => r.files))];
  if (files.length > 0) await markFilesDeleted(w.ctx, files);
}

/**
 * The task's first version, when it has none yet (a task made after 0010, or by the build before
 * it): what the description was before this save.
 */
async function ensureFirstVersion(
  db: Db,
  board: Board,
  task: Task,
  root: Message,
  files: readonly string[],
): Promise<void> {
  const any = await db.maybe<{ id: string }>(
    sql`select id from task_description_versions
        where board_id = ${board.id} and task_n = ${root.n} and kind <> 'conflict_draft' limit 1`,
  );
  if (any) return;
  // Before any save that follows it, even one in the same millisecond.
  const at = Math.min(root.editedAt ?? root.createdAt, Date.now() - 1);
  await db.insert("task_description_versions", {
    boardId: board.id,
    taskN: root.n,
    revision: task.descriptionRevision ?? 0,
    kind: "created",
    text: root.text,
    files: [...files],
    author: root.author.actor,
    editingSession: null,
    startedAt: at,
    savedAt: at,
    restoredFrom: null,
  });
}

/**
 * Before a task root's files change outside a description save (Remove from task, or an edit of
 * its files): the history lists every file the task has now, so a removed file stays while
 * history lists it and a restore brings it back. A task with no history yet gets its first
 * version, listing them; otherwise its open version takes the ones it lacks (a file attached
 * outside a description save, which no version listed yet).
 */
export async function keepFilesInHistory(w: BoardWrite, n: number): Promise<void> {
  const task = await findTaskRow(w.db, w.board, n);
  const root = await findMessage(w.db, w.board, n);
  const files = await rootFiles(w.db, w.board, n);
  await ensureFirstVersion(w.db, w.board, task, root, files);
  const open = await openVersion(w.db, w.board, n);
  if (!open || files.every((id) => open.files.includes(id))) return;
  await w.db.patch("task_description_versions", open.id, { files: union(open.files, files) });
}

/** Writes the version this save makes or continues; returns its ID. */
async function writeVersion(
  db: Db,
  board: Board,
  n: number,
  actor: string,
  open: TaskDescriptionVersion | null,
  input: SaveInput,
  text: string,
  files: readonly string[],
  revision: number,
  now: number,
): Promise<string> {
  const at = await nextSavedAt(db, board, n, now);
  if (open && (await continues(db, board, n, open, actor, now, input))) {
    await db.patch("task_description_versions", open.id, {
      text,
      // A version keeps the files it listed: one removed from the task meanwhile stays kept.
      files: union(open.files, files),
      revision,
      savedAt: at,
    });
    return open.id;
  }
  const row = await db.insert("task_description_versions", {
    boardId: board.id,
    taskN: n,
    revision,
    kind: input.restoredFrom ? "restore" : "edit",
    text,
    files: [...files],
    author: actor,
    editingSession: input.session ?? null,
    // Not before the save it follows (a conflict draft in the same millisecond).
    startedAt: at,
    savedAt: at,
    restoredFrom: input.restoredFrom ?? null,
  });
  return row.id;
}

/**
 * Checks the files a save adds. A file one of this task's versions lists may come back (a
 * restore, or an image put back after its file was removed from the task) while it is still a
 * ready attachment on this board; every other file passes the attach rules (checkAttachments).
 */
async function checkAddedFiles(
  w: BoardWrite,
  root: Message,
  added: readonly string[],
): Promise<void> {
  if (added.length === 0) return;
  for (const id of added) if (!ATTACHMENT_ID.test(id)) fileNotFound(id);
  const listed = await w.db.many<{ id: string }>(
    sql`select distinct x.id from task_description_versions v,
          jsonb_array_elements_text(v.files) as x(id)
        where v.board_id = ${w.board.id} and v.task_n = ${root.n}
          and x.id = any(${[...added]}::text[])`,
  );
  const fromHistory = new Set(listed.map((r) => r.id));
  const rows = await w.db.many<{ id: string }>(
    sql`update files set state = state
        where id = any(${[...fromHistory]}::text[]) and board_id = ${w.board.id}::uuid
          and purpose = 'attachment' and state = 'ready' and scan <> 'threat'
        returning id`,
  );
  const ready = new Set(rows.map((r) => r.id));
  for (const id of fromHistory) if (!ready.has(id)) fileNotFound(id);
  await checkAttachments(
    w,
    { channel: root.channel, root: root.n },
    added.filter((id) => !fromHistory.has(id)),
  );
}

/** The restored version, which must be one of this task's. */
async function restoredVersion(
  db: Db,
  board: Board,
  n: number,
  id: string,
): Promise<TaskDescriptionVersion> {
  const found = UUID.test(id)
    ? await db.maybe<TaskDescriptionVersion>(
        sql`select * from task_description_versions
            where id = ${id}::uuid and board_id = ${board.id} and task_n = ${n}`,
      )
    : null;
  if (!found) fail("not_found", `#${n} has no description version ${id}.`);
  return found;
}

// ---------- saving ----------

/**
 * The light save: only for a save that continues the caller's open version, with the same files
 * and mentions, against the current revision. It locks the task's row, not the board, appends no
 * event and keeps the root's version; the board hears only a description hint. Anything else
 * answers board_write (writeDescription takes it); a stale revision keeps the draft and answers
 * the conflict.
 */
export async function lightSave(
  ctx: Pick<MutationCtx, "db" | "after"> & { caller: Caller },
  boardName: string,
  n: number,
  input: SaveInput,
): Promise<SaveOutcome> {
  const db = ctx.db;
  const board = await findBoard(db, boardName);
  const caller = await withAccess(db, board, ctx.caller);
  const task = await lockTask(db, board, n);
  const root = await readableRoot(db, board, caller, n);
  need(caller, root.channel, "post");
  const text = checkText(input.text);
  const now = Date.now();
  const files = await rootFiles(db, board, n);
  const after = filesAfter(files, input);
  checkAttachmentList(after);
  const open = await openVersion(db, board, n);
  const revision = task.descriptionRevision ?? 0;
  const unchanged = text === root.text && sameList(after, files) && !input.restoredFrom;
  if (input.revision !== undefined && input.revision !== revision && !unchanged) {
    await keepConflictDraft(db, board, n, caller.actor, { ...input, text }, after, now);
    return conflict(viewOf(root, task, open), input.revision);
  }
  if (!sameList(after, files) || input.restoredFrom) return { kind: "board_write" };
  const resolved = await resolveMentions({ db, board }, text, check.LIMITS.taskDescription);
  if (resolved.text === root.text) {
    await clearSessionDraft(db, board, n, caller.actor, input.session);
    return { kind: "saved", description: viewOf(root, task, open), version: open?.id ?? "" };
  }
  if (
    !sameSet(resolved.mentions, root.mentions) ||
    !open ||
    !(await continues(db, board, n, open, caller.actor, now, input))
  ) {
    return { kind: "board_write" };
  }
  const next = revision + 1;
  await db.patch("messages", root.id, {
    text: resolved.text,
    editedAt: now,
    revision: root.revision + 1,
  });
  await db.patch("tasks", task.id, { descriptionRevision: next });
  const version = await writeVersion(
    db,
    board,
    n,
    caller.actor,
    open,
    input,
    resolved.text,
    after,
    next,
    now,
  );
  await clearSessionDraft(db, board, n, caller.actor, input.session);
  const hint: LiveHint = { kind: "description", task: String(n), revision: next, by: caller.actor };
  const topic = boardTopic(board.key);
  ctx.after(async () => await getRuntime().publishHint?.(topic, hint));
  return {
    kind: "saved",
    description: {
      id: String(n),
      text: resolved.text,
      revision: next,
      editedBy: caller.actor,
      editedAt: now,
    },
    version,
  };
}

/**
 * The board write of a description save, inside the board's lock: the text, its mentions (a
 * newly mentioned person gets an Inbox item once), the root's files, the version, and one
 * task.description_edited event. A stale revision keeps the draft and answers the conflict.
 */
export async function writeDescription(
  w: BoardWrite,
  n: number,
  input: SaveInput,
): Promise<SaveOutcome> {
  const db = w.db;
  const task = await lockTask(db, w.board, n);
  const root = await readableRoot(db, w.board, w.caller, n);
  need(w.caller, root.channel, "post");
  const text = checkText(input.text);
  const files = await rootFiles(db, w.board, n);
  const restored = input.restoredFrom
    ? await restoredVersion(db, w.board, n, input.restoredFrom)
    : null;
  const current = restored ? union(files, restored.files) : files;
  const after =
    input.attachments ??
    (input.addAttachments ? union(current, input.addAttachments) : [...current]);
  checkAttachmentList(after);
  const open = await openVersion(db, w.board, n);
  const revision = task.descriptionRevision ?? 0;
  const unchanged = text === root.text && sameList(after, files) && !restored;
  if (input.revision !== undefined && input.revision !== revision && !unchanged) {
    await keepConflictDraft(db, w.board, n, w.caller.actor, { ...input, text }, after, w.now);
    return conflict(viewOf(root, task, open), input.revision);
  }
  const filesChanged = !sameList(after, files);
  if (filesChanged) {
    await checkAddedFiles(
      w,
      root,
      after.filter((id) => !files.includes(id)),
    );
  }
  const resolved = await resolveMentions(w, text, check.LIMITS.taskDescription);
  if (resolved.text === root.text && !filesChanged && !restored) {
    await clearSessionDraft(db, w.board, n, w.caller.actor, input.session);
    return { kind: "saved", description: viewOf(root, task, open), version: open?.id ?? "" };
  }
  await ensureFirstVersion(db, w.board, task, root, files);
  const next = revision + 1;
  const seq = w.peekSeq();
  await db.patch("messages", root.id, {
    text: resolved.text,
    mentions: resolved.mentions,
    editedAt: w.now,
    revision: root.revision + 1,
    version: seq,
  });
  await db.patch("tasks", task.id, { descriptionRevision: next, updatedAt: w.now });
  const version = await writeVersion(
    db,
    w.board,
    n,
    w.caller.actor,
    open,
    input,
    resolved.text,
    after,
    next,
    w.now,
  );
  await w.event("task.description_edited", {
    subject: n,
    channel: root.channel,
    payload: {
      revision: next,
      version,
      ...(restored ? { restoredFrom: restored.id } : {}),
      ...(filesChanged ? { files: after } : {}),
    },
  });
  if (filesChanged) await markFilesDeleted(w.ctx, await replaceMessageFiles(w, root, after));
  await syncMentions(w, { n, root: n, channel: root.channel }, resolved.mentions);
  await clearSessionDraft(db, w.board, n, w.caller.actor, input.session);
  await prune(db, w.board, n, w.ctx);
  return {
    kind: "saved",
    description: {
      id: String(n),
      text: resolved.text,
      revision: next,
      editedBy: w.caller.actor,
      editedAt: w.now,
    },
    version,
  };
}

function union(a: readonly string[], b: readonly string[]): string[] {
  return [...a, ...b.filter((id) => !a.includes(id))];
}

// ---------- history ----------

function versionView(row: TaskDescriptionVersion, withText: boolean): VersionView {
  return {
    id: row.id,
    revision: row.revision,
    kind: row.kind,
    author: row.author,
    startedAt: row.startedAt,
    savedAt: row.savedAt,
    restoredFrom: row.restoredFrom,
    files: row.files,
    ...(withText ? { text: row.text } : {}),
  };
}

/** A page of the cursor: "<saved_at>_<id>" of the last version shown. */
function parseBefore(before: string | undefined): { at: number; id: string } | null {
  if (before === undefined || before === "") return null;
  const at = before.indexOf("_");
  const time = Number(before.slice(0, at));
  const id = before.slice(at + 1);
  if (at < 1 || !Number.isSafeInteger(time) || !UUID.test(id)) {
    fail("invalid_cursor", "The cursor is not one we issued.");
  }
  return { at: time, id };
}

/** A task's history, newest first, VERSIONS_PAGE a page, for anyone who may read the task. */
export async function listVersions(
  db: Db,
  boardName: string,
  baseCaller: Caller,
  n: number,
  before?: string,
): Promise<{ versions: VersionView[]; next: string | null }> {
  const board = await findBoard(db, boardName);
  const caller = await withAccess(db, board, baseCaller);
  await findTaskRow(db, board, n);
  await readableRoot(db, board, caller, n);
  const from = parseBefore(before);
  const rows = await db.many<TaskDescriptionVersion>(
    sql`select * from task_description_versions
        where board_id = ${board.id} and task_n = ${n}
          ${from ? sql`and (saved_at, id) < (${from.at}::bigint, ${from.id}::uuid)` : sql.empty}
        order by saved_at desc, id desc limit ${VERSIONS_PAGE + 1}`,
  );
  const page = rows.slice(0, VERSIONS_PAGE);
  const last = page[page.length - 1];
  return {
    versions: page.map((r) => versionView(r, false)),
    next: rows.length > VERSIONS_PAGE && last ? `${last.savedAt}_${last.id}` : null,
  };
}

/** One version, with its text. */
export async function getVersion(
  db: Db,
  boardName: string,
  baseCaller: Caller,
  n: number,
  id: string,
): Promise<VersionView> {
  const board = await findBoard(db, boardName);
  const caller = await withAccess(db, board, baseCaller);
  await findTaskRow(db, board, n);
  await readableRoot(db, board, caller, n);
  return versionView(await restoredVersion(db, board, n, id), true);
}

/**
 * Board owners: removes one version's text from history, for a pasted secret. Its audit row
 * names who, when and which task, never the text. The first version and the current text stay:
 * to remove a secret from the current text, edit it, then delete the older version.
 */
export async function deleteVersion(
  ctx: MutationCtx & { caller: Caller; tokenId?: string },
  boardName: string,
  n: number,
  id: string,
): Promise<void> {
  const db = ctx.db;
  const board = await findBoard(db, boardName);
  const caller = await withAccess(db, board, ctx.caller);
  await lockTask(db, board, n);
  await readableRoot(db, board, caller, n);
  if (caller.profile !== null || !can(caller, null, "manage")) {
    fail("forbidden", "Only board owners delete a description version.");
  }
  const row = await restoredVersion(db, board, n, id);
  const first = await db.maybe<{ id: string }>(
    sql`select id from task_description_versions where board_id = ${board.id} and task_n = ${n}
        order by saved_at, id limit 1`,
  );
  if (first?.id === row.id) fail("forbidden", "The first version stays in history.");
  const open = await openVersion(db, board, n);
  if (open?.id === row.id) {
    fail(
      "forbidden",
      "This version is the current text. Edit the description first, then delete this version.",
    );
  }
  await db.exec(sql`delete from task_description_versions where id = ${row.id}::uuid`);
  await audit(ctx, {
    actor: caller.actor,
    action: "task.description_version_deleted",
    target: `task:${board.key}/${n}`,
    details: { version: row.id, kind: row.kind, savedAt: row.savedAt },
  });
  if (row.files.length > 0) await markFilesDeleted(ctx, row.files);
  ctx.changed(boardTopic(board.key));
}

/**
 * "Maya is editing...": checks the caller may edit the task, then sends the editing hint on the
 * board's channel. Nothing is stored.
 */
export async function sendEditingHint(
  ctx: Pick<MutationCtx, "db" | "after"> & { caller: Caller },
  boardName: string,
  n: number,
): Promise<void> {
  const board = await findBoard(ctx.db, boardName);
  const caller = await withAccess(ctx.db, board, ctx.caller);
  await findTaskRow(ctx.db, board, n);
  const root = await readableRoot(ctx.db, board, caller, n);
  need(caller, root.channel, "post");
  const hint: LiveHint = { kind: "editing", task: String(n), by: caller.actor };
  const topic = boardTopic(board.key);
  ctx.after(async () => await getRuntime().publishHint?.(topic, hint));
}
