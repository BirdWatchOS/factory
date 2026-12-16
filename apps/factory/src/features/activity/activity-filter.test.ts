import { describe, expect, it } from "vitest";
import { filterActivityStories } from "./activity-filter";
import { groupEvents } from "./group-events";
import type { ActivityRow } from "~/lib/board";

function event(thread: string | null): ActivityRow {
  return {
    message: null,
    event: {
      seq: 1,
      at: 1,
      subject: thread,
      channel: null,
      type: "task.created",
      by: null,
      cause: null,
      payload: {},
    },
  };
}

describe("filterActivityStories", () => {
  const stories = groupEvents([event("21"), event("22"), event(null)], () => "today");
  const tasks = [
    { root: { id: "21", task: { state: "blocked" as const } } },
    { root: { id: "22", task: { state: "failed" as const } } },
  ];
  it("keeps all stories when clear and uses the current state when selected", () => {
    expect(filterActivityStories(stories, undefined, tasks)).toBe(stories);
    expect(filterActivityStories(stories, "blocked", tasks).map((s) => s.thread)).toEqual(["21"]);
    expect(filterActivityStories(stories, "failed", tasks).map((s) => s.thread)).toEqual(["22"]);
  });
  it("excludes board events and tasks that have since changed state", () => {
    expect(
      filterActivityStories(stories, "blocked", [{ root: { id: "21", task: { state: "ready" } } }]),
    ).toEqual([]);
    expect(filterActivityStories(stories, "failed", [])).toEqual([]);
  });
});
