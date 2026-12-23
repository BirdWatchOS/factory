import { describe, expect, it } from "vitest";

import type { MessageView } from "~/lib/board";

import type { TasksPage } from "./queries";
import {
  activeFilters,
  allSummary,
  countsArgs,
  emptyElsewhere,
  emptyKind,
  emptyText,
  filteredCounts,
  groupArgs,
  headerSummary,
  labelFilter,
  labelFilterText,
  listGroups,
  narrowedBy,
  NO_FILTERS,
  shownStatuses,
  taskRowFlag,
  taskRowReason,
  taskSummary,
  urlPatch,
  validateTasksSearch,
  viewCounts,
} from "./task-list-model";

const counts: Pick<TasksPage, "counts" | "priorityCounts"> = {
  counts: {
    backlog: 4,
    todo: 5,
    in_progress: 4,
    in_review: 3,
    done: 7,
    canceled: 0,
    active: 12,
    all: 23,
  },
  priorityCounts: { none: 2, urgent: 1, high: 0, medium: 6, low: 3 },
};

describe("validateTasksSearch", () => {
  it("keeps good params and drops defaults and junk", () => {
    expect(
      validateTasksSearch({
        view: "backlog",
        mine: 1,
        status: "todo,in_review,nope",
        priority: "urgent,low",
        assignee: "user:jonas",
        creator: "me",
        label: "area=db",
        blocked: 1,
        run: "failed",
        q: "  login ",
        sort: "priority",
        group: "priority",
      }),
    ).toEqual({
      view: "backlog",
      mine: true,
      status: ["todo", "in_review"],
      priority: ["urgent", "low"],
      assignee: "user:jonas",
      creator: "me",
      label: "area=db",
      blocked: true,
      run: "failed",
      q: "login",
      sort: "priority",
      group: "priority",
    });
    expect(
      validateTasksSearch({
        view: "active",
        sort: "updated",
        group: "status",
        status: "x",
        run: "maybe",
        mine: "0",
        q: "",
        state: "claimed",
        claimedBy: "user:a",
      }),
    ).toEqual({});
  });

  it("puts status and priority lists in their own order", () => {
    expect(validateTasksSearch({ status: "done,todo" }).status).toEqual(["todo", "done"]);
    expect(validateTasksSearch({ priority: "low,urgent" }).priority).toEqual(["urgent", "low"]);
  });
});

describe("urlPatch", () => {
  it("writes lists with commas and flags as 1, and clears empty lists", () => {
    expect(
      urlPatch({ status: ["todo", "done"], mine: true, blocked: undefined, priority: [] }),
    ).toEqual({ status: "todo,done", mine: 1, blocked: undefined, priority: undefined });
  });

  it("round-trips through the validator", () => {
    const search = validateTasksSearch({
      status: "todo,done",
      priority: "high",
      mine: 1,
      blocked: 1,
    });
    expect(validateTasksSearch(urlPatch(search))).toEqual(search);
  });
});

describe("filters", () => {
  it("counts the filters in use, not the view, toggle, text, sort or grouping", () => {
    expect(activeFilters({ view: "all", mine: true, q: "x", sort: "priority" })).toBe(0);
    expect(
      activeFilters({
        status: ["todo"],
        priority: ["high"],
        label: "a",
        blocked: true,
        run: "active",
      }),
    ).toBe(5);
    expect(Object.keys(NO_FILTERS).sort()).toEqual(
      ["assignee", "blocked", "creator", "label", "priority", "run", "status"].sort(),
    );
  });

  it("narrows the view's statuses by the Status filter", () => {
    expect(shownStatuses({})).toEqual(["todo", "in_progress", "in_review"]);
    expect(shownStatuses({ view: "backlog" })).toEqual(["backlog"]);
    expect(shownStatuses({ view: "all", status: ["done", "todo"] })).toEqual(["todo", "done"]);
    expect(shownStatuses({ status: ["done"] })).toEqual([]);
  });

  it("reads a label filter as key=value or a bare key", () => {
    expect(labelFilter("area=db")).toEqual({ area: "db" });
    expect(labelFilter("urgent")).toEqual({ urgent: "" });
    // Its chip shows the label as rows and the panel do.
    expect(labelFilterText("qa=bulk")).toBe("qa: bulk");
    expect(labelFilterText("urgent")).toBe("urgent");
  });
});

describe("queries", () => {
  it("asks one group for one status with the other filters, 50 at a time", () => {
    const search = validateTasksSearch({
      mine: 1,
      priority: "urgent,high",
      label: "area=db",
      sort: "priority",
    });
    const [group] = listGroups(search, counts);
    expect(groupArgs(search, group!)).toEqual({
      status: "in_review",
      priority: "urgent,high",
      assignee: "me",
      labels: { area: "db" },
      sort: "priority",
      limit: 50,
    });
  });

  it("lists Done and Canceled newest finished first unless another sort is picked", () => {
    const search = validateTasksSearch({ view: "all" });
    const done = listGroups(search, counts).find((group) => group.key === "done")!;
    const todo = listGroups(search, counts).find((group) => group.key === "todo")!;
    // Moving into Done is when a task finished, so editing an old finished task keeps its place.
    expect(groupArgs(search, done)).toEqual({ status: "done", sort: "status_changed", limit: 50 });
    expect(groupArgs(search, todo)).toEqual({ status: "todo", limit: 50 });
    const byPriority = validateTasksSearch({ view: "all", sort: "priority" });
    expect(groupArgs(byPriority, done)).toEqual({ status: "done", sort: "priority", limit: 50 });
  });

  it("asks a priority group for its priority within the view's statuses", () => {
    const search = validateTasksSearch({ group: "priority", view: "all" });
    const [group] = listGroups(search, counts);
    expect(group).toMatchObject({ kind: "priority", key: "urgent" });
    expect(groupArgs(search, group!)).toEqual({ status: "all", priority: "urgent", limit: 50 });
  });

  it("asks for the counts in one row with every filter", () => {
    expect(countsArgs({})).toEqual({ status: "todo,in_progress,in_review", limit: 1 });
    expect(countsArgs({ view: "all", assignee: "none", blocked: true, q: "db" })).toEqual({
      status: "all",
      assignee: "none",
      blocked: true,
      q: "db",
      limit: 1,
    });
  });

  it("asks in one key order, so equal searches share a cache entry", () => {
    const a = countsArgs(validateTasksSearch({ q: "x", label: "a", creator: "me" }));
    const b = countsArgs(validateTasksSearch({ creator: "me", label: "a", q: "x" }));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("listGroups", () => {
  it("puts started work first, leaves empty groups out and shows the server's counts", () => {
    expect(listGroups({ view: "all" }, counts).map((group) => [group.key, group.count])).toEqual([
      ["in_review", 3],
      ["in_progress", 4],
      ["todo", 5],
      ["backlog", 4],
      ["done", 7],
    ]);
  });

  it("starts Done and Canceled collapsed in All only", () => {
    const all = listGroups({ view: "all" }, counts);
    expect(all.find((group) => group.key === "done")?.collapsedAtFirst).toBe(true);
    expect(all.find((group) => group.key === "todo")?.collapsedAtFirst).toBe(false);
    const done = listGroups({ view: "all", status: ["done"] }, counts);
    expect(done).toHaveLength(1);
  });

  it("groups by priority, urgent first and no priority last", () => {
    expect(listGroups({ group: "priority" }, counts).map((group) => group.key)).toEqual([
      "urgent",
      "medium",
      "low",
      "none",
    ]);
    expect(
      listGroups({ group: "priority", priority: ["low", "none"] }, counts).map((g) => g.key),
    ).toEqual(["low", "none"]);
  });

  it("shows nothing when the Status filter leaves the view no statuses", () => {
    expect(listGroups({ status: ["done"] }, counts)).toEqual([]);
    expect(listGroups({ status: ["done"], group: "priority" }, counts)).toEqual([]);
  });
});

describe("words", () => {
  it("sums the board up in the header line", () => {
    expect(taskSummary(counts.counts)).toBe("12 active · 3 in review · 4 backlog");
    expect(taskSummary({ ...counts.counts, active: 0, backlog: 0 })).toBe("No active tasks");
    expect(taskSummary(undefined)).toBeUndefined();
  });

  it("names a row's open blockers", () => {
    const root = {
      task: {
        blockedBy: [
          { id: "3", status: "todo" },
          { id: "4", status: "done" },
          { id: "5", status: "in_review" },
        ],
      },
    } as unknown as MessageView;
    expect(taskRowReason(root)).toBe("Blocked by #3, #5");
    expect(taskRowReason({ task: { blockedBy: [] } } as unknown as MessageView)).toBeNull();
    expect(taskRowFlag(root)).toBe("Blocked #3, #5");
  });

  it("names private blockers without their numbers, so the flag always has a reason", () => {
    const only = { task: { blockedBy: [], privateBlockers: 1 } } as unknown as MessageView;
    expect(taskRowReason(only)).toBe("Blocked by a private task");
    expect(taskRowFlag(only)).toBe("Blocked by a private task");
    const both = {
      task: { blockedBy: [{ id: "3", status: "todo" }], privateBlockers: 2 },
    } as unknown as MessageView;
    expect(taskRowReason(both)).toBe("Blocked by #3, 2 private tasks");
    expect(taskRowFlag(both)).toBe("Blocked #3, 2 private tasks");
    expect(taskRowFlag({ task: { blockedBy: [] } } as unknown as MessageView)).toBeNull();
  });

  it("picks the empty state that explains why the list is empty", () => {
    expect(emptyKind({ q: "db" })).toBe("find");
    expect(emptyKind({ q: "db", mine: true })).toBe("find");
    expect(emptyKind({ q: "db", status: ["todo"] })).toBe("find-filters");
    expect(emptyKind({ q: "regress", blocked: true })).toBe("find-filters");
    expect(emptyKind({ blocked: true, mine: true })).toBe("filters");
    expect(emptyKind({ mine: true })).toBe("mine");
    expect(emptyKind({ view: "backlog" })).toBe("backlog");
    expect(emptyKind({})).toBe("active");
    expect(emptyText("find", { q: "db" })).toBe("No active tasks match “db”.");
    expect(emptyText("find", { q: "db", view: "backlog" })).toBe("No backlog tasks match “db”.");
    expect(emptyText("find", { q: "db", view: "all" })).toBe("No tasks match “db”.");
    expect(emptyText("find-filters", { q: "regress", blocked: true })).toBe(
      "No active tasks match “regress” with the Blocked filter.",
    );
    expect(emptyText("active")).toBe("No active tasks. Press C to create one.");
    expect(emptyText("backlog")).toBe("Nothing in the backlog.");
    expect(emptyText("all")).toBe("No tasks yet. Press C to create the first one.");
    expect(emptyText("filters", { view: "backlog", status: ["todo"] })).toBe(
      "No backlog tasks match the Status filter.",
    );
    expect(emptyText("mine", { mine: true })).toBe("No active tasks are assigned to you.");
    expect(emptyText("mine", { mine: true, view: "all" })).toBe("Nothing is assigned to you.");
  });

  it("names the find text and the filters as the Filter menu does", () => {
    expect(narrowedBy({})).toBeNull();
    expect(narrowedBy({ view: "all", sort: "priority" })).toBeNull();
    expect(narrowedBy({ q: "db" })).toBe("“db”");
    expect(narrowedBy({ q: "db", priority: ["low"] })).toBe("“db” with the Priority filter");
    expect(narrowedBy({ priority: ["low"], label: "area=db" })).toBe(
      "the Priority and Label filters",
    );
    expect(narrowedBy({ mine: true, status: ["todo"], run: "failed" })).toBe(
      "the Assigned to me, Status and Agent filters",
    );
  });

  it("says where the matching tasks are when the view shows none of them", () => {
    const tabs = { active: 4, backlog: 0, all: 4 };
    // Backlog with find text, while 4 Todo tasks match: Active has them.
    expect(emptyElsewhere({ view: "backlog", q: "e2e" }, tabs)).toEqual({
      view: "active",
      text: "4 active tasks match.",
      action: "Show active tasks",
    });
    // Backlog with a Status filter for Todo.
    expect(emptyElsewhere({ view: "backlog", status: ["todo"] }, { ...tabs, active: 1 })).toEqual({
      view: "active",
      text: "1 active task matches.",
      action: "Show active tasks",
    });
    expect(emptyElsewhere({ q: "e2e" }, { active: 0, backlog: 2, all: 2 })).toMatchObject({
      view: "backlog",
      text: "2 backlog tasks match.",
    });
    // Only done or canceled tasks match: All has them.
    expect(emptyElsewhere({ q: "e2e" }, { active: 0, backlog: 0, all: 3 })).toEqual({
      view: "all",
      text: "3 done or canceled tasks match.",
      action: "Show all tasks",
    });
    expect(emptyElsewhere({ mine: true }, { active: 0, backlog: 2, all: 2 })).toMatchObject({
      text: "2 backlog tasks are assigned to you.",
    });
    // All lists every status; an empty view with nothing narrowing it; nothing matches anywhere.
    expect(emptyElsewhere({ view: "all", q: "e2e" }, tabs)).toBeNull();
    expect(emptyElsewhere({ view: "backlog" }, tabs)).toBeNull();
    expect(emptyElsewhere({ q: "e2e" }, { active: 0, backlog: 0, all: 0 })).toBeNull();
  });
});

describe("the header line with filters", () => {
  it("follows the Status filter, as the views do", () => {
    expect(filteredCounts({}, counts.counts)).toBe(counts.counts);
    const todoOnly = filteredCounts({ status: ["todo"] }, counts.counts);
    expect(taskSummary(todoOnly)).toBe("5 active");
    expect(taskSummary(filteredCounts({ status: ["in_review", "backlog"] }, counts.counts))).toBe(
      "3 active · 3 in review · 4 backlog",
    );
  });

  it("never says the board has no active tasks when the find text or filters hide them", () => {
    const none = { ...counts.counts, todo: 0, in_progress: 0, in_review: 0, active: 0, backlog: 0 };
    // Nothing narrows the list: it is true of the board.
    expect(headerSummary({}, none)).toBe("No active tasks");
    for (const view of [undefined, "backlog"] as const) {
      const search = view ? { view } : {};
      // The find text, or a filter the counts apply, hides every one: the line names it.
      expect(headerSummary({ ...search, q: "regress" }, none)).toBe(
        "No active or backlog tasks match “regress”",
      );
      expect(headerSummary({ ...search, q: "regress", blocked: true }, none)).toBe(
        "No active or backlog tasks match “regress” with the Blocked filter",
      );
      expect(headerSummary({ ...search, mine: true }, none)).toBe(
        "No active or backlog tasks are assigned to you",
      );
    }
    // All counts every status it lists: the 7 done tasks show there.
    expect(headerSummary({ view: "all", q: "regress" }, none)).toBe("7 done");
    const nothing = { ...none, done: 0, all: 0 };
    expect(headerSummary({ view: "all", q: "e2e", priority: ["low"] }, nothing)).toBe(
      "No tasks match “e2e” with the Priority filter",
    );
  });

  it("counts every task All shows", () => {
    expect(allSummary(counts.counts)).toBe("12 active · 3 in review · 4 backlog · 7 done");
    expect(headerSummary({ view: "all" }, counts.counts)).toBe(
      "12 active · 3 in review · 4 backlog · 7 done",
    );
    // A Status filter for Canceled in All: the line counts the canceled tasks the list shows.
    const board = { ...counts.counts, canceled: 68, all: 91 };
    expect(headerSummary({ view: "all", status: ["canceled"] }, board)).toBe("68 canceled");
    expect(headerSummary({ status: ["canceled"] }, board)).toBe(
      "None of the 16 active and backlog tasks match the Status filter",
    );
    expect(
      allSummary({ ...board, active: 0, in_review: 0, backlog: 0, done: 0, canceled: 0 }),
    ).toBe("No tasks");
  });

  it("says how many tasks only the Status filter hides", () => {
    // Four Todo tasks match the text; the Status filter asks for Done.
    const found = {
      ...counts.counts,
      backlog: 0,
      todo: 4,
      in_progress: 0,
      in_review: 0,
      active: 4,
      done: 0,
      all: 4,
    };
    for (const view of [undefined, "backlog"] as const) {
      const search = { ...(view ? { view } : {}), q: "e2e-p7-a", status: ["done" as const] };
      expect(headerSummary(search, found)).toBe(
        "None of the 4 active tasks match the Status filter",
      );
    }
    expect(headerSummary({ view: "all", q: "e2e-p7-a", status: ["done"] }, found)).toBe(
      "None of the 4 tasks match the Status filter",
    );
    expect(headerSummary({ view: "all", status: ["done"] }, { ...found, todo: 1, all: 1 })).toBe(
      "The 1 task doesn't match the Status filter",
    );
    expect(headerSummary({ status: ["done"] }, { ...found, todo: 1, active: 1 })).toBe(
      "The 1 active task doesn't match the Status filter",
    );
    expect(headerSummary({ status: ["done"] }, { ...found, backlog: 2 })).toBe(
      "None of the 6 active and backlog tasks match the Status filter",
    );
    // What the filters let through is counted as before.
    expect(headerSummary({ q: "e2e", status: ["todo"] }, found)).toBe("4 active");
  });
});

describe("viewCounts", () => {
  it("uses the server's view counts with no Status filter", () => {
    expect(viewCounts({}, counts.counts)).toEqual({ active: 12, backlog: 4, all: 23 });
  });

  it("counts only the picked statuses each view shows, as the groups do", () => {
    expect(viewCounts({ status: ["todo"] }, counts.counts)).toEqual({
      active: 5,
      backlog: 0,
      all: 5,
    });
    expect(viewCounts({ status: ["backlog", "done"] }, counts.counts)).toEqual({
      active: 0,
      backlog: 4,
      all: 11,
    });
  });
});
