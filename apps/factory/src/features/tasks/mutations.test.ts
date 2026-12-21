import { describe, expect, it } from "vitest";

import { newTaskView } from "~/data/optimistic";
import type { TaskView } from "~/lib/board";

import { changedFields, changeToastTitle, undoArgs } from "./mutations";

const me = { actor: "user:avery", principal: "user:avery" };
const NOW = 1_765_000_000_000;
const names = new Map([["user:maya", "Maya"]]);
const nameOf = (actor: string) => names.get(actor) ?? actor;

function task(over: Partial<TaskView> = {}): TaskView {
  return { ...newTaskView({ actor: "user:jonas", principal: "user:jonas" }, NOW), ...over };
}

describe("task change toasts", () => {
  it("says what moved, in Linear's words", () => {
    const before = task();
    expect(changeToastTitle("12", before, { ...before, status: "done" }, nameOf, me)).toBe(
      "Moved #12 to Done",
    );
    expect(changeToastTitle("12", before, { ...before, assignee: "user:maya" }, nameOf, me)).toBe(
      "Assigned #12 to Maya",
    );
    expect(changeToastTitle("12", before, { ...before, assignee: me.principal }, nameOf, me)).toBe(
      "Assigned #12 to you",
    );
    expect(changeToastTitle("12", before, { ...before, priority: "high" }, nameOf, me)).toBe(
      "Set the priority of #12 to High",
    );
    expect(changeToastTitle("12", { ...before, priority: "low" }, before, nameOf, me)).toBe(
      "Removed the priority of #12",
    );
  });

  it("names the assignee a start added", () => {
    const before = task();
    expect(
      changeToastTitle(
        "12",
        before,
        { ...before, status: "in_progress", assignee: me.principal },
        nameOf,
        me,
      ),
    ).toBe("Moved #12 to In Progress, assigned it to you");
  });

  it("warns when a blocked task moves to Done", () => {
    const before = task({
      blockedBy: [
        { id: "9", status: "todo" },
        { id: "4", status: "done" },
      ],
    });
    expect(changeToastTitle("12", before, { ...before, status: "done" }, nameOf, me)).toBe(
      "Moved #12 to Done. #12 is still blocked by #9.",
    );
  });
});

describe("undo", () => {
  it("sends the earlier values, expecting what the change set", () => {
    const before = task({ assignee: null, priority: "none" });
    const after = { ...before, status: "in_progress" as const, assignee: me.principal };
    expect(changedFields(before, after)).toEqual({
      status: "in_progress",
      assignee: me.principal,
    });
    expect(undoArgs("main", "12", before, after)).toEqual({
      board: "main",
      id: "12",
      status: "todo",
      expectStatus: "in_progress",
      assignee: null,
      expectAssignee: me.principal,
    });
  });

  it("has nothing to undo when nothing changed", () => {
    const before = task();
    expect(undoArgs("main", "12", before, { ...before, updatedAt: NOW + 1 })).toBeNull();
  });
});
