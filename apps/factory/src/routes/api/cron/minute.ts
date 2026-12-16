import { runMinuteJobs } from "@birdwatch/factory-backend/jobs";
import { createFileRoute } from "@tanstack/react-router";

import { stopQuietMachines } from "~/harness/machines/backstop";

import { runScheduledJob } from "./-run";

/**
 * The claims job first, then the backstop job, each in its own try. A backstop error is only
 * logged, so it never fails the claims job; a claims job error still fails the run.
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

// Every minute (vercel.json): expires every lapsed task claim on every board, then the backstop
// job stops machines whose supervisor went quiet or whose idle stop is overdue. Two runs may
// overlap when one is slow; both jobs are safe to run twice.
export const Route = createFileRoute("/api/cron/minute")({
  server: {
    handlers: {
      GET: ({ request }) => runScheduledJob(request, "minute", minuteJobs),
    },
  },
});
