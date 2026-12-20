import { runMinuteJobs } from "@birdwatch/factory-backend/jobs";

import { stopQuietMachines } from "~/harness/machines/backstop";
import { runScheduledJob } from "~/server/scheduled-job";

/**
 * The board's minute jobs first (lapsed claims, then the file purge and preview retries), then the
 * backstop job, each in its own try. A backstop error is only logged, so it never fails the board's
 * jobs; an error there still fails the run.
 */
async function minuteJobs(): Promise<void> {
  let claimsError: unknown = null;
  try {
    await runMinuteJobs();
  } catch (error) {
    claimsError = error ?? new Error("The minute jobs failed.");
  }
  try {
    await stopQuietMachines();
  } catch (error) {
    console.error("The backstop job failed:", error instanceof Error ? error.message : error);
  }
  if (claimsError !== null) throw claimsError;
}

// Every minute (vercel.json): expires every lapsed task claim on every board, removes the S3
// objects of deleted files and retries file previews, then the backstop job stops machines whose
// supervisor went quiet or whose idle stop is overdue. Two runs may overlap when one is slow; every
// job is safe to run twice.
export function GET(request: Request): Promise<Response> {
  return runScheduledJob(request, "minute", minuteJobs);
}
