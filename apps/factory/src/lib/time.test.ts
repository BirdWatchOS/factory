import { describe, expect, it } from "vitest";

import {
  dayKey,
  formatAgo,
  formatAgoLong,
  formatClock,
  formatDay,
  formatFull,
  validTimeZone,
} from "~/lib/time";

// 2026-03-08 10:00 UTC: US clocks went forward that morning (2:00 -> 3:00 in New York).
const AFTER_DST = Date.UTC(2026, 2, 8, 15, 0);

describe("time zones", () => {
  it("formats the clock in the zone it is given", () => {
    const at = Date.UTC(2026, 11, 7, 14, 41);
    expect(formatClock(at, "UTC")).toBe("2:41 PM");
    expect(formatClock(at, "Asia/Ho_Chi_Minh")).toBe("9:41 PM");
    expect(formatFull(at, "America/New_York")).toBe("Monday, December 7, 2026 at 9:41 AM");
  });

  it("names today and yesterday by calendar day in the zone, across a clock change", () => {
    const now = AFTER_DST;
    expect(formatDay(now - 60_000, "America/New_York", now)).toBe("Today");
    // 23:30 the evening before, New York time: under 24 hours ago, but yesterday.
    const lateYesterday = Date.UTC(2026, 2, 8, 4, 30);
    expect(formatDay(lateYesterday, "America/New_York", now)).toBe("Yesterday");
    expect(formatDay(Date.UTC(2026, 2, 1, 15), "America/New_York", now)).toBe("Sunday, March 1");
    expect(formatDay(Date.UTC(2025, 2, 1, 15), "America/New_York", now)).toBe(
      "Saturday, March 1, 2025",
    );
  });

  it("gives the same day key for the same zone day", () => {
    expect(dayKey(Date.UTC(2026, 11, 7, 23, 0), "UTC")).toBe("2026-12-07");
    expect(dayKey(Date.UTC(2026, 11, 7, 23, 0), "Asia/Ho_Chi_Minh")).toBe("2026-12-08");
    // Answers are kept by zone and time: asking again, in either zone, gives the same days.
    expect(dayKey(Date.UTC(2026, 11, 7, 23, 0), "Asia/Ho_Chi_Minh")).toBe("2026-12-08");
    expect(dayKey(Date.UTC(2026, 11, 7, 23, 0), "UTC")).toBe("2026-12-07");
  });

  it("rejects unknown zones", () => {
    expect(validTimeZone("Europe/Paris")).toBe("Europe/Paris");
    expect(validTimeZone("Mars/Base")).toBeNull();
    expect(validTimeZone(undefined)).toBeNull();
  });
});

describe("ages", () => {
  const now = Date.UTC(2026, 11, 7, 12, 0);
  it("is short and in steps", () => {
    expect(formatAgo(now - 10_000, now)).toBe("now");
    expect(formatAgo(now - 3 * 60_000, now)).toBe("3m");
    expect(formatAgo(now - 2 * 3_600_000, now)).toBe("2h");
    expect(formatAgo(now - 5 * 86_400_000, now, "UTC")).toBe("5d");
    expect(formatAgo(Date.UTC(2026, 10, 1), now, "UTC")).toBe("Nov 1");
    expect(formatAgo(Date.UTC(2025, 10, 1), now, "UTC")).toBe("Nov 1, 2025");
  });

  it("has a spoken form", () => {
    expect(formatAgoLong(now - 10_000, now)).toBe("just now");
    expect(formatAgoLong(now - 3 * 60_000, now)).toBe("3 minutes ago");
  });
});
