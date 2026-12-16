import { runMinuteJobs } from "@birdwatch/factory-backend/jobs";

import { runScheduledJob } from "~/server/scheduled-job";

// Every minute (vercel.json): expires every lapsed task claim on every board. Two runs may
// overlap when one is slow; the sweep is safe to run twice.
export function GET(request: Request): Promise<Response> {
  return runScheduledJob(request, "minute", runMinuteJobs);
}
