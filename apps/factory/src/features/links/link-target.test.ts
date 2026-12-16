import { expect, it } from "vitest";
import { linkTarget } from "./link-target";

it("opens each kind on the current page with its own panel key", () => {
  const task = linkTarget("21", "task");
  expect(task.to).toBe(".");
  expect(task.search({ thread: 12, q: "login" })).toEqual({
    thread: undefined,
    task: 21,
    message: undefined,
    q: "login",
  });
  expect(linkTarget("12", "thread").search({ task: 21 })).toEqual({
    task: undefined,
    thread: 12,
    message: undefined,
  });
});
