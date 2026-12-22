import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
const sendMutation = vi.hoisted(() => vi.fn());

vi.mock("@birdwatch/factory-ui/src/components/toast", () => ({ toastManager: toasts }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("~/data/mutations", () => ({ sendMutation }));
vi.mock("~/data/local-store", () => ({ cacheStore: () => ({}) }));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:ana", principal: "user:ana", name: "Ana", handle: "ana" }),
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("~/data/optimistic", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/data/optimistic")>()),
  setTasksEverywhere: () => {},
  findMessages: () => new Map(),
}));

import { NOTHING_TO_UNDO, useBulkUpdate } from "./bulk-update";
import { runPendingUndo } from "./selection";
import { UNDO_NOTICE_ID } from "../undo";

function task(id: string, patch: Partial<TaskView> = {}): MessageView {
  const view = {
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
    labels: { "board.task": view.status },
    deleted: false,
    task: view,
  } as unknown as MessageView;
}

interface Update {
  id: string;
  priority?: string;
  expectPriority?: string;
}

/** One call to updateTasks: its updates, and a way to answer it. */
interface Call {
  updates: Update[];
  answer: (results?: unknown[]) => void;
}

const calls: Call[] = [];

/** The server: each call waits until the test answers it; by default every task changes. */
sendMutation.mockImplementation(
  (_client: unknown, _fn: unknown, args: { updates: Update[] }) =>
    new Promise((resolve) => {
      calls.push({
        updates: args.updates,
        answer: (results) =>
          resolve({
            results:
              results ??
              args.updates.map((u) => ({
                id: u.id,
                ok: true,
                task: task(u.id, { priority: u.priority as TaskView["priority"] }),
              })),
          }),
      });
    }),
);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The change toast's Undo button and its close, from the last toast with an action. */
function changeToast() {
  const call = toasts.add.mock.calls.findLast(([options]) => options.actionProps);
  expect(call).toBeDefined();
  const options = call![0] as {
    actionProps: { onClick: () => void };
    onClose: () => void;
  };
  return { press: () => options.actionProps.onClick(), close: () => options.onClose() };
}

function notices() {
  return toasts.add.mock.calls
    .map(([options]) => options as { id?: string; title: string })
    .filter((options) => options.id === UNDO_NOTICE_ID);
}

beforeEach(() => {
  calls.length = 0;
  toasts.add.mockReset();
  toasts.add.mockImplementation(() => `toast-${toasts.add.mock.calls.length}`);
  toasts.close.mockReset();
  runPendingUndo();
});

const roots = [task("148", { priority: "high" }), task("139", { priority: "none" })];

describe("Undo after changing many tasks at once", () => {
  it("puts back each task's own earlier value, expecting what the server saved", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    changeToast().press();
    await flush();
    expect(calls[1]!.updates).toEqual([
      { id: "148", priority: "high", expectPriority: "low" },
      { id: "139", priority: "none", expectPriority: "low" },
    ]);
    calls[1]!.answer();
    await flush();
    expect(notices().map((n) => n.title)).toEqual(["Undone for 2 tasks."]);
  });

  it("still undoes when the press lands as the toast closes, and only once", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    const toast = changeToast();
    // The toast's time ran out on the way: it is fading out when the press lands.
    toast.close();
    expect(runPendingUndo()).toBe(false);
    toast.press();
    toast.press();
    await flush();
    expect(calls).toHaveLength(2);
    calls[1]!.answer();
    await flush();
    toast.press();
    await flush();
    expect(calls).toHaveLength(2);
    expect(notices()).toHaveLength(1);
  });

  it("Mod+Z while the change is still being saved waits for it, then undoes it", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    expect(runPendingUndo()).toBe(true);
    await flush();
    // Nothing goes out before the server has answered the change.
    expect(calls).toHaveLength(1);
    calls[0]!.answer();
    await flush();
    expect(calls[1]!.updates.map((u) => u.expectPriority)).toEqual(["low", "low"]);
    // No change toast with an Undo that would do nothing.
    expect(toasts.add.mock.calls.some(([options]) => options.actionProps)).toBe(false);
    calls[1]!.answer();
    await flush();
    expect(notices().map((n) => n.title)).toEqual(["Undone for 2 tasks."]);
  });

  it("Mod+Z undoes the newest change, not an earlier one still on screen", async () => {
    const update = useBulkUpdate();
    update("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    update("main", roots, { priority: "medium" });
    expect(runPendingUndo()).toBe(true);
    calls[1]!.answer();
    await flush();
    expect(calls[2]!.updates.map((u) => u.expectPriority)).toEqual(["medium", "medium"]);
  });

  it("says plainly which tasks someone changed since", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    changeToast().press();
    await flush();
    calls[1]!.answer([
      { id: "148", ok: true, task: task("148", { priority: "high" }) },
      {
        id: "139",
        ok: false,
        error: { code: "task_changed", message: "#139 changed since." },
      },
    ]);
    await flush();
    expect(notices().map((n) => n.title)).toEqual(["Undone for 1 task. #139 changed since."]);
  });

  it("says so when the server changed nothing the Undo could put back", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    // The server answered each task without the new priority.
    calls[0]!.answer(roots.map((root) => ({ id: root.id, ok: true, task: root })));
    await flush();
    changeToast().press();
    await flush();
    expect(calls).toHaveLength(1);
    expect(notices().map((n) => n.title)).toEqual([NOTHING_TO_UNDO]);
  });

  it("shows every Undo's result in the one notice, so repeated Undos replace it", async () => {
    const update = useBulkUpdate();
    for (const priority of ["low", "medium"] as const) {
      update("main", roots, { priority });
      calls.at(-1)!.answer();
      await flush();
      changeToast().press();
      await flush();
      calls.at(-1)!.answer();
      await flush();
    }
    expect(notices()).toHaveLength(2);
    expect(new Set(notices().map((n) => n.id))).toEqual(new Set([UNDO_NOTICE_ID]));
  });
});
