import { runMinuteJobs } from "@birdwatch/factory-backend/jobs";

import { stopQuietMachines } from "~/harness/machines/backstop";
import { runScheduledJob } from "~/server/scheduled-job";
import { runTaskRunBackstop } from "~/server/task-runs";

/**
 * The board's minute jobs first (the file purge and preview retries), then the backstop job and
 * the task runs' backstop (server/task-runs.ts), each in its own try. A backstop error is only logged, so it never fails the board's jobs; an error
 * there still fails the run.
 */
async function minuteJobs(): Promise<void> {
  let boardError: unknown = null;
  try {
    await runMinuteJobs();
  } catch (error) {
    boardError = error ?? new Error("The minute jobs failed.");
  }
  try {
    await stopQuietMachines();
  } catch (error) {
    console.error("The backstop job failed:", error instanceof Error ? error.message : error);
  }
  try {
    await runTaskRunBackstop();
  } catch (error) {
    console.error(
      "The task runs' backstop failed:",
      error instanceof Error ? error.message : error,
    );
  }
  if (boardError !== null) throw boardError;
}

// Every minute (vercel.json): removes the S3 objects of deleted files and retries file previews,
// then the backstop job stops machines whose supervisor went quiet or whose idle stop is overdue,
// and the task runs' backstop ends runs whose chat turns stopped. Two runs may overlap when one is slow; every
// job is safe to run twice.
export function GET(request: Request): Promise<Response> {
  return runScheduledJob(request, "minute", minuteJobs);
}
