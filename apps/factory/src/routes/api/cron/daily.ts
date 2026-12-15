import { runDailyJobs } from "@birdwatch/factory-backend/jobs";
import { createFileRoute } from "@tanstack/react-router";

import { runScheduledJob } from "./-run";

// Once a day at 04:00 UTC (vercel.json): forgets idempotency keys older than 7 days and
// per-email sign-in and reset limits untouched for a day.
export const Route = createFileRoute("/api/cron/daily")({
  server: {
    handlers: {
      GET: ({ request }) => runScheduledJob(request, "daily", runDailyJobs),
    },
  },
});
