import { describe, expect, it } from "vitest";

import { titleOf } from "~/lib/board";

import type { TaskSummary } from "./queries";
import {
  filterByText,
  groupTasks,
  isMine,
  isOwnActor,
  sortTasks,
  tasksArgs,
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
      channel: "eng",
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
    ).toEqual({ state: "blocked", channel: "eng", q: "login" });
    expect(validateTasksSearch({ view: "mine", sort: "lease", state: "nope" })).toEqual({
      view: "mine",
      sort: "lease",
    });
  });
});

describe("tasksArgs", () => {
  it("asks for the view's states in one key order", () => {
    expect(tasksArgs({})).toEqual({ state: "open", limit: 200 });
    expect(
      Object.keys(tasksArgs({ claimedBy: "a", channel: "eng", owner: "b", assignee: "c" })),
    ).toEqual(["state", "channel", "for", "owner", "claimedBy", "limit"]);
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
  it("matches every word against number, title, channel, labels and people", () => {
    const rows = [summary("1"), summary("22", { for: "user:ann" })];
    expect(filterByText(rows, "task 22", titleOf).map((s) => s.root.id)).toEqual(["22"]);
    expect(filterByText(rows, "#1", titleOf).map((s) => s.root.id)).toEqual(["1"]);
    expect(filterByText(rows, "ANN", titleOf).map((s) => s.root.id)).toEqual(["22"]);
    expect(filterByText(rows, "area=db eng", titleOf)).toHaveLength(2);
    expect(filterByText(rows, "", titleOf)).toHaveLength(2);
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
