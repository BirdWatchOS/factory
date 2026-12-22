// Files (docs/plans/board/12-completeness.md#files-and-uploads): what readers see of a file, its S3
// keys, the read rule in SQL, the live hint after a preview, the upload start's row, attaching
// files to messages (checkAttachments, inside the board write), deleting files no message carries
// any more and removing their objects (markFilesDeleted, purgeFiles), and the Files list. The
// functions are in src/files.ts; previews in lib/previews.ts; the cleanup jobs in src/fileJobs.ts.
//
// Keys: incoming/<board id>/<file id> (photos: incoming/people/<file id>) while uploading, then the
// final key (attachment/<board id>/<file id>/<name>, avatar/<person id>/<file id>/<name>), which
// no upload form ever names, and preview/<file id>.webp. Files uploaded before the name was added
// keep attachment/<board id>/<file id> and avatar/<person id>/<file id>; the final key is always
// read from files.key.
import * as z from "zod";

import type { Board, FileRow, FilePurpose, Message } from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import { internalMutation, type MutationCtx, runMutation } from "../functions";
import { boardTopic, peopleTopic } from "../realtime";
import { getRuntime } from "../runtime";
import { isTaskScope, TASK_SCOPE, viewChannel } from "./scope";
import { loadPaths, readableChannelsSql, readableSql } from "./access";
import type { BoardWrite } from "./board";
import { can, type Caller, implies } from "./caller";
import { BoardError, fail } from "./errors";
import type { FileStore } from "./fileStore";
import {
  ATTACHMENT_ID,
  cleanFileName,
  keyFileName,
  FILE_LIMITS,
  formSeconds,
  isTextType,
  newFileId,
  normalizeType,
  TEXT_TYPES,
} from "./fileRules";
import { requestHash } from "./hash";
import * as check from "./validate";
import type { fileListV, fileMessageV, fileViewV } from "./validators";

export type FileView = z.output<typeof fileViewV>;

/** A file as readers see it. The preview's pending and failed (with retries left) both read "pending". */
export function fileView(f: FileRow): FileView {
  return {
    id: f.id,
    name: f.name,
    type: f.type ?? f.declaredType,
    size: f.size,
    width: f.width,
    height: f.height,
    durationMs: f.durationMs,
    animated: f.animated,
    hasAlpha: f.hasAlpha,
    lines: f.textLines,
    placeholder: f.placeholder,
    preview: f.previewState === "ready" ? "ready" : f.previewState === "none" ? "none" : "pending",
    scan: f.scan,
  };
}

// ---------- keys ----------

export function previewKeyOf(id: string): string {
  return `preview/${id}.webp`;
}

/** Where the upload form puts the bytes. */
export function incomingKeyOf(f: Pick<FileRow, "id" | "boardId">): string {
  return `incoming/${f.boardId ?? "people"}/${f.id}`;
}

/** Every object a file may have in S3: the final copy, the preview and the upload. */
export function objectKeysOf(f: Pick<FileRow, "id" | "boardId" | "key">): string[] {
  return [f.key, previewKeyOf(f.id), incomingKeyOf(f)];
}

/** The file store, or files_not_set_up (503) when this server has none. */
export function fileStore(): FileStore {
  const store = getRuntime().files;
  if (!store) fail("files_not_set_up", "File uploads aren't set up here.");
  return store;
}

/** A file's row by ID, or null. Only IDs of the right shape reach the database. */
export async function fileRow(
  db: { maybe<T>(q: SqlQuery): Promise<T | null> },
  id: string,
  lock: "" | "for update" = "",
): Promise<FileRow | null> {
  if (!ATTACHMENT_ID.test(id)) return null;
  return await db.maybe<FileRow>(sql`select * from files where id = ${id} ${sql.raw(lock)}`);
}

export function fileNotFound(id: string): never {
  fail("file_not_found", `No file ${id}.`);
}

// ---------- reading ----------

/**
 * Whether the caller counts as a file's uploader: its principal started the upload, and for a
 * token (never the signed-in person in the web app) its own actor did, and for a task run's token
 * its own run did (all of a sender's runs share one actor). A service
 * key counts only for files started since the key was made, so a later key of the same service
 * (made after the old one was revoked, perhaps with narrower grants) never inherits the old key's
 * uploads. A service caller with no key time (the system caller) uploads nothing.
 */
export function isUploader(
  caller: Caller,
  f: Pick<FileRow, "principal" | "createdAt" | "uploadedBy" | "runId">,
): boolean {
  if (f.principal !== caller.principal) return false;
  // A token counts only for what its own actor uploaded (D150): a person's agent, or a task
  // run, never for the person's files elsewhere.
  if (caller.viewer !== true && f.uploadedBy !== caller.actor) return false;
  if (caller.onlyTask && f.runId !== caller.onlyTask.runId) return false;
  if (caller.kind !== "service") return true;
  return caller.keySince !== undefined && f.createdAt >= caller.keySince;
}

/** isUploader as one SQL condition on a files row `f`. */
function uploaderSql(caller: Caller): SqlQuery {
  const own = caller.viewer === true ? sql`true` : sql`f.uploaded_by = ${caller.actor}::text`;
  const run = caller.onlyTask ? sql`f.run_id = ${caller.onlyTask.runId}::uuid` : sql`true`;
  const actor = sql`(${own} and ${run})`;
  if (caller.kind !== "service") return sql`(f.principal = ${caller.principal} and ${actor})`;
  if (caller.keySince === undefined) return sql`false`;
  return sql`(f.principal = ${caller.principal} and ${actor}
    and f.created_at >= ${caller.keySince}::bigint)`;
}

/**
 * For a task run's caller, the roots whose messages' files it may read (lib/runScope.ts): a
 * condition on the carrying message `m`. true for everyone else.
 */
function runRootsSql(caller: Caller): SqlQuery {
  const roots = caller.onlyTask?.roots;
  if (!caller.onlyTask) return sql`true`;
  return sql`coalesce(m.re, m.n) = any(${[...(roots ?? [caller.onlyTask.n])]}::bigint[])`;
}

/**
 * The read rule as one SQL condition on a files row `f`: the file is ready, not blocked by a scan,
 * and either the caller is its uploader (isUploader) or the caller can read a live message on its
 * board that carries it. An attachment is checked on its own board only: `boardId` is that
 * board's ID, never one taken from the request, and the caller was built for it (withAccess,
 * which keeps a load-test person on their own board). Direct messages add their clause next to the
 * message one, and agent tokens narrow the uploader to its own actor. A profile photo is readable
 * by anyone signed in only while it is the photo of a person who is not disabled and its preview
 * is made (an upload nobody took, or a disabled person's photo, is hidden), and only as its
 * preview (readableFile); a load-test person sees only photos of their own board's people.
 */
export function fileReadableSql(caller: Caller, boardId: string | null): SqlQuery {
  const usable = sql`f.state = 'ready' and f.scan in ('off', 'clean')`;
  const sameBoard = caller.loadBoardId
    ? sql`p.load_board_id = ${caller.loadBoardId}::uuid`
    : sql`true`;
  if (boardId === null) {
    return sql`(${usable} and f.purpose = 'avatar' and f.preview_state = 'ready'
      and exists (select 1 from people p where p.avatar_file = f.id
                    and p.disabled_at is null and ${sameBoard}))`;
  }
  return sql`(${usable} and f.purpose = 'attachment' and f.board_id = ${boardId}::uuid
    and (${uploaderSql(caller)} or exists (
      select 1 from message_files mf
      join messages m on m.board_id = mf.board_id and m.n = mf.n
      where mf.file_id = f.id and mf.board_id = ${boardId}::uuid and not m.deleted
        and ${readableSql(caller, boardId, sql.raw("m.channel"))} and ${runRootsSql(caller)})))`;
}

// ---------- live hints ----------

/**
 * Tells open tabs that a file's view changed (its preview was made, or will never be): for an
 * attachment, the board live channel, only when a message carries it (a file still in the
 * composer is in no one's view; the post publishes its own hint), and once per message: not while
 * another file of a message that carries it still waits for its preview. For a photo, the people
 * channel. The origin is null, so the uploader's own tab refetches too. Targeted live updates will
 * change only this function.
 */
export async function publishFileChange(ctx: MutationCtx, file: FileRow): Promise<void> {
  if (file.purpose === "avatar") {
    ctx.changed(peopleTopic());
    return;
  }
  if (file.boardId === null) return;
  const row = await ctx.db.maybe<{ key: string; carried: boolean; waiting: boolean }>(
    sql`select b.key,
          exists (select 1 from message_files mf where mf.file_id = ${file.id}) as carried,
          exists (
          select 1 from message_files mf
          join message_files other on other.board_id = mf.board_id and other.n = mf.n
          join files o on o.id = other.file_id
          where mf.file_id = ${file.id} and other.file_id <> ${file.id}
            and o.state = 'ready' and o.preview_state in ('pending', 'failed')
        ) as waiting
        from boards b where b.id = ${file.boardId}::uuid`,
  );
  if (row?.carried && !row.waiting) ctx.changed(boardTopic(row.key));
}

// ---------- the upload start ----------

/** Display hints the browser read before the upload, from a video or audio element. */
export interface Media {
  width?: number | undefined;
  height?: number | undefined;
  durationMs?: number | undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function within(value: number | undefined, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? Math.round(value)
    : null;
}

/** media kept only for video and audio, each value clamped to a sane range or dropped. */
export function mediaHints(type: string, media: Media | undefined) {
  const video = type.startsWith("video/");
  const audio = type.startsWith("audio/");
  if (!media || (!video && !audio)) return { width: null, height: null, durationMs: null };
  return {
    width: video ? within(media.width, 1, 16_384) : null,
    height: video ? within(media.height, 1, 16_384) : null,
    durationMs: within(media.durationMs, 0, DAY_MS),
  };
}

/** The size rule of every upload start: a whole number from 1 to maxBytes. */
export function checkSize(size: number, maxBytes: number, tooLarge: string): number {
  if (!Number.isInteger(size) || size < 0) {
    fail("invalid_request", "size is the file's length in bytes: a whole number.");
  }
  if (size === 0) fail("invalid_request", "The file is empty.");
  if (size > maxBytes) fail("too_large", tooLarge);
  return size;
}

/** May the caller post anywhere on the board? People may; a service key needs a post grant. */
export function mayPostOnBoard(caller: Caller): boolean {
  if (caller.kind === "person") return true;
  return caller.grants.some((g) => g.can.some((p) => implies(p, "post")));
}

function rateLimited(retryAfter: number, message: string): BoardError {
  return new BoardError({ code: "rate_limited", message, status: 429, retryAfter });
}

/**
 * The caps on new upload starts, per principal, counted in Postgres: at most 20 live upload forms
 * (a pending file whose form has not ended) and 300 starts an hour. The caller holds the
 * principal's advisory lock, so two starts at the cap give one refusal, whichever profile makes
 * them.
 */
async function checkCaps(db: MutationCtx["db"], principal: string, now: number): Promise<void> {
  const counts = await db.one<{
    live: number;
    firstEnd: number | null;
    hour: number;
    oldest: number | null;
  }>(
    sql`select
          (select count(*)::int from files
            where principal = ${principal} and state = 'pending'
              and form_expires_at > ${now}::bigint) as live,
          (select min(form_expires_at) from files
            where principal = ${principal} and state = 'pending'
              and form_expires_at > ${now}::bigint) as first_end,
          (select count(*)::int from files
            where principal = ${principal} and created_at > ${now - HOUR_MS}::bigint) as hour,
          (select min(created_at) from files
            where principal = ${principal} and created_at > ${now - HOUR_MS}::bigint) as oldest`,
  );
  const { liveForms, startsPerHour } = FILE_LIMITS;
  if (counts.hour >= startsPerHour) {
    const retryAfter = Math.max(1, Math.ceil(((counts.oldest ?? now) + HOUR_MS - now) / 1000));
    const minutes = Math.max(1, Math.ceil(retryAfter / 60));
    throw rateLimited(
      retryAfter,
      `You started ${startsPerHour} uploads in the last hour. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    );
  }
  if (counts.live >= liveForms) {
    const retryAfter = Math.max(5, Math.ceil(((counts.firstEnd ?? now) - now) / 1000));
    throw rateLimited(
      retryAfter,
      `You have ${liveForms} uploads in progress. Wait for them to finish.`,
    );
  }
}

export interface StartInput {
  purpose: FilePurpose;
  /** The board, for an attachment; null for a profile photo. */
  board: Pick<Board, "id" | "key"> | null;
  /** Where the final copy goes, before /<id>/<name>: attachment/<board id> or avatar/<person id>. */
  keyPrefix: string;
  /** The route name in the idempotency hash, so a photo start never replays an attachment's. */
  route: string;
  name: string;
  type: string;
  size: number;
  idempotencyKey?: string | undefined;
  media?: Media | undefined;
}

/**
 * The upload start's write, under one advisory lock per principal: a replay of the same
 * idempotency key (the pending file, to sign a fresh form for; the ready file; or 410
 * upload_expired once it was cleaned up), else the caps, then a new pending row. A replay adds no
 * upload, so the caps never refuse it. The caller checked rights and the size. Returns the row
 * and whether it was a replay. A replay of a pending file moves its form's end.
 */
export async function startRow(
  ctx: Pick<MutationCtx, "db"> & { caller: Caller },
  input: StartInput,
): Promise<{ file: FileRow; replayed: boolean }> {
  const { db, caller } = ctx;
  const now = Date.now();
  const name = cleanFileName(input.name);
  const type = normalizeType(input.type);
  const key = check.idempotencyKey(input.idempotencyKey);
  const hash = requestHash(input.route, {
    board: input.board?.key ?? null,
    name,
    type,
    size: input.size,
  });
  const formEnd = now + formSeconds(input.size) * 1000;
  // One lock per principal (not per actor), so two profiles of one person queue here too.
  await db.exec(sql`select pg_advisory_xact_lock(hashtext(${`files:${caller.principal}`}))`);
  if (key !== null) {
    const found = await db.maybe<FileRow>(
      sql`select * from files where principal = ${caller.principal} and client_key = ${key}
          for update`,
    );
    if (found) {
      // A later key of the same service never replays an earlier key's start (isUploader).
      if (!isUploader(caller, found) || found.requestHash !== hash) {
        fail("conflict", "This idempotency key was used for a different upload.");
      }
      if (found.state === "deleted") {
        fail("upload_expired", "This upload expired. Start it again.");
      }
      if (found.state === "pending") {
        await db.exec(sql`update files set form_expires_at = ${formEnd} where id = ${found.id}`);
        return { file: { ...found, formExpiresAt: formEnd }, replayed: true };
      }
      return { file: found, replayed: true };
    }
  }
  await checkCaps(db, caller.principal, now);
  const id = newFileId();
  const hints = mediaHints(type, input.media);
  const file = await db.insert("files", {
    id,
    boardId: input.board?.id ?? null,
    purpose: input.purpose,
    key: `${input.keyPrefix}/${id}/${keyFileName(name)}`,
    name,
    declaredType: type,
    type: null,
    size: input.size,
    etag: null,
    width: hints.width,
    height: hints.height,
    durationMs: hints.durationMs,
    animated: false,
    hasAlpha: false,
    textLines: null,
    placeholder: null,
    previewKey: null,
    previewState: "none",
    previewAttempts: 0,
    previewTriedAt: null,
    state: "pending",
    scan: "off",
    uploadedBy: caller.actor,
    principal: caller.principal,
    runId: caller.onlyTask?.runId ?? null,
    clientKey: key,
    requestHash: hash,
    formExpiresAt: formEnd,
    createdAt: now,
    readyAt: null,
    deletedAt: null,
    purgedAt: null,
  });
  return { file, replayed: false };
}

// ---------- files on messages ----------

/** A message's files in order, by message number: one query for any number of messages. */
export async function loadMessageFiles(
  db: Pick<Db, "many">,
  boardId: string,
  ns: readonly number[],
): Promise<Map<number, FileRow[]>> {
  const out = new Map<number, FileRow[]>();
  if (ns.length === 0) return out;
  for (const n of ns) out.set(n, []);
  const rows = await db.many<FileRow & { carrierN: number }>(
    sql`select mf.n as carrier_n, f.* from message_files mf
        join files f on f.id = mf.file_id
        where mf.board_id = ${boardId}::uuid and mf.n = any(${[...ns]}::bigint[])
          and f.state = 'ready'
        order by mf.n, mf.position`,
  );
  for (const { carrierN, ...file } of rows) out.get(carrierN)?.push(file);
  return out;
}

/** One message's files, in order. */
export async function messageFiles(
  db: Pick<Db, "many">,
  boardId: string,
  n: number,
): Promise<FileRow[]> {
  return (await loadMessageFiles(db, boardId, [n])).get(n) ?? [];
}

/** The IDs of the files a message carries, in order; for an edit to compare against. */
export async function attachedIds(w: BoardWrite, n: number): Promise<string[]> {
  const rows = await w.db.many<{ fileId: string }>(
    sql`select file_id from message_files where board_id = ${w.board.id}::uuid and n = ${n}
        order by position`,
  );
  return rows.map((r) => r.fileId);
}

/**
 * The shape of a message's list of file IDs: at most 10, each once. Its files are checked with
 * checkAttachments.
 */
export function checkAttachmentList(ids: readonly string[]): void {
  if (ids.length > FILE_LIMITS.perMessage) {
    fail("too_large", `A message can carry up to ${FILE_LIMITS.perMessage} files.`);
  }
  if (new Set(ids).size !== ids.length) fail("invalid_request", "A file is attached twice.");
}

/**
 * Checks the files a message is about to carry, inside the board write, after the channel and
 * access checks: each is a ready attachment on this board, not blocked by a scan, and either the
 * caller is its uploader (isUploader) or a live message in the same channel (exact path, not a
 * parent or a child) already carries it; in the task scope, on the same task (`root`). The
 * caller's own pending upload is file_not_ready; anything else is file_not_found, so an ID never
 * reveals a file. Returns the files in the order given.
 *
 * The rows get a new row version (an update that changes nothing), held until the write ends, not
 * just a lock. A discard or a cleanup job (serializable) that read the file as carried by nothing
 * before this write committed then fails with a serialization error when it reaches the row, and
 * runs again on a fresh snapshot that sees the new carrier; while this write runs, the cleanup
 * jobs skip the row (`for update skip locked`). One that commits first leaves the row deleted,
 * and this write answers file_not_found. So a file is never attached and cleaned up at once.
 */
export async function checkAttachments(
  w: BoardWrite,
  where: { channel: string; root: number },
  ids: readonly string[],
): Promise<FileRow[]> {
  checkAttachmentList(ids);
  if (ids.length === 0) return [];
  for (const id of ids) if (!ATTACHMENT_ID.test(id)) fileNotFound(id);
  const rows = await w.db.many<FileRow>(
    sql`update files set state = state where id = any(${[...ids]}::text[]) returning *`,
  );
  const byId = new Map(rows.map((f) => [f.id, f]));
  const others: string[] = [];
  for (const id of ids) {
    const f = byId.get(id);
    if (!f || f.purpose !== "attachment" || f.boardId !== w.board.id || f.scan === "threat") {
      fileNotFound(id);
    }
    const own = isUploader(w.caller, f);
    if (f.state === "pending" && own) fail("file_not_ready", `${f.name} is still uploading.`);
    if (f.state !== "ready") fileNotFound(id);
    if (!own) others.push(id);
  }
  if (others.length > 0) {
    const place = isTaskScope(where.channel)
      ? sql`mf.channel = ${TASK_SCOPE}::text and mf.root = ${where.root}::bigint`
      : sql`mf.channel = ${where.channel}::text`;
    const carried = await w.db.many<{ fileId: string }>(
      sql`select distinct mf.file_id from message_files mf
          join messages m on m.board_id = mf.board_id and m.n = mf.n
          where mf.board_id = ${w.board.id}::uuid and mf.file_id = any(${others}::text[])
            and not m.deleted and ${place}`,
    );
    const shared = new Set(carried.map((r) => r.fileId));
    for (const id of others) if (!shared.has(id)) fileNotFound(id);
  }
  return ids.map((id) => byId.get(id)!);
}

/**
 * Writes the rows that say which files a message carries, in one statement. channel, root and
 * shared_by copy the message's; a file kept from before an edit keeps its created_at.
 */
export async function writeMessageFiles(
  w: BoardWrite,
  m: Pick<Message, "n" | "channel" | "re" | "author">,
  ids: readonly string[],
  since: ReadonlyMap<string, number> = new Map(),
): Promise<void> {
  if (ids.length === 0) return;
  const rows = ids.map((id, position) => ({ id, position, at: since.get(id) ?? w.now }));
  await w.db.exec(
    sql`insert into message_files (board_id, n, file_id, position, channel, root, shared_by,
          created_at)
        select ${w.board.id}::uuid, ${m.n}::bigint, x.id, x.position, ${m.channel}::text,
          ${m.re ?? m.n}::bigint, ${m.author.actor}::text, x.at
        from jsonb_to_recordset(${sql.json(rows)}::jsonb) as x(id text, position smallint, at bigint)`,
  );
}

/**
 * Sets the files a message carries to `ids` (the full new list, in order) and returns the IDs it
 * no longer carries. The old rows go first, so positions never collide.
 */
export async function replaceMessageFiles(
  w: BoardWrite,
  m: Pick<Message, "n" | "channel" | "re" | "author">,
  ids: readonly string[],
): Promise<string[]> {
  const old = await w.db.many<{ fileId: string; createdAt: number }>(
    sql`delete from message_files where board_id = ${w.board.id}::uuid and n = ${m.n}
        returning file_id, created_at`,
  );
  await writeMessageFiles(w, m, ids, new Map(old.map((r) => [r.fileId, r.createdAt])));
  const kept = new Set(ids);
  return old.map((r) => r.fileId).filter((id) => !kept.has(id));
}

/**
 * The condition that a files row `f` is carried by nothing any more. A message that is deleted
 * loses its message_files rows, so every row is a live carrier. A task description's version
 * that lists the file keeps it too (lib/description.ts), so restoring that version never shows a
 * missing image; the file goes once the last version listing it is deleted. Scheduled messages
 * add their clause here.
 */
export const orphanedFilesSql = sql`not exists (select 1 from message_files mf where mf.file_id = f.id)
  and not exists (
    select 1 from task_description_versions v
    where v.files @> jsonb_build_array(f.id)
  )`;

/**
 * Marks deleted the attachments among `ids` that no message carries any more, and after the write
 * commits removes their objects from S3 (purgeFiles). When that fails, or this server has no
 * file store, the minute job removes them later. Returns the IDs it deleted.
 */
export async function markFilesDeleted(
  ctx: Pick<MutationCtx, "db" | "after">,
  ids: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await ctx.db.many<{ id: string }>(
    sql`update files f set state = 'deleted', deleted_at = ${Date.now()}::bigint
        where f.id = any(${[...ids]}::text[]) and f.purpose = 'attachment' and f.state = 'ready'
          and ${orphanedFilesSql}
        returning f.id`,
  );
  const deleted = rows.map((r) => r.id);
  if (deleted.length > 0) ctx.after(() => purgeFiles(deleted));
  return deleted;
}

/** A title for a root with no title and no text: its first file's name, cut to one short line. */
export function fileTitle(name: string): string {
  const line = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").trim();
  return [...line].slice(0, 120).join("").trim() || "file";
}

/** The excerpt of a message with no text: "Shared report.pdf", "Shared 3 files", or "". */
export function filesExcerpt(files: readonly Pick<FileRow, "name">[]): string {
  if (files.length === 0) return "";
  return files.length === 1 ? `Shared ${files[0]!.name}` : `Shared ${files.length} files`;
}

// ---------- purging ----------

const PURGE_AFTER_MS = 30_000;
const PURGE_BATCH = 500;

type Purgeable = Pick<FileRow, "id" | "boardId" | "key" | "deletedAt">;

/**
 * Deleted files whose objects may still be there: by ID, or every one deleted more than 30 seconds
 * ago (so an after-commit purge goes first), up to 500.
 */
export const purgeBatch = internalMutation({
  args: { ids: z.array(z.string()).optional() },
  handler: async (ctx, a): Promise<Purgeable[]> => {
    const which =
      a.ids === undefined
        ? sql`deleted_at < ${Date.now() - PURGE_AFTER_MS}::bigint`
        : sql`id = any(${a.ids}::text[])`;
    return await ctx.db.many<Purgeable>(
      sql`select id, board_id, key, deleted_at from files
          where state = 'deleted' and purged_at is null and ${which}
          order by deleted_at, id limit ${PURGE_BATCH}
          for update skip locked`,
    );
  },
});

/**
 * Marks files purged, each only while its deleted_at is the one read before the objects were
 * removed: a preview or final copy written after that moves deleted_at, so the next run removes it.
 */
export const markPurged = internalMutation({
  args: { files: z.array(z.object({ id: z.string(), deletedAt: z.number().nullable() })) },
  handler: async (ctx, a): Promise<number> =>
    await ctx.db.exec(
      sql`update files f set purged_at = ${Date.now()}::bigint
          from jsonb_to_recordset(${sql.json(a.files)}::jsonb) as x(id text, "deletedAt" bigint)
          where f.id = x.id and f.state = 'deleted' and f.purged_at is null
            and f.deleted_at is not distinct from x."deletedAt"`,
    ),
});

/**
 * Removes the objects of deleted files from S3 (final copy, preview, upload) and marks them purged.
 * With ids, only those files and at once (right after the write that deleted them); without, every
 * file deleted more than 30 seconds ago (the minute job). Returns how many it purged.
 */
export async function purgeFiles(ids?: string[]): Promise<number> {
  const store = getRuntime().files;
  if (!store) return 0;
  let purged = 0;
  for (;;) {
    const batch = await runMutation(purgeBatch, ids === undefined ? {} : { ids });
    if (batch.length === 0) return purged;
    await store.remove(batch.flatMap(objectKeysOf));
    purged += await runMutation(markPurged, {
      files: batch.map((f) => ({ id: f.id, deletedAt: f.deletedAt })),
    });
    if (batch.length < PURGE_BATCH || ids !== undefined) return purged;
  }
}

// ---------- the Files list ----------

export type FileMessage = z.output<typeof fileMessageV>;

export type FileKindFilter = "image" | "media" | "pdf" | "text" | "other";

const TEXT_TYPE_LIST = [...TEXT_TYPES].filter(isTextType);

/** fileKind (lib/fileRules.ts) on a ready files row `f`, as SQL; media is video and audio. */
function kindSql(kind: FileKindFilter): SqlQuery {
  const image = sql`(f.type like 'image/%' and f.type <> 'image/svg+xml')`;
  const media = sql`(f.type like 'video/%' or f.type like 'audio/%')`;
  const pdf = sql`f.type = 'application/pdf'`;
  const text = sql`f.type = any(${TEXT_TYPE_LIST}::text[])`;
  switch (kind) {
    case "image":
      return image;
    case "media":
      return media;
    case "pdf":
      return pdf;
    case "text":
      return text;
    case "other":
      return sql`not (${image} or ${media} or ${pdf} or ${text})`;
  }
}

/** Splits a name filter into words, as the files_search_name index splits names. */
const NAME_SPLIT = /[\s\p{Cc}!-/:-@[-`{-~]+/u;

/** A word quoted for to_tsquery, so tsquery syntax in it is plain text. */
function quoteWord(word: string): string {
  return `'${word.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
}

/**
 * The name filter as a to_tsquery: every word must start a word of the name. A one-character word
 * matches a whole word only, so `a` never reads every file. null when it has no words.
 */
export function nameQuery(q: string): string | null {
  const words = q.split(NAME_SPLIT).filter((w) => w.length > 0);
  if (words.length === 0) return null;
  return words.map((w) => ([...w].length >= 2 ? `${quoteWord(w)}:*` : quoteWord(w))).join(" & ");
}

export interface FileListFilters {
  channel?: string | undefined;
  root?: string | number | undefined;
  chatOnly?: boolean | undefined;
  kind?: string | undefined;
  by?: string | undefined;
  q?: string | undefined;
  sort?: string | undefined;
  before?: string | undefined;
  limit?: number | undefined;
}

const SORTS = ["newest", "oldest", "name"] as const;
type Sort = (typeof SORTS)[number];
const KINDS: readonly FileKindFilter[] = ["image", "media", "pdf", "text", "other"];

/** The Files list's cursor: the last row's sort key, as base64url JSON. */
function encodeCursor(sort: Sort, key: Array<string | number>): string {
  return Buffer.from(JSON.stringify([sort, ...key])).toString("base64url");
}

function decodeCursor(sort: Sort, cursor: string): Array<string | number> {
  const bad = (): never => fail("invalid_cursor", "The cursor is not one we issued.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return bad();
  }
  if (!Array.isArray(parsed) || parsed[0] !== sort) return bad();
  const key = parsed.slice(1) as unknown[];
  const shape =
    sort === "name" ? ["string", "string", "number", "number"] : ["number", "number", "number"];
  if (key.length !== shape.length) return bad();
  for (const [i, type] of shape.entries()) {
    const v = key[i];
    if (typeof v !== type || (typeof v === "number" && !Number.isSafeInteger(v))) return bad();
  }
  return key as Array<string | number>;
}

/**
 * The Files list: the files of live messages the caller can read on this board, one row per file
 * per message that carries it. In a channel (exact path), on a task (`root`, a live task root;
 * `chatOnly` leaves out the brief's own files), or with neither, everywhere the caller can read.
 * Every mode filters each row by the read rule too, so a wrong scope can never widen the list.
 */
export async function listFiles(
  db: Db,
  board: Board,
  caller: Caller,
  f: FileListFilters,
): Promise<z.output<typeof fileListV>> {
  if (f.channel !== undefined && f.root !== undefined) {
    fail("invalid_request", "Pass at most one of channel and root.");
  }
  if (f.chatOnly && f.root === undefined) fail("invalid_request", "chatOnly needs root.");
  const sort = (f.sort ?? "newest") as Sort;
  if (!SORTS.includes(sort)) fail("invalid_request", "sort is newest, oldest or name.");
  const kind = f.kind as FileKindFilter | undefined;
  if (kind !== undefined && !KINDS.includes(kind)) {
    fail("invalid_request", "kind is image, media, pdf, text or other.");
  }
  if (f.q !== undefined && f.q.length > 100) {
    fail("invalid_request", "A name filter is at most 100 characters.");
  }
  const limit = f.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    fail("invalid_request", "limit is a whole number from 1 to 100.");
  }
  const where: SqlQuery[] = [sql`mf.board_id = ${board.id}::uuid`];
  if (f.channel !== undefined) {
    const path = check.channelPath(f.channel);
    await loadPaths(db, caller.access!, [path]);
    if (!can(caller, path, "read")) fail("channel_not_found", `No channel #${path}.`);
    where.push(sql`mf.channel = ${path}::text`);
  } else if (f.root !== undefined) {
    const n = check.messageNumber(f.root);
    const missing = (): never => fail("message_not_found", `No task #${n}.`);
    const root = await db.maybe<Message>(
      sql`select * from messages where board_id = ${board.id}::uuid and n = ${n}::bigint`,
    );
    if (!root || !root.isTask || root.re !== null || root.deleted) return missing();
    await loadPaths(db, caller.access!, [root.channel]);
    if (!can(caller, root.channel, "read")) return missing();
    where.push(sql`mf.root = ${n}::bigint`);
    if (f.chatOnly) where.push(sql`mf.n <> ${n}::bigint`);
  } else {
    where.push(sql`mf.channel in (${readableChannelsSql(caller, board.id)})`);
  }
  where.push(readableSql(caller, board.id, sql.raw("mf.channel")));
  if (kind !== undefined) where.push(kindSql(kind));
  if (f.by !== undefined) where.push(sql`mf.shared_by = ${f.by}::text`);
  const words = f.q === undefined ? null : nameQuery(f.q);
  if (words !== null) {
    where.push(
      sql`to_tsvector('simple', regexp_replace(f.name, '[[:punct:]]+', ' ', 'g'))
          @@ to_tsquery('simple', ${words})`,
    );
  }
  const nameKey = sql.raw(`lower(f.name) collate "C"`);
  if (f.before !== undefined) {
    const c = decodeCursor(sort, f.before);
    if (sort === "newest") {
      where.push(
        sql`(mf.created_at, mf.n, -mf.position) < (${c[0]}::bigint, ${c[1]}::bigint, ${-(c[2] as number)}::int)`,
      );
    } else if (sort === "oldest") {
      where.push(
        sql`(mf.created_at, mf.n, mf.position) > (${c[0]}::bigint, ${c[1]}::bigint, ${c[2]}::int)`,
      );
    } else {
      where.push(
        sql`(${nameKey}, f.id collate "C", mf.n, mf.position)
            > (${c[0]}::text collate "C", ${c[1]}::text collate "C", ${c[2]}::bigint, ${c[3]}::int)`,
      );
    }
  }
  const order =
    sort === "newest"
      ? sql`mf.created_at desc, mf.n desc, mf.position`
      : sort === "oldest"
        ? sql`mf.created_at, mf.n, mf.position`
        : sql`${nameKey}, f.id collate "C", mf.n, mf.position`;
  const rows = await db.many<
    FileRow & {
      carrierN: number;
      carrierPosition: number;
      carrierChannel: string;
      carrierRoot: number;
      sharedAt: number;
      sortName: string;
      messageAuthor: Message["author"];
      messageCreatedAt: number;
    }
  >(
    sql`select f.*, mf.n as carrier_n, mf.position as carrier_position,
          mf.channel as carrier_channel, mf.root as carrier_root, mf.created_at as shared_at,
          lower(f.name) as sort_name, m.author as message_author, m.created_at as message_created_at
        from message_files mf
        join messages m on m.board_id = mf.board_id and m.n = mf.n and not m.deleted
        join files f on f.id = mf.file_id and f.state = 'ready' and f.scan in ('off', 'clean')
        where ${sql.join(where, " and ")}
        order by ${order}
        limit ${limit + 1}`,
  );
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  let next: string | null = null;
  if (rows.length > limit && last) {
    next = encodeCursor(
      sort,
      sort === "name"
        ? [last.sortName, last.id, last.carrierN, last.carrierPosition]
        : [last.sharedAt, last.carrierN, last.carrierPosition],
    );
  }
  return {
    files: page.map((r) => ({
      file: fileView(r),
      message: {
        id: String(r.carrierN),
        root: String(r.carrierRoot),
        channel: viewChannel(r.carrierChannel),
        author: r.messageAuthor,
        createdAt: r.messageCreatedAt,
      },
    })),
    next,
  };
}

/**
 * The newest live message on the file's board that carries it and that the caller can read, for
 * the file page; null when none does (the uploader's own file no message carries).
 */
export async function carrierOf(
  db: Db,
  boardId: string,
  caller: Caller,
  fileId: string,
): Promise<FileMessage | null> {
  const m = await db.maybe<Message>(
    sql`select m.* from message_files mf
        join messages m on m.board_id = mf.board_id and m.n = mf.n
        where mf.board_id = ${boardId}::uuid and mf.file_id = ${fileId} and not m.deleted
          and ${readableSql(caller, boardId, sql.raw("m.channel"))}
        order by m.created_at desc, m.n desc limit 1`,
  );
  if (!m) return null;
  return {
    id: String(m.n),
    root: String(m.re ?? m.n),
    channel: viewChannel(m.channel),
    author: m.author,
    createdAt: m.createdAt,
  };
}
