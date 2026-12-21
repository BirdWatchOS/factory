import { describe, expect, it } from "vitest";
import { TASK_STATES } from "~/lib/board";
import { taskStateLabel } from "./task-state";

describe("task status labels", () => {
  it("names each backend status in order", () => {
    expect(TASK_STATES.map(taskStateLabel)).toEqual([
      "Backlog",
      "Todo",
      "In Progress",
      "In Review",
      "Done",
      "Canceled",
    ]);
  });
});
