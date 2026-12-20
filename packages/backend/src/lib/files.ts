// Files (docs/plans/board/12-completeness.md#files-and-uploads): what readers see of a file, its S3
// keys, the read rule in SQL, the live hint after a preview, and the upload start's row. The
// functions are in src/files.ts; previews in lib/previews.ts; the cleanup jobs in src/fileJobs.ts.
//
// Keys: incoming/<board id>/<file id> (photos: incoming/people/<file id>) while uploading, then the
// final key (attachment/<board id>/<file id>, avatar/<person id>/<file id>), which no upload form
// ever names, and preview/<file id>.webp.
import type * as z from "zod";

import type { Board, FileRow, FilePurpose } from "../db/rows";
import { sql, type SqlQuery } from "../db/sql";
import type { MutationCtx } from "../functions";
import { boardTopic, peopleTopic } from "../realtime";
import { getRuntime } from "../runtime";
import { type Caller, implies } from "./caller";
import { BoardError, fail } from "./errors";
import type { FileStore } from "./fileStore";
import {
  ATTACHMENT_ID,
  cleanFileName,
  FILE_LIMITS,
  formSeconds,
  newFileId,
  normalizeType,
} from "./fileRules";
import { requestHash } from "./hash";
import * as check from "./validate";
import type { fileViewV } from "./validators";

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
 * The read rule as one SQL condition on a files row `f`: the file is ready, not blocked by a scan,
 * and the caller's principal uploaded it. An attachment is checked on its own board only:
 * `boardId` is that board's ID, never one taken from the request, and the caller was built for it
 * (withAccess, which keeps a load-test person on their own board). Messages that carry files add
 * their clause here (anyone who can read a live message that carries it), and agent tokens narrow
 * the uploader to its own actor. A profile photo is readable by anyone signed in, except that a
 * load-test person sees only photos of their own board's people.
 */
export function fileReadableSql(caller: Caller, boardId: string | null): SqlQuery {
  const usable = sql`f.state = 'ready' and f.scan in ('off', 'clean')`;
  const photo = caller.loadBoardId
    ? sql`exists (select 1 from people p where p.avatar_file = f.id
                      and p.load_board_id = ${caller.loadBoardId}::uuid)`
    : sql`true`;
  if (boardId === null) return sql`(${usable} and f.purpose = 'avatar' and ${photo})`;
  return sql`(${usable} and f.purpose = 'attachment' and f.board_id = ${boardId}::uuid
    and f.principal = ${caller.principal})`;
}

// ---------- live hints ----------

/**
 * Tells open tabs that a file's view changed (its preview was made, or will never be): for an
 * attachment, the board live channel, once per message: not while another file of a message that
 * carries it still waits for its preview. For a photo, the people channel. The origin is null, so
 * the uploader's own tab refetches too. Targeted live updates will change only this function.
 */
export async function publishFileChange(ctx: MutationCtx, file: FileRow): Promise<void> {
  if (file.purpose === "avatar") {
    ctx.changed(peopleTopic());
    return;
  }
  if (file.boardId === null) return;
  const row = await ctx.db.maybe<{ key: string; waiting: boolean }>(
    sql`select b.key, exists (
          select 1 from message_files mf
          join message_files other on other.board_id = mf.board_id and other.n = mf.n
          join files o on o.id = other.file_id
          where mf.file_id = ${file.id} and other.file_id <> ${file.id}
            and o.state = 'ready' and o.preview_state in ('pending', 'failed')
        ) as waiting
        from boards b where b.id = ${file.boardId}::uuid`,
  );
  if (row && !row.waiting) ctx.changed(boardTopic(row.key));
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
  /** Where the final copy goes: attachment/<board id>/<id> or avatar/<person id>/<id>. */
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
      if (found.requestHash !== hash) {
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
    key: `${input.keyPrefix}/${id}`,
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
