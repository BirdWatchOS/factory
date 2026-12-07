// Recurring jobs.
import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

// Idempotency keys are kept 7 days (schema.ts).
crons.daily(
  "forget old idempotency keys",
  { hourUTC: 4, minuteUTC: 0 },
  internal.timers.forgetIdempotencyKeys,
  {},
);

export default crons;
