// How long a failed read waits before TanStack Query tries it again (app/providers.tsx).
import { isBoardError } from "@birdwatch/factory-backend/lib/errors";

/**
 * A read refused by a rate limit (429 rate_limited) waits the retryAfter seconds the server
 * sent. Any other failure keeps TanStack Query's own wait: 1, 2, 4 seconds and so on, at most 30.
 */
export function retryDelay(failureCount: number, error: unknown): number {
  if (isBoardError(error) && error.data.code === "rate_limited" && error.data.retryAfter) {
    return error.data.retryAfter * 1000;
  }
  return Math.min(1000 * 2 ** failureCount, 30_000);
}
