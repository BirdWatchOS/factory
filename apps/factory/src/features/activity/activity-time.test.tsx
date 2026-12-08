import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const clock = vi.hoisted(() => ({ minute: "2026-12-08T12:10" }));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute", () => ({
  useNowMinute: () => clock.minute,
}));
vi.mock("~/lib/time", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/time")>()),
  useTimeZone: () => "UTC",
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
    label,
  }: {
    render: ReactElement;
    children: ReactNode;
    label: string;
  }) => cloneElement(render, { title: label } as object, children),
}));

import { ActivityTime, activityTimeBucket } from "./activity-time";

const at = Date.parse("2026-12-08T12:00:00Z");

describe("ActivityTime", () => {
  beforeEach(() => {
    clock.minute = "2026-12-08T12:10";
  });

  it("shows a short age, a spoken form and an absolute tooltip", () => {
    const html = renderToStaticMarkup(<ActivityTime at={at} />);
    expect(html).toContain('aria-hidden="true">10m');
    expect(html).toContain('class="sr-only">10 minutes ago');
    expect(html).toContain('title="Tuesday, December 8, 2026 at 12:00 PM"');
    expect(html).toContain("text-right text-xs");
    expect(html).not.toContain("opacity-0");
  });

  it("shows every timestamp even when consecutive rows have the same displayed age", () => {
    const html = renderToStaticMarkup(
      <>
        <ActivityTime at={at} />
        <ActivityTime at={at + 10_000} />
      </>,
    );
    expect(html.match(/aria-hidden="true">10m/g)).toHaveLength(2);
    expect(html).not.toContain("opacity-0");
    expect(html.match(/min-w-12/g)).toHaveLength(2);
  });

  it("refreshes the relative age on the live minute", () => {
    clock.minute = "2026-12-08T12:11";
    expect(renderToStaticMarkup(<ActivityTime at={at} />)).toContain('aria-hidden="true">11m');
  });
});

describe("activityTimeBucket", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  it("moves fresh activity at the 15 minute boundary", () => {
    expect(activityTimeBucket(now - 899_999, now, "UTC")).toBe("Just now");
    expect(activityTimeBucket(now - 900_000, now, "UTC")).toBe("Earlier today");
  });
  it("uses the reader's day for yesterday and dates", () => {
    expect(activityTimeBucket(Date.parse("2026-12-07T23:00:00Z"), now, "UTC")).toBe("Yesterday");
    const midnight = Date.parse("2026-12-08T08:05:00Z");
    expect(activityTimeBucket(midnight - 10 * 60_000, midnight, "America/Los_Angeles")).toBe(
      "Just now",
    );
    expect(activityTimeBucket(midnight - 20 * 60_000, midnight, "America/Los_Angeles")).toBe(
      "Yesterday",
    );
    expect(activityTimeBucket(Date.parse("2026-12-06T12:00:00Z"), now, "UTC")).not.toMatch(
      /Just now|Earlier today|Yesterday/,
    );
  });
});
