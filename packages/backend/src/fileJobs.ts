// The file jobs (docs/plans/board/12-completeness.md#deleting-and-cleanup), run by src/jobs.ts.
// Every minute: remove the objects of deleted files (purge), and retry previews. Every day: delete
// uploads still pending after 24 hours, profile photo uploads no person took after a day, and
// forget deleted rows a week after their objects went. Each job returns at once when this server
// has no file store; rows marked deleted meanwhile are purged once one exists.
//
// S3 calls run between the job's transactions, never inside them. Rows are taken with
// `for update skip locked`, so two overlapping runs never take the same row.
import * as z from "zod";

import type { FileRow } from "./db/rows";
import { sql } from "./db/sql";
import { internalMutation, runMutation } from "./functions";
import { objectKeysOf } from "./lib/files";
import { getRuntime } from "./runtime";
import { runPreview } from "./files";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a deleted file waits before the purge, so an after-commit delete goes first. */
const PURGE_AFTER_MS = 30_000;
const PURGE_BATCH = 500;
const EXPIRE_BATCH = 500;
const PREVIEW_BATCH = 5;

type Purgeable = Pick<FileRow, "id" | "boardId" | "key" | "deletedAt">;

/**
 * Deleted files whose objects may still be there: by ID, or every one deleted more than 30 seconds
 * ago, up to 500.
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

/** The minute job: removes the objects of files deleted more than 30 seconds ago. */
export async function purgeDeletedFiles(): Promise<number> {
  return await purgeFiles();
}

/**
 * Claims up to 5 previews to try again: pending ones whose first try (or the finish) was more than
 * 2 minutes ago, and failed ones with tries left, tried more than a minute ago.
 */
export const claimPreviewRetries = internalMutation({
  args: {},
  handler: async (ctx): Promise<FileRow[]> => {
    const now = Date.now();
    return await ctx.db.many<FileRow>(
      sql`with claimed as (
            select id from files
            where state = 'ready' and (
              (preview_state = 'pending'
                and coalesce(preview_tried_at, ready_at) < ${now - 120_000}::bigint)
              or (preview_state = 'failed' and preview_attempts < 3
                and preview_tried_at < ${now - 60_000}::bigint))
            order by preview_tried_at nulls first, id
            limit ${PREVIEW_BATCH}
            for update skip locked)
          update files f set preview_tried_at = ${now}::bigint
          from claimed where f.id = claimed.id
          returning f.*`,
    );
  },
});

/** The minute job: makes previews that failed or never ran. Returns how many it made. */
export async function retryPreviews(): Promise<number> {
  if (!getRuntime().files) return 0;
  let made = 0;
  for (const file of await runMutation(claimPreviewRetries, {})) {
    if (await runPreview(file)) made += 1;
  }
  return made;
}

/** Runs a batch mutation until a batch comes back short. */
async function inBatches(fn: () => Promise<number>, size: number): Promise<number> {
  let total = 0;
  for (;;) {
    const done = await fn();
    total += done;
    if (done < size) return total;
  }
}

/** Uploads still pending 24 hours after their start become deleted, up to 500. */
export const expireUploadsBatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    return await ctx.db.exec(
      sql`update files set state = 'deleted', deleted_at = ${now}::bigint
          where id in (select id from files
            where state = 'pending' and created_at < ${now - DAY_MS}::bigint
            order by created_at, id limit ${EXPIRE_BATCH}
            for update skip locked)`,
    );
  },
});

/** The daily job: deletes uploads still pending after 24 hours (the purge removes their objects). */
export async function expireUploads(): Promise<number> {
  if (!getRuntime().files) return 0;
  return await inBatches(() => runMutation(expireUploadsBatch, {}), EXPIRE_BATCH);
}

/**
 * Profile photo uploads that no person took a day after their finish (a photo change that stopped
 * after the upload finish) become deleted, up to 500. Attachments that no message carries join
 * them when messages carry files.
 */
export const expireUnattachedBatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    return await ctx.db.exec(
      sql`update files set state = 'deleted', deleted_at = ${now}::bigint
          where id in (select f.id from files f
            where f.state = 'ready' and f.purpose = 'avatar'
              and f.ready_at < ${now - DAY_MS}::bigint
              and not exists (select 1 from people p where p.avatar_file = f.id)
            order by f.ready_at, f.id limit ${EXPIRE_BATCH}
            for update skip locked)`,
    );
  },
});

/** The daily job: deletes finished files nothing uses (the purge removes their objects). */
export async function expireUnattached(): Promise<number> {
  if (!getRuntime().files) return 0;
  return await inBatches(() => runMutation(expireUnattachedBatch, {}), EXPIRE_BATCH);
}

/**
 * Deleted rows whose objects went more than 7 days ago are removed, with their idempotency keys,
 * up to 500. A row a person's photo or a message still names stays.
 */
export const forgetFileRowsBatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> =>
    await ctx.db.exec(
      sql`delete from files where id in (select f.id from files f
            where f.state = 'deleted' and f.purged_at < ${Date.now() - 7 * DAY_MS}::bigint
              and not exists (select 1 from people p where p.avatar_file = f.id)
              and not exists (select 1 from message_files mf where mf.file_id = f.id)
            order by f.purged_at, f.id limit ${EXPIRE_BATCH}
            for update skip locked)`,
    ),
});

/** The daily job: forgets deleted file rows a week after their objects went. */
export async function forgetFileRows(): Promise<number> {
  if (!getRuntime().files) return 0;
  return await inBatches(() => runMutation(forgetFileRowsBatch, {}), EXPIRE_BATCH);
}
