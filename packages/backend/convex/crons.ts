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

// Per-email sign-in and reset limits are kept a day (authGuard.ts).
crons.daily(
  "forget old sign-in limits",
  { hourUTC: 4, minuteUTC: 15 },
  internal.authGuard.forgetAuthLimits,
  {},
);

export default crons;
