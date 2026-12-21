import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: [
      { actor: "user:avery", name: "Avery", handle: "avery", kind: "person" },
      { actor: "user:jonas", name: "Jonas", handle: "jonas", kind: "person" },
      { actor: "user:jonas+codex", name: "codex", handle: "jonas", kind: "agent" },
    ],
  }),
}));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:avery", principal: "user:avery", name: "Avery", handle: "avery" }),
  q: { mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("~/components/message-text", () => ({ appOrigin: () => "https://factory.test" }));
vi.mock("./mutations", () => ({
  useUpdateTask: () => vi.fn(),
  useSetLabels: () => ({ mutate: vi.fn() }),
}));
vi.mock("~/features/chat/mutations", () => ({ useRemoveMutation: () => ({ mutate: vi.fn() }) }));

import { rowFocusAfterPick, TASK_PANEL_KEYS, taskKeyTarget, taskTargetKey } from "./task-keys";
import { blockedLabel, TaskHeaderControls, taskLink } from "./task-header-controls";
import {
  assigneeMenuOptions,
  optionForFilterKey,
  optionForKey,
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
} from "./task-menus";

const task: TaskView = {
  status: "in_progress",
  statusChangedAt: 1,
  assignee: null,
  priority: "high",
  createdBy: "user:jonas",
  blockedBy: [
    { id: "9", status: "todo" },
    { id: "4", status: "done" },
  ],
  blocking: [],
  run: null,
  completedAt: null,
  canceledAt: null,
  updatedAt: 1,
} as unknown as TaskView;

const root = {
  id: "12",
  board: "main",
  channel: null,
  author: { actor: "user:jonas", principal: "user:jonas", profile: null },
  labels: { area: "db" },
  deleted: false,
  task,
} as unknown as MessageView;

describe("menu keys", () => {
  it("numbers the statuses 1 to 6 and the priorities 0 to 4, as Linear does", () => {
    expect(STATUS_OPTIONS.map((option) => [option.shortcut, option.label])).toEqual([
      ["1", "Backlog"],
      ["2", "Todo"],
      ["3", "In Progress"],
      ["4", "In Review"],
      ["5", "Done"],
      ["6", "Canceled"],
    ]);
    expect(PRIORITY_OPTIONS.map((option) => [option.shortcut, option.label])).toEqual([
      ["0", "No priority"],
      ["1", "Urgent"],
      ["2", "High"],
      ["3", "Medium"],
      ["4", "Low"],
    ]);
    expect(optionForKey(STATUS_OPTIONS, "5")?.value).toBe("done");
    expect(optionForKey(PRIORITY_OPTIONS, "1")?.value).toBe("urgent");
    expect(optionForKey(STATUS_OPTIONS, "x")).toBeNull();
  });

  it("lets letters filter the assignee menu: typing i finds Ian, it never assigns you", () => {
    const options = assigneeMenuOptions({
      me: { principal: "user:avery", name: "Avery", handle: "avery" },
      people: [{ actor: "user:ian", name: "Ian", handle: "ian" }],
      assignee: null,
      nameOf: (actor) => actor,
    });
    const key = (k: string, query = "") =>
      optionForFilterKey(options, query, { key: k, metaKey: false, ctrlKey: false, altKey: false });
    expect(key("i")).toBeNull();
    expect(key("I")).toBeNull();
    // The I beside Assign to me is a hint for the key outside the menu.
    expect(options[0]).toMatchObject({ label: "Assign to me", hint: "I" });
    expect(options[0]?.shortcut).toBeUndefined();
    // Number keys still pick in the status menu, but only while the box is empty.
    const pick = (k: string, query = "") =>
      optionForFilterKey(STATUS_OPTIONS, query, {
        key: k,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
      });
    expect(pick("5")?.value).toBe("done");
    expect(pick("5", "do")).toBeNull();
  });

  it("sends L on a row to the open panel only when it shows that row's task", () => {
    expect(taskKeyTarget("row:main:12", "panel:main:12", "labels")).toBe("panel:main:12");
    expect(taskKeyTarget("row:main:12", "panel:main:7", "labels")).toBeNull();
    expect(taskKeyTarget("row:main:12", "panel:main:7", "status")).toBe("row:main:12");
    expect(taskKeyTarget(null, "panel:main:7", "status")).toBe("panel:main:7");
  });

  it("puts focus back on the row, or on the row that took its place", () => {
    const links = ["a", "b", "c"].map((id) => ({ id }) as unknown as HTMLElement);
    expect(rowFocusAfterPick(links, links[0]!, 0)).toBe(links[0]);
    // The row left (moved to Done): the row now at its place, or the last row.
    expect(rowFocusAfterPick(links, null, 1)).toBe(links[1]);
    expect(rowFocusAfterPick(links, null, 5)).toBe(links[2]);
    expect(rowFocusAfterPick([], null, 0)).toBeNull();
  });

  it("names key targets per surface, board and task", () => {
    expect(taskTargetKey("row", "main", "12")).toBe("row:main:12");
    expect(taskTargetKey("panel", "main", "12")).toBe("panel:main:12");
    expect(TASK_PANEL_KEYS).toBe("spail");
  });
});

describe("task panel header", () => {
  it("shows status, priority, assignee, labels, the open blockers and the number", () => {
    const html = renderToStaticMarkup(<TaskHeaderControls canEdit root={root} />);
    expect(html).toContain('aria-label="Status: In Progress. Change status (S)"');
    expect(html).toContain('aria-label="Priority: High. Set priority (P)"');
    expect(html).toContain('aria-label="Assign (A)"');
    expect(html).toContain('aria-label="Edit labels (L)"');
    expect(html).toContain("Blocked by #9");
    expect(html).not.toContain("#4");
    expect(html).toContain('aria-label="Copy the link to task #12"');
    expect(html).not.toMatch(/claim|lease/i);
  });

  it("disables every control for someone who may not post", () => {
    const html = renderToStaticMarkup(<TaskHeaderControls canEdit={false} root={root} />);
    for (const label of [
      "Status: In Progress. Change status (S)",
      "Priority: High. Set priority (P)",
      "Assign (A)",
      "Edit labels (L)",
    ]) {
      const button = new RegExp(
        `<button[^>]*aria-label="${label.replace(/[.()]/g, "\\$&")}"[^>]*>`,
      ).exec(html)![0];
      expect(button).toContain("disabled");
    }
  });

  it("shows the assignee by name", () => {
    const html = renderToStaticMarkup(
      <TaskHeaderControls canEdit root={{ ...root, task: { ...task, assignee: "user:jonas" } }} />,
    );
    expect(html).toContain("Change assignee (A)");
  });

  it("links to the task on the Tasks page and words open blockers", () => {
    expect(taskLink("main", "12")).toBe("https://factory.test/board/main/tasks?task=12");
    expect(blockedLabel(root)).toBe("Blocked by #9");
    expect(blockedLabel({ ...root, task: { ...task, blockedBy: [] } })).toBeNull();
  });
});
