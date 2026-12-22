import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { describe, expect, it } from "vitest";

import { newTaskView } from "~/data/optimistic";
import type { TaskView } from "~/lib/board";

import {
  changeErrorTitle,
  changedFields,
  changedSinceBy,
  changeToastTitle,
  undoArgs,
  undoFromSaved,
  undoRefusedTitle,
} from "./mutations";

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

  it("is built from what the server saved, not from what the page expected", () => {
    const before = task({ assignee: null });
    const expected = { ...before, status: "in_progress" as const, assignee: me.principal };
    // Someone else was assigned meanwhile, so the server left the assignee alone.
    const saved = { ...expected, assignee: "user:maya" };
    expect(undoFromSaved("main", "12", before, expected, saved)).toEqual({
      board: "main",
      id: "12",
      status: "todo",
      expectStatus: "in_progress",
    });
    expect(undoFromSaved("main", "12", before, expected, before)).toBeNull();
    expect(undoFromSaved("main", "12", before, expected, undefined)).toBeNull();
  });
});

describe("a refused Undo", () => {
  const event = (at: number, principal: string | null) => ({
    seq: at,
    type: "task.status_changed",
    at,
    by: principal ? { actor: principal, principal, profile: null } : null,
    subject: "12",
    channel: null,
    payload: { from: "todo", to: "done" },
    cause: null,
  });

  it("names whoever else changed the task since, newest first", () => {
    const events = [event(NOW + 20, "user:maya"), event(NOW + 10, me.principal)];
    expect(changedSinceBy(events, NOW, me)).toBe("user:maya");
    expect(undoRefusedTitle("12", nameOf("user:maya"))).toBe("Maya changed #12 since; not undone.");
  });

  it("leaves label changes out: they never stop an Undo", () => {
    const labelled = { ...event(NOW + 30, "user:toan"), type: "labels.changed" };
    expect(changedSinceBy([labelled, event(NOW + 20, "user:maya")], NOW, me)).toBe("user:maya");
  });

  it("says someone when the history does not name them", () => {
    expect(
      changedSinceBy([event(NOW - 10, "user:maya"), event(NOW + 5, null)], NOW, me),
    ).toBeNull();
    expect(undoRefusedTitle("12", null)).toBe("Someone changed #12 since; not undone.");
  });
});

describe("a refused change", () => {
  it("says the app is offline, not that something went wrong", () => {
    const network = new BoardError({ code: "network", message: "Couldn't reach…", status: 503 });
    expect(changeErrorTitle("12", network, false)).toBe("You're offline. #12 was not changed.");
    expect(changeErrorTitle("12", new Error("anything"), false)).toBe(
      "You're offline. #12 was not changed.",
    );
    expect(changeErrorTitle("12", network, true)).toBe(
      "Couldn't reach the server. #12 was not changed.",
    );
    // A bug in the app's own code is not a network problem.
    expect(changeErrorTitle("12", new TypeError("x is undefined"), true)).toBe(
      "Something went wrong. Try again.",
    );
    expect(changeErrorTitle("12", new Error("boom"), true)).toBe(
      "Something went wrong. Try again.",
    );
  });
});
