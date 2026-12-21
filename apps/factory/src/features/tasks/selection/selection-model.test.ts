import { describe, expect, it } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

import {
  bulkToast,
  chunks,
  commonValue,
  extendRange,
  failureLine,
  labelState,
  MIXED,
  NO_SELECTION,
  parseLabelPair,
  planBulk,
  rowsBetween,
  selectAll,
  selectRange,
  toggleRow,
  undoToast,
} from "./selection-model";
import { rowOrder, useSelectionStore } from "./selection";

const me = { actor: "user:ana", principal: "user:ana" };
const ORDER = ["1", "2", "3", "4", "5"];

function task(id: string, patch: Partial<TaskView> = {}, labels: Record<string, string> = {}) {
  const view: TaskView = {
    status: "todo",
    statusChangedAt: 0,
    assignee: null,
    priority: "none",
    createdBy: "user:ana",
    blockedBy: [],
    blocking: 0,
    run: null,
    completedAt: null,
    canceledAt: null,
    updatedAt: 0,
    ...patch,
  } as TaskView;
  return {
    id,
    board: "main",
    channel: null,
    text: "",
    labels: { "board.task": view.status, ...labels },
    deleted: false,
    task: view,
  } as unknown as MessageView;
}

describe("selecting rows", () => {
  it("x toggles a row and starts ranges there", () => {
    const one = toggleRow(NO_SELECTION, "2");
    expect(one).toEqual({ ids: ["2"], anchor: "2", head: "2" });
    expect(toggleRow(one, "2").ids).toEqual([]);
  });

  it("Shift+click selects from the last row clicked, keeping the rest", () => {
    const first = toggleRow(NO_SELECTION, "1");
    expect(selectRange(first, ORDER, "3").ids).toEqual(["1", "2", "3"]);
    const more = selectRange(toggleRow(first, "5"), ORDER, "4");
    expect(more.ids.toSorted()).toEqual(["1", "4", "5"]);
    // With no earlier row, only this one.
    expect(selectRange(NO_SELECTION, ORDER, "4").ids).toEqual(["4"]);
    expect(rowsBetween(ORDER, "4", "2")).toEqual(["2", "3", "4"]);
    expect(rowsBetween(ORDER, "4", "9")).toEqual([]);
  });

  it("Shift+arrow grows and shrinks a range from the focused row", () => {
    let step = extendRange(NO_SELECTION, ORDER, "2", 1)!;
    expect(step.selection.ids.toSorted()).toEqual(["2", "3"]);
    expect(step.focus).toBe("3");
    step = extendRange(step.selection, ORDER, "3", 1)!;
    expect(step.selection.ids.toSorted()).toEqual(["2", "3", "4"]);
    // Back up: the range shrinks.
    step = extendRange(step.selection, ORDER, "4", -1)!;
    expect(step.selection.ids.toSorted()).toEqual(["2", "3"]);
    step = extendRange(step.selection, ORDER, "3", -1)!;
    expect(step.selection.ids).toEqual(["2"]);
    // Past the anchor, it grows the other way.
    step = extendRange(step.selection, ORDER, "2", -1)!;
    expect(step.selection.ids.toSorted()).toEqual(["1", "2"]);
    // At the list's end nothing moves.
    expect(extendRange(step.selection, ORDER, "1", -1)).toBeNull();
  });

  it("Shift+arrow keeps rows selected outside its range", () => {
    const picked = toggleRow(toggleRow(NO_SELECTION, "5"), "1");
    const step = extendRange(picked, ORDER, "1", 1)!;
    expect(step.selection.ids.toSorted()).toEqual(["1", "2", "5"]);
  });

  it("Mod+A selects every loaded row", () => {
    expect(selectAll(toggleRow(NO_SELECTION, "3"), ORDER).ids.toSorted()).toEqual(ORDER);
  });

  it("reads the rows in list order from the page", () => {
    const rows = ["3", "1", "2"].map((id) => ({ dataset: { selectId: id } }));
    expect(rowOrder({ querySelectorAll: () => rows } as unknown as ParentNode)).toEqual([
      "3",
      "1",
      "2",
    ]);
    expect(rowOrder(null)).toEqual([]);
  });
});

describe("the selection's list", () => {
  it("survives paging, and clears when the view or its filters change", () => {
    const store = useSelectionStore.getState();
    store.enter("tasks:main:{}");
    store.set(toggleRow(NO_SELECTION, "1"), [task("1")]);
    // More rows loading (a later page) does not touch it; the same list keeps it.
    useSelectionStore.getState().enter("tasks:main:{}");
    expect(useSelectionStore.getState().selection.ids).toEqual(["1"]);
    expect(useSelectionStore.getState().known["1"]?.id).toBe("1");
    useSelectionStore.getState().enter('tasks:main:{"status":"done"}');
    expect(useSelectionStore.getState().selection.ids).toEqual([]);
    expect(useSelectionStore.getState().known).toEqual({});
  });

  it("Escape (clear) empties it", () => {
    const store = useSelectionStore.getState();
    store.set(toggleRow(NO_SELECTION, "2"), [task("2")], true);
    expect(useSelectionStore.getState().allLoaded).toBe(true);
    useSelectionStore.getState().clear();
    expect(useSelectionStore.getState().selection.ids).toEqual([]);
    expect(useSelectionStore.getState().allLoaded).toBe(false);
  });
});

describe("the bar", () => {
  it("shows Mixed when the tasks differ", () => {
    expect(commonValue(["done", "done"])).toBe("done");
    expect(commonValue(["done", "todo"])).toBe(MIXED);
    expect(commonValue([null, null])).toBeNull();
    expect(commonValue([])).toBeNull();
  });

  it("reads labels as key=value, and says whether all, some or none have one", () => {
    expect(parseLabelPair("Area=db")).toEqual({ key: "area", value: "db" });
    expect(parseLabelPair("urgent")).toEqual({ key: "urgent", value: "" });
    expect(parseLabelPair("board.task=x")).toBeNull();
    expect(parseLabelPair("=x")).toBeNull();
    const roots = [task("1", {}, { area: "db" }), task("2", {}, { area: "ui" })];
    expect(labelState(roots, "area", "db")).toBe("some");
    expect(labelState(roots.slice(0, 1), "area", "db")).toBe("all");
    expect(labelState(roots, "kind", "bug")).toBe("none");
  });
});

describe("one change and its Undo", () => {
  it("sends only the tasks it changes, with each task's own Undo", () => {
    const roots = [
      task("1"),
      task("2", { status: "done" }),
      task("3", { status: "in_review", assignee: "user:bo" }),
    ];
    const plans = planBulk(roots, { status: "done" }, me, 10);
    expect(plans.map((p) => p.id)).toEqual(["1", "3"]);
    expect(plans[0]!.item).toEqual({ id: "1", status: "done" });
    expect(plans[0]!.undo).toEqual({ id: "1", status: "todo", expectStatus: "done" });
    expect(plans[1]!.undo).toEqual({ id: "3", status: "in_review", expectStatus: "done" });
  });

  it("assigns the mover when a move starts an unassigned task, and Undo clears it", () => {
    const [plan] = planBulk([task("1")], { status: "in_progress" }, me, 10);
    expect(plan!.item).toEqual({ id: "1", status: "in_progress" });
    expect(plan!.after.task?.assignee).toBe("user:ana");
    expect(plan!.undo).toEqual({
      id: "1",
      status: "todo",
      expectStatus: "in_progress",
      assignee: null,
      expectAssignee: "user:ana",
    });
  });

  it("adds a label where it is missing and Undo takes it back off", () => {
    const roots = [task("1"), task("2", {}, { area: "db" }), task("3", {}, { area: "ui" })];
    const plans = planBulk(roots, { label: { key: "area", value: "db", remove: false } }, me, 0);
    expect(plans.map((p) => [p.item, p.undo])).toEqual([
      [
        { id: "1", labels: { add: { area: "db" } } },
        { id: "1", labels: { remove: ["area"] } },
      ],
      [
        { id: "3", labels: { add: { area: "db" } } },
        { id: "3", labels: { add: { area: "ui" } } },
      ],
    ]);
    const removed = planBulk(roots, { label: { key: "area", value: "db", remove: true } }, me, 0);
    expect(removed.map((p) => [p.item, p.undo])).toEqual([
      [
        { id: "2", labels: { remove: ["area"] } },
        { id: "2", labels: { add: { area: "db" } } },
      ],
    ]);
    expect(removed[0]!.after.labels.area).toBeUndefined();
  });

  it("splits more than 100 tasks into calls of 100", () => {
    const items = Array.from({ length: 240 }, (_, i) => i);
    expect(chunks(items).map((c) => c.length)).toEqual([100, 100, 40]);
  });
});

describe("what the toast says", () => {
  const nameOf = (actor: string) => (actor === "user:bo" ? "Bo" : actor);
  const deleted = { id: "14", code: "message_deleted", message: "#14 was deleted." };

  it("names the change and the tasks that failed", () => {
    expect(bulkToast({ status: "done" }, 9, [deleted], nameOf, me)).toEqual({
      title: "Moved 9 tasks to Done. #14 was deleted.",
      ok: true,
    });
    expect(bulkToast({ assignee: "user:bo" }, 1, [], nameOf, me).title).toBe(
      "Assigned 1 task to Bo",
    );
    expect(bulkToast({ assignee: "user:ana" }, 2, [], nameOf, me).title).toBe(
      "Assigned 2 tasks to you",
    );
    expect(bulkToast({ priority: "high" }, 3, [], nameOf, me).title).toBe(
      "Set the priority of 3 tasks to High",
    );
    expect(bulkToast({ priority: "none" }, 3, [], nameOf, me).title).toBe(
      "Removed the priority of 3 tasks",
    );
    expect(
      bulkToast({ label: { key: "area", value: "db", remove: false } }, 2, [], nameOf, me).title,
    ).toBe("Added the label area=db to 2 tasks");
  });

  it("names up to 3 failed tasks, then how many more", () => {
    const many = ["14", "15", "16", "17", "18"].map((id) => ({
      id,
      code: "task_changed",
      message: `#${id} changed since.`,
    }));
    expect(failureLine(many)).toBe(
      "#14 changed since. #15 changed since. #16 changed since. 2 more were not changed.",
    );
  });

  it("says nothing changed, with the first reason, when every task failed", () => {
    expect(bulkToast({ status: "done" }, 0, [deleted], nameOf, me)).toEqual({
      title: "Nothing changed: #14 was deleted.",
      ok: false,
    });
  });

  it("after Undo, names the tasks changed since", () => {
    expect(undoToast(8, [{ id: "16", code: "task_changed", message: "#16 changed since." }])).toBe(
      "Undone for 8 tasks. #16 changed since.",
    );
    expect(undoToast(3, [])).toBe("Undone for 3 tasks.");
  });
});
