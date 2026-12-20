// Recurring jobs. runMinuteJobs runs every minute and runDailyJobs once a day. Each job catches
// and logs its own errors, so one that fails never stops the others.
import { forgetAuditLog } from "./audit";
import { forgetAuthLimits } from "./authGuard";
import { expireLapsedClaims, forgetIdempotencyKeys } from "./timers";

async function run(name: string, job: () => Promise<number>): Promise<void> {
  try {
    await job();
  } catch (error) {
    console.error(`The job "${name}" failed:`, error);
  }
}

/** Claims whose lease has run out go back to ready (timers.ts). */
export async function runMinuteJobs(): Promise<void> {
  await run("expire lapsed claims", expireLapsedClaims);
}

/**
 * Idempotency keys are kept 7 days (timers.ts), per-email sign-in and reset limits a day
 * (authGuard.ts), and audit log rows 365 days (audit.ts).
 */
export async function runDailyJobs(): Promise<void> {
  await run("forget old idempotency keys", forgetIdempotencyKeys);
  await run("forget old sign-in limits", forgetAuthLimits);
  await run("forget audit log rows older than a year", forgetAuditLog);
}
