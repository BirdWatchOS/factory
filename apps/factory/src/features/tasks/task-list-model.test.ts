import { describe, expect, it } from "vitest";

import type { TaskSummary } from "./queries";
import {
  activeFilters,
  filterByText,
  groupTasks,
  isMine,
  isOwnActor,
  sortTasks,
  tasksArgs,
  taskRowReason,
  validateTasksSearch,
} from "./task-list-model";

type Task = NonNullable<TaskSummary["root"]["task"]>;

function summary(
  id: string,
  task: Partial<Task> = {},
  extra: Partial<TaskSummary> = {},
): TaskSummary {
  return {
    root: {
      id,
      board: "main",
      channel: null,
      re: null,
      replyTo: null,
      text: `Task ${id} title\n\nbody`,
      author: { actor: "user:toan", principal: "user:toan", profile: null },
      labels: { area: "db" },
      reactions: {},
      mentions: [],
      createdAt: Number(id) * 1000,
      editedAt: null,
      deleted: false,
      revision: 1,
      version: 1,
      task: {
        state: "ready",
        owner: "user:toan",
        createdBy: "user:toan",
        for: null,
        needs: [],
        epoch: 0,
        claim: null,
        hold: null,
        result: null,
        reason: null,
        updatedAt: Number(id) * 1000,
        ...task,
      },
    },
    replies: 0,
    last: null,
    lastActivityAt: Number(id) * 1000,
    ...extra,
  } as TaskSummary;
}

describe("validateTasksSearch", () => {
  it("keeps good params and drops defaults and junk", () => {
    expect(
      validateTasksSearch({
        view: "open",
        state: "blocked",
        channel: "#eng",
        sort: "oldest",
        q: "  login ",
        owner: 4,
        assignee: "",
      }),
    ).toEqual({ state: "blocked", q: "login" });
    expect(validateTasksSearch({ view: "mine", sort: "lease", state: "nope" })).toEqual({
      view: "mine",
      sort: "lease",
    });
  });
});

describe("tasksArgs", () => {
  it("leaves panel search to the layout and counts only task filters", () => {
    expect(validateTasksSearch({ task: "#12", thread: 5, q: "login" })).toEqual({ q: "login" });
    expect(activeFilters({ state: "ready", owner: "user:ada", q: "login" })).toBe(2);
  });
  it("asks for the view's states in one key order", () => {
    expect(tasksArgs({})).toEqual({ state: "open", limit: 200 });
    expect(Object.keys(tasksArgs({ claimedBy: "a", owner: "b", assignee: "c" }))).toEqual([
      "state",
      "for",
      "owner",
      "claimedBy",
      "limit",
    ]);
    expect(tasksArgs({ view: "done" }).state).toBe("completed");
    expect(tasksArgs({ view: "all" }).state).toBe("all");
    expect(tasksArgs({ view: "done", state: "failed" }).state).toBe("failed");
  });
});

describe("isMine", () => {
  const me = { principal: "user:toan" };
  it("counts tasks you own, or that you or your agents are assigned or claimed", () => {
    expect(isOwnActor("user:toan+claude", "user:toan")).toBe(true);
    expect(isOwnActor("user:toanx", "user:toan")).toBe(false);
    expect(isMine(summary("1").root, me)).toBe(true);
    expect(isMine(summary("2", { owner: "user:ann" }).root, me)).toBe(false);
    expect(isMine(summary("3", { owner: "user:ann", for: "user:toan+claude" }).root, me)).toBe(
      true,
    );
    expect(
      isMine(
        summary("4", { owner: "user:ann", claim: { actor: "user:toan", until: 1, epoch: 1 } }).root,
        me,
      ),
    ).toBe(true);
  });
});

describe("filterByText", () => {
  it("matches every word against number, title, labels and people", () => {
    const rows = [summary("1"), summary("22", { for: "user:ann" })];
    expect(filterByText(rows, "task 22").map((s) => s.root.id)).toEqual(["22"]);
    expect(filterByText(rows, "#1").map((s) => s.root.id)).toEqual(["1"]);
    expect(filterByText(rows, "ANN").map((s) => s.root.id)).toEqual(["22"]);
    expect(filterByText(rows, "area=db")).toHaveLength(2);
    expect(filterByText(rows, "")).toHaveLength(2);
  });

  it("finds stored and summary titles and linked thread titles, without matching a channel", () => {
    const first = summary("1");
    first.root.title = "Fix login";
    first.root.channel = "eng/web";
    first.title = "Stale summary";
    first.linked = {
      tasks: [],
      threads: [{ id: "9", title: "Release planning", channel: "eng/web" }],
      taskCount: 0,
      threadCount: 1,
      privateCount: 1,
    };
    const second = summary("2", {}, { title: "Build search" });
    const rows = [first, second];
    expect(filterByText(rows, "fix LOGIN")).toEqual([first]);
    expect(filterByText(rows, "search")).toEqual([second]);
    expect(filterByText(rows, "release planning")).toEqual([first]);
    expect(filterByText(rows, "eng/web")).toEqual([]);
    expect(filterByText(rows, "stale")).toEqual([]);
  });
});

describe("sortTasks", () => {
  it("sorts by number, update or lease", () => {
    const rows = [
      summary("2", { claim: { actor: "a", until: 500, epoch: 1 }, state: "claimed" }),
      summary("1", { updatedAt: 9000 }),
      summary("3", { claim: { actor: "a", until: 100, epoch: 1 }, state: "claimed" }),
    ];
    const ids = (list: TaskSummary[]) => list.map((s) => s.root.id);
    expect(ids(sortTasks(rows, "oldest"))).toEqual(["1", "2", "3"]);
    expect(ids(sortTasks(rows, "newest"))).toEqual(["3", "2", "1"]);
    expect(ids(sortTasks(rows, "updated"))).toEqual(["1", "3", "2"]);
    expect(ids(sortTasks(rows, "lease"))).toEqual(["3", "2", "1"]);
  });
});

describe("groupTasks", () => {
  it("puts what needs attention first and drops empty groups", () => {
    const groups = groupTasks([
      summary("1", { state: "ready" }),
      summary("2", { state: "blocked" }),
      summary("3", { state: "ready" }),
    ]);
    expect(groups.map((g) => [g.label, g.entries.length])).toEqual([
      ["Needs attention", 1],
      ["Ready", 2],
    ]);
  });

  it("shows one state as a plain list", () => {
    const groups = groupTasks([summary("1"), summary("2")]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBe("");
  });
});

describe("taskRowReason", () => {
  it("explains dependencies, holds and failures without stale reasons on active work", () => {
    expect(taskRowReason(summary("22", { state: "waiting", needs: ["17", "18"] }).root)).toBe(
      "Waiting for #17, #18",
    );
    expect(
      taskRowReason(
        summary("20", {
          state: "blocked",
          hold: { reason: "Need the failing trace", kind: "needs_input", by: "user:toan", at: 1 },
        }).root,
      ),
    ).toBe("Need the failing trace");
    expect(taskRowReason(summary("21", { state: "failed", reason: "Build failed" }).root)).toBe(
      "Build failed",
    );
    expect(
      taskRowReason(summary("17", { state: "claimed", reason: "Old failure" }).root),
    ).toBeNull();
    expect(taskRowReason(summary("16").root)).toBeNull();
  });
});
