import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { describe, expect, it } from "vitest";

import { retryDelay } from "~/data/retry";

describe("retryDelay", () => {
  it("waits the server's retryAfter on a rate-limited read", () => {
    const error = new BoardError({
      code: "rate_limited",
      message: "Slow down.",
      status: 429,
      retryAfter: 12,
    });
    expect(retryDelay(0, error)).toBe(12_000);
    expect(retryDelay(2, error)).toBe(12_000);
  });

  it("keeps the growing wait for other errors", () => {
    const error = new BoardError({ code: "internal", message: "Oops.", status: 500 });
    expect([0, 1, 2, 5, 10].map((n) => retryDelay(n, error))).toEqual([
      1000, 2000, 4000, 30_000, 30_000,
    ]);
    expect(retryDelay(0, new Error("network"))).toBe(1000);
  });
});
