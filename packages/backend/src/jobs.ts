// Recurring jobs. runMinuteJobs runs every minute and runDailyJobs once a day. Each job catches
// and logs its own errors, so one that fails never stops the others.
import { forgetAuditLog } from "./audit";
import { forgetAuthLimits } from "./authGuard";
import {
  expireUnattached,
  expireUploads,
  forgetFileRows,
  purgeDeletedFiles,
  retryPreviews,
} from "./fileJobs";
import { forgetIdempotencyKeys } from "./timers";

async function run(name: string, job: () => Promise<number>): Promise<void> {
  try {
    await job();
  } catch (error) {
    console.error(`The job "${name}" failed:`, error);
  }
}

/**
 * Deleted files lose their S3 objects, and previews that failed or never ran are tried again
 * (fileJobs.ts). The task runs' backstop needs the chat's Redis, so the web app's minute job runs
 * it (apps/factory/src/server/task-runs.ts runBackstop, with taskRuns.backstop).
 */
export async function runMinuteJobs(): Promise<void> {
  await run("purge deleted files", purgeDeletedFiles);
  await run("retry file previews", retryPreviews);
}

/**
 * Idempotency keys are kept 7 days (timers.ts), per-email sign-in and reset limits a day
 * (authGuard.ts), and audit log rows 365 days (audit.ts). Uploads still pending after 24 hours and
 * photo uploads nobody took after a day are deleted, and deleted file rows are forgotten a week
 * after their objects went (fileJobs.ts).
 */
export async function runDailyJobs(): Promise<void> {
  await run("forget old idempotency keys", forgetIdempotencyKeys);
  await run("forget old sign-in limits", forgetAuthLimits);
  await run("forget audit log rows older than a year", forgetAuditLog);
  await run("delete uploads pending for a day", expireUploads);
  await run("delete finished files nothing uses", expireUnattached);
  await run("forget deleted file rows", forgetFileRows);
}
