import { describe, expect, it } from "vitest";

import type { TaskSummary } from "./queries";
import {
  activeFilters,
  filterByText,
  groupTasks,
  isMine,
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
        status: "todo",
        assignee: null,
        blockedBy: [],
        priority: "none",
        blocking: 0,
        run: null,
        statusChangedAt: null,
        completedAt: null,
        canceledAt: null,
        createdBy: "user:toan",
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
        status: "in_review",
        creator: 4,
        view: "open",
        channel: "#eng",
        sort: "oldest",
        q: "  login ",
        assignee: "",
      }),
    ).toEqual({ status: "in_review", q: "login" });
    expect(validateTasksSearch({ view: "mine", sort: "updated", status: "nope" })).toEqual({
      view: "mine",
      sort: "updated",
    });
  });
});

describe("tasksArgs", () => {
  it("leaves panel search to the layout and counts only task filters", () => {
    expect(validateTasksSearch({ task: "#12", thread: 5, q: "login" })).toEqual({ q: "login" });
    expect(activeFilters({ status: "todo", creator: "user:ada", q: "login" })).toBe(2);
  });
  it("asks for the view's states in one key order", () => {
    expect(tasksArgs({})).toEqual({ status: "open", sort: "created_asc", limit: 200 });
    expect(Object.keys(tasksArgs({ creator: "b", assignee: "c" }))).toEqual([
      "status",
      "assignee",
      "creator",
      "sort",
      "limit",
    ]);
    expect(tasksArgs({ view: "done" }).status).toBe("done");
    expect(tasksArgs({ view: "all" }).status).toBe("all");
    expect(tasksArgs({ view: "done", status: "canceled" }).status).toBe("canceled");
  });
});

describe("isMine", () => {
  const me = { principal: "user:toan" };
  it("counts only tasks assigned to the current person", () => {
    expect(isMine(summary("1").root, me)).toBe(false);
    expect(isMine(summary("2", { assignee: "user:toan" }).root, me)).toBe(true);
    expect(isMine(summary("3", { assignee: "user:ann" }).root, me)).toBe(false);
  });
});

describe("filterByText", () => {
  it("matches every word against number, title, labels and people", () => {
    const rows = [summary("1"), summary("22", { assignee: "user:ann" })];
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
  it("sorts by number or recent activity", () => {
    const rows = [
      summary("2", { status: "in_progress" }),
      summary("1", { updatedAt: 9000 }),
      summary("3", { status: "in_progress" }),
    ];
    const ids = (list: TaskSummary[]) => list.map((s) => s.root.id);
    expect(ids(sortTasks(rows, "oldest"))).toEqual(["1", "2", "3"]);
    expect(ids(sortTasks(rows, "newest"))).toEqual(["3", "2", "1"]);
    expect(ids(sortTasks(rows, "updated"))).toEqual(["1", "3", "2"]);
  });
});

describe("groupTasks", () => {
  it("puts what needs attention first and drops empty groups", () => {
    const groups = groupTasks([
      summary("1", { status: "todo" }),
      summary("2", { status: "in_review" }),
      summary("3", { status: "todo" }),
    ]);
    expect(groups.map((g) => [g.label, g.entries.length])).toEqual([
      ["Todo", 2],
      ["In Review", 1],
    ]);
  });

  it("shows one state as a plain list", () => {
    const groups = groupTasks([summary("1"), summary("2")]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBe("");
  });
});

describe("taskRowReason", () => {
  it("shows only unfinished blockers, independently of the task's status", () => {
    expect(
      taskRowReason(
        summary("22", {
          status: "in_progress",
          blockedBy: [
            { id: "17", status: "todo" },
            { id: "18", status: "in_review" },
            { id: "19", status: "done" },
            { id: "20", status: "canceled" },
          ],
        }).root,
      ),
    ).toBe("Blocked by #17, #18");
    expect(taskRowReason(summary("16").root)).toBeNull();
  });
});
