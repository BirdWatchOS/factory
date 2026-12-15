import { runMinuteJobs } from "@birdwatch/factory-backend/jobs";
import { createFileRoute } from "@tanstack/react-router";

import { runScheduledJob } from "./-run";

// Every minute (vercel.json): expires every lapsed task claim on every board. Two runs may
// overlap when one is slow; the sweep is safe to run twice.
export const Route = createFileRoute("/api/cron/minute")({
  server: {
    handlers: {
      GET: ({ request }) => runScheduledJob(request, "minute", runMinuteJobs),
    },
  },
});
