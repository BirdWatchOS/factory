import { runDailyJobs } from "@birdwatch/factory-backend/jobs";

import { runScheduledJob } from "~/server/scheduled-job";

// Once a day at 04:00 UTC (vercel.json): forgets idempotency keys older than 7 days,
// per-email sign-in and reset limits untouched for a day, and audit log rows older than 365 days.
export function GET(request: Request): Promise<Response> {
  return runScheduledJob(request, "daily", runDailyJobs);
}
