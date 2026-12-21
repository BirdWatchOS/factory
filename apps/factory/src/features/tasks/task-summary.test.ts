import { expect, it } from "vitest";
import { taskSummary } from "./task-summary";
const counts = {
  backlog: 2,
  todo: 3,
  in_progress: 1,
  in_review: 1,
  done: 4,
  canceled: 1,
  active: 5,
  all: 12,
};
it("counts backlog and active tasks as open", () => {
  expect(taskSummary(counts)).toBe("7 open");
  expect(taskSummary({ ...counts, backlog: 0, active: 0 })).toBe("No open tasks");
  expect(taskSummary(undefined)).toBeUndefined();
});
