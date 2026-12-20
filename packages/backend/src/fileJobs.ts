// The file jobs (docs/plans/board/12-completeness.md#deleting-and-cleanup), run by src/jobs.ts.
// Every minute: remove the objects of deleted files (purge), and retry previews. Every day: delete
// uploads still pending after 24 hours, attachments no message took after 7 days, profile photo
// uploads no person took after a day, and forget deleted rows a week after their objects went. A
// deleted message's files are deleted in its write (lib/files.ts markFilesDeleted). Each job
// returns at once when this server has no file store; rows marked deleted meanwhile are purged
// once one exists.
//
// S3 calls run between the job's transactions, never inside them. Rows are taken with
// `for update skip locked`, so two overlapping runs never take the same row.
import type { FileRow } from "./db/rows";
import { sql } from "./db/sql";
import { internalMutation, runMutation } from "./functions";
import { orphanedFilesSql, publishFileChange, purgeFiles } from "./lib/files";
import { getRuntime } from "./runtime";
import { PREVIEW_TRIES, runPreview } from "./files";

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRE_BATCH = 500;
const PREVIEW_BATCH = 5;

/** The minute job: removes the objects of files deleted more than 30 seconds ago. */
export async function purgeDeletedFiles(): Promise<number> {
  return await purgeFiles();
}

/**
 * Claims up to 5 previews to try again, counting the try: pending ones whose last try (or the
 * finish) was more than 2 minutes ago, and failed ones, tried more than a minute ago; each only
 * with tries left. A pending one is a run that never started or died without recording a failure.
 */
export const claimPreviewRetries = internalMutation({
  args: {},
  handler: async (ctx): Promise<FileRow[]> => {
    const now = Date.now();
    return await ctx.db.many<FileRow>(
      sql`with claimed as (
            select id from files
            where state = 'ready' and preview_attempts < ${PREVIEW_TRIES} and (
              (preview_state = 'pending'
                and coalesce(preview_tried_at, ready_at) < ${now - 120_000}::bigint)
              or (preview_state = 'failed' and preview_tried_at < ${now - 60_000}::bigint))
            order by preview_tried_at nulls first, id
            limit ${PREVIEW_BATCH}
            for update skip locked)
          update files f set preview_tried_at = ${now}::bigint,
            preview_attempts = f.preview_attempts + 1
          from claimed where f.id = claimed.id
          returning f.*`,
    );
  },
});

/**
 * Previews with no tries left that never finished (still pending, or failed when the last try
 * died before it could record its failure), more than 2 minutes after that try, become none, so
 * the file shows as a card, and open tabs hear of it. Up to 100.
 */
export const giveUpPreviews = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const files = await ctx.db.many<FileRow>(
      sql`update files set preview_state = 'none'
          where id in (select id from files
            where state = 'ready' and preview_state in ('pending', 'failed')
              and preview_attempts >= ${PREVIEW_TRIES}
              and preview_tried_at < ${Date.now() - 120_000}::bigint
            order by preview_tried_at, id limit 100
            for update skip locked)
          returning *`,
    );
    for (const file of files) await publishFileChange(ctx, file);
    return files.length;
  },
});

/** The minute job: makes previews that failed or never ran. Returns how many it made. */
export async function retryPreviews(): Promise<number> {
  if (!getRuntime().files) return 0;
  await runMutation(giveUpPreviews, {});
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
 * Finished files nothing uses become deleted, up to 500: attachments that no message carries 7
 * days after their finish, and profile photo uploads that no person took a day after their finish
 * (a photo change that stopped after the upload finish). Rows are taken `for update skip locked`,
 * and a message write that attaches a file writes a new version of its row (lib/files.ts
 * checkAttachments), so the two never cross: a file being attached is skipped, a file attached
 * after this job's snapshot makes it fail and run again, and an attach that waited for this job
 * sees the file deleted.
 */
export const expireUnattachedBatch = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    return await ctx.db.exec(
      sql`update files set state = 'deleted', deleted_at = ${now}::bigint
          where id in (select f.id from files f
            where f.state = 'ready' and (
              (f.purpose = 'attachment' and f.ready_at < ${now - 7 * DAY_MS}::bigint
                and ${orphanedFilesSql})
              or (f.purpose = 'avatar' and f.ready_at < ${now - DAY_MS}::bigint
                and not exists (select 1 from people p where p.avatar_file = f.id)))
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
