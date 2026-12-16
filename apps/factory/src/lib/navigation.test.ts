import { describe, expect, it } from "vitest";
import { closeThreadSearch, taskSearch, threadSearch } from "./navigation";
import { validateBoardSearch } from "./board-search";

describe("panel navigation", () => {
  it("opens tasks and threads without losing filters or keeping the other panel key", () => {
    expect(taskSearch("#12", "13")({ thread: 5, q: "login" })).toEqual({
      task: 12,
      thread: undefined,
      message: 13,
      q: "login",
    });
    expect(threadSearch(5, 5)({ task: 12, view: "done" })).toEqual({
      task: undefined,
      thread: 5,
      message: 5,
      view: "done",
    });
    expect(taskSearch(12, 12)({})).toEqual({
      task: 12,
      thread: undefined,
      message: 12,
    });
    expect(closeThreadSearch({ task: 12, thread: 5, message: 13, q: "login" })).toEqual({
      task: undefined,
      thread: undefined,
      message: undefined,
      q: "login",
    });
  });
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "", "#", "#0", "12x"])(
    "drops invalid message targets in both panel updaters: %s",
    (message) => {
      expect(threadSearch(5, message)({ message: 99 })).toEqual({
        task: undefined,
        thread: 5,
        message: undefined,
      });
      expect(taskSearch(12, message)({ message: 99 })).toEqual({
        task: 12,
        thread: undefined,
        message: undefined,
      });
    },
  );
  it.each([12, "12", "#12"])("accepts task, thread alias and reply numbers: %s", (value) => {
    expect(validateBoardSearch({ task: value, thread: value, message: value })).toEqual({
      task: 12,
      thread: 12,
      message: 12,
    });
  });
  it.each([0, -1, 1.5, "", "#", "#0", "-3", "12x", "12.5", null, true, [], {}])(
    "drops invalid panel numbers: %s",
    (value) => {
      expect(validateBoardSearch({ task: value, thread: value, message: value })).toEqual({});
    },
  );
  it("preserves the legacy task alias", () =>
    expect(validateBoardSearch({ thread: "#21" })).toEqual({ thread: 21 }));
});
