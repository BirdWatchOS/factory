// Files for the signed-in person (docs/plans/board/12-completeness.md#files-and-uploads): the upload
// start (a signed upload form for S3), the upload finish (check the bytes, copy them to a key no form
// names), discarding uploads, whether uploads are set up here, the session file route's access
// check, the file page's data (describe) and the Files list (listFiles). Agents get the same steps in boardApi.ts. Actions do every S3 call; mutations never do,
// because a mutation may run again. The rules shared with the web app are in lib/fileRules.ts.
import * as z from "zod";

import type { Board, FileRow } from "./db/rows";
import { sql } from "./db/sql";
import {
  action,
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  runAction,
  runMutation,
} from "./functions";
import { type BoardReach, findBoard } from "./lib/board";
import { type Caller, withAccess } from "./lib/caller";
import { fail } from "./lib/errors";
import { checkFile, CHECK_BYTES } from "./lib/fileCheck";
import { FileChanged, FileMissing } from "./lib/fileStore";
import { FILE_LIMITS, fileLimits, formSeconds, PREVIEW_TYPES } from "./lib/fileRules";
import { holdsSecret, refuseSecretName, SECRET_IN_FILE } from "./lib/runScope";
import {
  carrierOf,
  checkSize,
  fileNotFound,
  fileReadableSql,
  fileRow,
  fileStore,
  fileView,
  incomingKeyOf,
  listFiles as listBoardFiles,
  mayPostOnBoard,
  previewKeyOf,
  publishFileChange,
  startRow,
} from "./lib/files";
import {
  internalViewerMutation,
  internalViewerQuery,
  viewerMutation,
  viewerQuery,
  type ViewerQueryCtx,
} from "./lib/functions";
import { type Crop, isFinalPreviewError, renderPreview } from "./lib/previews";
import {
  fileDescriptionV,
  fileListV,
  finishUploadResultV,
  startUploadResultV,
} from "./lib/validators";
import { getRuntime } from "./runtime";

const media = z
  .object({
    width: z.number().optional(),
    height: z.number().optional(),
    durationMs: z.number().optional(),
  })
  .optional();

/** The upload start's arguments, shared with the token version (boardApi.ts). */
export const startArgs = {
  board: z.string(),
  name: z.string().max(4_096),
  type: z.string().max(1_024),
  size: z.number(),
  idempotencyKey: z.string().optional(),
  media,
};

// ---------- the upload start ----------

/**
 * The upload start's write for an attachment: the board must exist and the caller may post on it
 * (a load-test person only on their own board), then the size, the caps and the row. Read
 * committed with no board row lock, so starts never queue behind board writes.
 */
export const startUploadRow = internalViewerMutation({
  args: startArgs,
  isolation: "read committed",
  // Files in direct messages stay on their direct board (lib/direct.ts DIRECT_FUNCTIONS).
  handler: async (ctx, a) => await startAttachment(ctx, a, { direct: true }),
});

/**
 * The upload start's write for an attachment, for the signed-in person (startUploadRow) and for a
 * token holder (boardApi.ts): the same checks and caps, always with purpose 'attachment'.
 */
export async function startAttachment(
  ctx: Pick<MutationCtx, "db"> & { caller: Caller },
  a: z.output<z.ZodObject<typeof startArgs>>,
  reach: BoardReach = {},
): Promise<{ file: FileRow; replayed: boolean }> {
  const board = await findBoard(ctx.db, a.board, reach);
  const caller = await withAccess(ctx.db, board, ctx.caller);
  if (!mayPostOnBoard(caller)) fail("forbidden", `You can't post on ${board.name}.`);
  refuseSecretName(caller, a.name);
  const limits = fileLimits(board);
  const size = checkSize(a.size, limits.fileBytes, "Files can be up to 100 MB.");
  return await startRow(
    { db: ctx.db, caller },
    {
      purpose: "attachment",
      board,
      keyPrefix: `attachment/${board.id}`,
      route: "files.start",
      name: a.name,
      type: a.type,
      size,
      idempotencyKey: a.idempotencyKey,
      media: a.media,
    },
  );
}

/** The upload start's answer: a fresh upload form while pending, or the file once ready. */
export async function startAnswer(
  file: FileRow,
  replayed: boolean,
): Promise<z.output<typeof startUploadResultV>> {
  const again = replayed ? { replayed: true as const } : {};
  if (file.state === "ready") {
    return { id: file.id, state: "ready", file: fileView(file), ...again };
  }
  const form = await fileStore().presignPost({
    key: incomingKeyOf(file),
    type: file.declaredType,
    size: file.size,
    seconds: formSeconds(file.size),
  });
  return {
    id: file.id,
    state: "pending",
    url: form.url,
    fields: form.fields,
    expiresAt: form.expiresAt,
    ...again,
  };
}

/**
 * Starts an upload: answers an upload form (a signed S3 POST for one incoming key, the exact size
 * and the type) that lasts its form lifetime (lib/fileRules.ts formSeconds). The browser posts the
 * file to S3 with it, then calls finishUpload. A retry with the same idempotency key gets a fresh
 * form while the file is pending, the file once it is ready, and 410 upload_expired after
 * cleanup.
 */
export const startUpload = action({
  args: startArgs,
  returns: startUploadResultV,
  handler: async (ctx, a) => {
    fileStore();
    const { file, replayed } = await ctx.runMutation(startUploadRow, a);
    return await startAnswer(file, replayed);
  },
});

// ---------- the upload finish ----------

/** The caller's own attachment file, to finish. */
export const fileForFinish = internalViewerQuery({
  args: { id: z.string() },
  handler: async (ctx, a): Promise<FileRow> => {
    const file = await fileRow(ctx.db, a.id);
    if (!file || file.principal !== ctx.caller.principal || file.purpose !== "attachment") {
      fileNotFound(a.id);
    }
    return file;
  },
});

/** A file's row by ID, for a finish that lost a race to read again. */
export const rereadFile = internalQuery({
  args: { id: z.string() },
  handler: async (ctx, a): Promise<FileRow | null> => await fileRow(ctx.db, a.id),
});

/**
 * Claims an upload's finish for the uploaded object's ETag, before any copy: only a pending file
 * no finish claimed, or one claimed for the same ETag (a finish of the same bytes beside this
 * one). Stored in the pending row's etag. No row means another finish has other bytes, or the file
 * is ready or deleted. So the final key only ever gets the bytes one finish checked.
 */
export const claimFinish = internalMutation({
  args: { id: z.string(), etag: z.string() },
  handler: async (ctx, a): Promise<FileRow | null> =>
    await ctx.db.maybe<FileRow>(
      sql`update files set etag = ${a.etag}
          where id = ${a.id} and state = 'pending' and (etag is null or etag = ${a.etag})
          returning *`,
    ),
});

/** Gives up a finish's claim after it failed, so a later finish may check new bytes. */
export const releaseFinish = internalMutation({
  args: { id: z.string(), etag: z.string() },
  handler: async (ctx, a): Promise<void> => {
    await ctx.db.exec(
      sql`update files set etag = null
          where id = ${a.id} and state = 'pending' and etag = ${a.etag}`,
    );
  },
});

/**
 * The upload finish's write. Locks the row: a finish that another finish of the same bytes beat
 * answers its file; a file that the 24-hour cleanup or a discard deleted meanwhile gets purged_at
 * cleared (and deleted_at moved), so the purge job also removes the final copy just made, and
 * answers expired; a pending file another finish claimed for other bytes answers lost. `claimed`
 * is the uploaded object's ETag this finish claimed; `etag` is the final copy's.
 */
export const finishUploadRow = internalMutation({
  args: {
    id: z.string(),
    claimed: z.string(),
    type: z.string(),
    etag: z.string(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    textLines: z.number().nullable(),
  },
  handler: async (
    ctx,
    a,
  ): Promise<{ outcome: "ready" | "already" | "expired" | "lost"; file: FileRow }> => {
    const file = await fileRow(ctx.db, a.id, "for update");
    if (!file) fileNotFound(a.id);
    if (file.state === "ready") return { outcome: "already", file };
    if (file.state === "deleted") {
      await ctx.db.exec(
        sql`update files set purged_at = null,
              deleted_at = greatest(coalesce(deleted_at, 0) + 1, ${Date.now()}::bigint)
            where id = ${file.id}`,
      );
      return { outcome: "expired", file };
    }
    // null: a failed finish of the same bytes gave the claim up; this finish's copy still holds.
    if (file.etag !== null && file.etag !== a.claimed) return { outcome: "lost", file };
    // A profile photo's preview is made with its crop by people.setPhoto, before it answers, never
    // in the background or by the retry job.
    const preview =
      file.purpose === "attachment" &&
      PREVIEW_TYPES.has(a.type) &&
      file.size <= FILE_LIMITS.previewBytes
        ? "pending"
        : "none";
    const ready = await ctx.db.one<FileRow>(
      sql`update files set state = 'ready', type = ${a.type}, etag = ${a.etag},
            width = ${a.width}::int, height = ${a.height}::int, text_lines = ${a.textLines}::smallint,
            ready_at = ${Date.now()}::bigint, preview_state = ${preview}
          where id = ${file.id} returning *`,
    );
    return { outcome: "ready", file: ready };
  },
});

/** A task run's upload held a secret: the finish gives up its claim and refuses. */
class SecretInFile extends Error {}

function expired(): never {
  fail("upload_expired", "This upload expired. Start it again.");
}

function incomplete(message: string): never {
  fail("upload_incomplete", message);
}

const NOT_UPLOADED = "The file isn't uploaded yet. Upload it, then finish.";
/**
 * How much of a task run's upload is checked for secrets (holdsSecret): all of a file up to this
 * size, and the first CHECK_BYTES of a larger one.
 */
export const RUN_SECRET_CHECK_BYTES = 10 * 1024 * 1024;

/** Do a task run's uploaded bytes hold a secret, as text (holdsSecret)? */
async function runUploadHoldsSecret(
  read: (end: number) => Promise<Uint8Array>,
  first: Uint8Array,
  size: number,
): Promise<boolean> {
  const bytes =
    size > first.length && size <= RUN_SECRET_CHECK_BYTES ? await read(size - 1) : first;
  return holdsSecret(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
}
const CHANGED = "The file changed while it was checked. Upload it again.";

/**
 * The upload finish after `file` was loaded with the caller's rights: checks the uploaded object's
 * size, claims the finish for its ETag (claimFinish), checks its first 64 KB (its real type, an
 * image's size, a text file's lines), copies it to the final key only while its ETag is the one
 * checked, marks the row ready, removes the upload and makes the preview after the response. Two
 * finishes at once give one file, and bytes posted again with the same form never reach the final
 * key once a finish claimed other bytes or made the file ready. Shared by the token version
 * (boardApi.ts).
 */
export async function finishFile(ctx: ActionCtx, loaded: FileRow): Promise<FileRow> {
  const store = fileStore();
  if (loaded.state === "ready") return loaded;
  if (loaded.state === "deleted") expired();
  const id = loaded.id;
  // A finish that cannot go on answers what the row says now: another finish may have made it.
  const settle = async (message: string): Promise<FileRow> => {
    const again = await ctx.runQuery(rereadFile, { id });
    if (again?.state === "ready") return again;
    if (!again || again.state === "deleted") expired();
    incomplete(message);
  };
  const incoming = incomingKeyOf(loaded);
  const head = await store.head(incoming);
  if (!head) return await settle(NOT_UPLOADED);
  if (head.size !== loaded.size) incomplete("The uploaded file's size doesn't match.");
  const claimed = await ctx.runMutation(claimFinish, { id, etag: head.etag });
  if (!claimed) return await settle(CHANGED);
  let checked: Awaited<ReturnType<typeof checkFile>>;
  let etag: string;
  try {
    const bytes = await store.getRange(incoming, { end: CHECK_BYTES - 1, ifMatch: head.etag });
    // A task run's upload may carry what the agent read on its machine (design 2.9).
    if (
      loaded.runId !== null &&
      (await runUploadHoldsSecret(
        (end) => store.getRange(incoming, { end, ifMatch: head.etag }),
        bytes,
        loaded.size,
      ))
    ) {
      throw new SecretInFile();
    }
    checked = await checkFile({
      bytes,
      size: loaded.size,
      declared: loaded.declaredType,
      name: loaded.name,
    });
    ({ etag } = await store.copy({
      from: incoming,
      to: loaded.key,
      ifMatch: head.etag,
      type: checked.type,
    }));
  } catch (error) {
    await ctx.runMutation(releaseFinish, { id, etag: head.etag }).catch((failure: unknown) => {
      console.error(`Releasing the finish of ${id} failed:`, failure);
    });
    // Gone: a finish beside this one made the file and removed the upload, or the cleanup ran.
    if (error instanceof FileMissing) return await settle(NOT_UPLOADED);
    if (error instanceof FileChanged) incomplete(CHANGED);
    if (error instanceof SecretInFile) fail("secret_in_text", SECRET_IN_FILE);
    throw error;
  }
  const saved = await ctx.runMutation(finishUploadRow, {
    id,
    claimed: head.etag,
    type: checked.type,
    etag,
    width: checked.width,
    height: checked.height,
    textLines: checked.textLines,
  });
  if (saved.outcome === "expired") expired();
  if (saved.outcome === "lost") incomplete(CHANGED);
  // The bucket's 1-day rule for incoming/ is the backstop when this fails.
  await store.remove([incoming]).catch((error: unknown) => {
    console.error("Removing a finished upload's incoming object failed:", error);
  });
  if (saved.outcome === "ready" && saved.file.previewState === "pending") {
    getRuntime().waitUntil(runAction(makePreview, { id }));
  }
  return saved.file;
}

/**
 * Finishes an upload: the file becomes ready, with its checked type and, for images, its size.
 * 409 upload_incomplete when the bytes are not all there or changed; 410 upload_expired when it
 * was cleaned up. A second finish answers the same file.
 */
export const finishUpload = action({
  args: { id: z.string() },
  returns: finishUploadResultV,
  handler: async (ctx, a) => {
    fileStore();
    const file = await ctx.runQuery(fileForFinish, { id: a.id });
    return { file: fileView(await finishFile(ctx, file)) };
  },
});

// ---------- discarding ----------

/**
 * Discards uploads the person no longer wants: a pending one, or a ready attachment that no live
 * message carries, of their own principal. Others are left alone, and an unknown ID is no error.
 * The purge job removes the objects within a minute. Agents don't need it: their unfinished forms
 * stop counting when they end.
 */
export const discardUploads = viewerMutation({
  args: { ids: z.array(z.string()).min(1).max(FILE_LIMITS.perMessage) },
  returns: z.strictObject({ discarded: z.number() }),
  handler: async (ctx, a) => {
    const discarded = await ctx.db.exec(
      sql`update files f set state = 'deleted', deleted_at = ${Date.now()}::bigint
          where f.id = any(${a.ids}::text[]) and f.principal = ${ctx.caller.principal}
            and (f.state = 'pending'
              or (f.state = 'ready' and f.purpose = 'attachment' and not exists (
                select 1 from message_files mf
                join messages m on m.board_id = mf.board_id and m.n = mf.n
                where mf.file_id = f.id and not m.deleted)))`,
    );
    return { discarded };
  },
});

/** Whether uploads are set up on this server (AWS_ROLE_ARN, FILES_BUCKET and FILES_REGION). */
export const settings = viewerQuery({
  args: {},
  returns: z.strictObject({ enabled: z.boolean() }),
  handler: async () => ({ enabled: getRuntime().files !== null }),
});

// ---------- reading ----------

export interface FileAccess {
  /** What readers see of it. */
  view: ReturnType<typeof fileView>;
  purpose: FileRow["purpose"];
  key: string;
  previewKey: string;
}

/**
 * A file the caller may read, with the caller built for the file's own board (never a board taken
 * from the request), or file_not_found: missing, deleted and hidden all look the same. A
 * load-test person on another board gets "not found" too. A profile photo is readable only as its
 * preview (`preview`), never its original, even by the person: others see only the crop.
 */
export async function readableFile(
  db: ViewerQueryCtx["db"],
  caller: Caller,
  id: string,
  options: { preview?: boolean } = {},
): Promise<{ file: FileRow; board: Board | null; caller: Caller }> {
  const file = await fileRow(db, id);
  if (!file) fileNotFound(id);
  if (file.purpose === "avatar" && !options.preview) fileNotFound(id);
  let board: Board | null = null;
  let onBoard = caller;
  if (file.boardId !== null) {
    board = await db.maybe<Board>(sql`select * from boards where id = ${file.boardId}::uuid`);
    if (!board) fileNotFound(id);
    try {
      onBoard = await withAccess(db, board, caller);
    } catch {
      fileNotFound(id);
    }
  }
  const readable = await db.maybe<{ id: string }>(
    sql`select f.id from files f where f.id = ${file.id}
          and ${fileReadableSql(onBoard, board?.id ?? null)}`,
  );
  if (!readable) fileNotFound(id);
  return { file, board, caller: onBoard };
}

/**
 * The session file route's check: the file when the signed-in person may read it, else
 * file_not_found (missing, deleted and hidden all look the same). The rule runs on the file's own
 * board, with the caller built for that board. `preview` is true for ?preview=1, the only way a
 * profile photo is read.
 */
export const access = internalViewerQuery({
  args: { id: z.string(), preview: z.boolean().optional() },
  handler: async (ctx, a): Promise<FileAccess> =>
    accessOf((await readableFile(ctx.db, ctx.caller, a.id, { preview: a.preview })).file),
});

/** What a file route needs of a readable file: its view and its keys. */
export function accessOf(file: FileRow): FileAccess {
  return {
    view: fileView(file),
    purpose: file.purpose,
    key: file.key,
    previewKey: file.previewKey ?? previewKeyOf(file.id),
  };
}

/**
 * The file page's data: the file, its board, and the newest live message that carries it and
 * that the signed-in person can read (null for their own file no message carries). The same
 * check as the session file route.
 */
export const describe = viewerQuery({
  args: { id: z.string() },
  returns: fileDescriptionV,
  handler: async (ctx, a) => {
    const { file, board, caller } = await readableFile(ctx.db, ctx.caller, a.id);
    return {
      file: fileView(file),
      board: board?.name ?? null,
      message: board ? await carrierOf(ctx.db, board.id, caller, file.id) : null,
    };
  },
});

/** The Files list's arguments, shared with the token version (boardApi.ts). */
export const listFilesArgs = {
  board: z.string(),
  /** A channel path: that channel's files. */
  channel: z.string().optional(),
  /** A task's ID: its brief's and its chat's files. */
  root: z.union([z.string(), z.number()]).optional(),
  /** With root: only the chat's files, not the brief's. */
  chatOnly: z.boolean().optional(),
  /** image, media (video and audio), pdf, text or other. */
  kind: z.string().optional(),
  /** Only files shared by this actor. */
  by: z.string().optional(),
  /** Words that start words of the file's name. */
  q: z.string().optional(),
  /** newest (the default), oldest or name. */
  sort: z.string().optional(),
  /** The previous page's next. */
  before: z.string().optional(),
  /** 1 to 100; 50 by default. */
  limit: z.number().optional(),
};

/**
 * The Files list: files of live messages the signed-in person can read on a board, in a channel,
 * on a task (root), or everywhere they can read, newest first by default. One row per file per
 * message that carries it.
 */
export const listFiles = viewerQuery({
  args: listFilesArgs,
  returns: fileListV,
  handler: async (ctx, a) => {
    // A direct message conversation's Files button lists its files, for its members only.
    const board = await findBoard(ctx.db, a.board, { direct: true });
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { board: _board, ...filters } = a;
    return await listBoardFiles(ctx.db, board, caller, filters);
  },
});

// ---------- previews ----------

/**
 * Claims a just-finished file's first preview: only a ready file whose preview is pending and was
 * never tried. The claim counts the try, so a run that dies (a time or memory limit) still counts.
 * No row means another run has it, or it is done.
 */
export const claimPreview = internalMutation({
  args: { id: z.string() },
  handler: async (ctx, a): Promise<FileRow | null> =>
    await ctx.db.maybe<FileRow>(
      sql`update files set preview_tried_at = ${Date.now()}::bigint,
            preview_attempts = preview_attempts + 1
          where id = ${a.id} and state = 'ready' and preview_state = 'pending'
            and preview_tried_at is null
          returning *`,
    ),
});

/**
 * Stores a made preview. A file deleted while the preview was made (its message was deleted, so
 * the purge may have run already) gets purged_at cleared and deleted_at moved, so the purge job
 * removes the new preview too.
 */
export const savePreview = internalMutation({
  args: {
    id: z.string(),
    previewKey: z.string(),
    placeholder: z.string(),
    animated: z.boolean(),
    hasAlpha: z.boolean(),
    width: z.number(),
    height: z.number(),
  },
  handler: async (ctx, a): Promise<boolean> => {
    const file = await fileRow(ctx.db, a.id, "for update");
    if (!file) return false;
    if (file.state === "deleted") {
      await ctx.db.exec(
        sql`update files set purged_at = null,
              deleted_at = greatest(coalesce(deleted_at, 0) + 1, ${Date.now()}::bigint)
            where id = ${file.id}`,
      );
      return false;
    }
    const saved = await ctx.db.one<FileRow>(
      sql`update files set preview_state = 'ready', preview_key = ${a.previewKey},
            placeholder = ${a.placeholder}, animated = ${a.animated}, has_alpha = ${a.hasAlpha},
            width = coalesce(width, ${a.width}::int), height = coalesce(height, ${a.height}::int)
          where id = ${file.id} returning *`,
    );
    await publishFileChange(ctx, saved);
    return true;
  },
});

/** The most tries at one preview. */
export const PREVIEW_TRIES = 3;

/**
 * Records a failed preview (its claim counted the try): failed, for the minute job to retry, or
 * none (a file card) after the third try or at once for a failure trying again cannot fix.
 */
export const previewFailed = internalMutation({
  args: { id: z.string(), final: z.boolean() },
  handler: async (ctx, a): Promise<void> => {
    const file = await ctx.db.maybe<FileRow>(
      sql`update files set
            preview_state = case when ${a.final} or preview_attempts >= ${PREVIEW_TRIES}
                                 then 'none' else 'failed' end
          where id = ${a.id} and state = 'ready' and preview_state in ('pending', 'failed')
          returning *`,
    );
    // The view goes from "pending" to "none": open tabs show a file card instead.
    if (file?.previewState === "none") await publishFileChange(ctx, file);
  },
});

/** Makes and stores the preview of a claimed file. Never throws: a failure is recorded. */
export async function runPreview(file: FileRow, crop?: Crop): Promise<boolean> {
  const store = getRuntime().files;
  if (!store) return false;
  try {
    const out = await renderPreview(await store.get(file.key), { purpose: file.purpose, crop });
    const previewKey = previewKeyOf(file.id);
    await store.put(previewKey, out.bytes, "image/webp");
    return await runMutation(savePreview, {
      id: file.id,
      previewKey,
      placeholder: out.placeholder,
      animated: out.animated,
      hasAlpha: out.hasAlpha,
      width: out.width,
      height: out.height,
    });
  } catch (error) {
    const final = isFinalPreviewError(error);
    if (!final) console.error(`Making the preview of ${file.id} failed:`, error);
    await runMutation(previewFailed, { id: file.id, final }).catch((failure: unknown) => {
      console.error(`Recording the failed preview of ${file.id} failed:`, failure);
    });
    return false;
  }
}

/** Makes a just-finished file's preview, after the upload finish answered. */
export const makePreview = internalAction({
  args: { id: z.string() },
  handler: async (_ctx, a): Promise<boolean> => {
    const file = await runMutation(claimPreview, { id: a.id });
    return file ? await runPreview(file) : false;
  },
});
