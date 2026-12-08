import { describe, expect, it } from "vitest";
import { taskSummary } from "./task-summary";

describe("task page summary", () => {
  it("waits for the board counts", () => expect(taskSummary(undefined)).toBeUndefined());
  it("shows the open, attention and waiting counts in order", () => {
    expect(taskSummary({ open: 5, blocked: 1, waiting: 1 })).toBe(
      "5 open · 1 needs attention · 1 waiting",
    );
  });
  it.each([1, 2])("keeps count labels invariant at %i", (count) => {
    expect(taskSummary({ open: count, blocked: count, waiting: count })).toBe(
      `${count} open · ${count} needs attention · ${count} waiting`,
    );
  });
  it("omits zero parts", () =>
    expect(taskSummary({ open: 3, blocked: 0, waiting: 0 })).toBe("3 open"));
  it("names an empty board", () =>
    expect(taskSummary({ open: 0, blocked: 0, waiting: 0 })).toBe("No open tasks"));
});
