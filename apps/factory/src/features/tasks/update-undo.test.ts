import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
const sendMutation = vi.hoisted(() => vi.fn());

vi.mock("@birdwatch/factory-ui/src/components/toast", () => ({ toastManager: toasts }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("~/data/mutations", () => ({ sendMutation, useBoardMutation: vi.fn() }));
vi.mock("~/data/local-store", () => ({ cacheStore: () => ({ getAllQueries: () => [] }) }));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:ana", principal: "user:ana", name: "Ana", handle: "ana" }),
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("./task-keys", () => ({
  restoreFocusAfterUndo: () => {},
  trackFocusOutsideToasts: () => {},
}));

import { useUpdateTask } from "./mutations";
import { UNDO_NOTICE_ID } from "./undo";

const root = {
  id: "12",
  board: "main",
  channel: null,
  text: "",
  labels: {},
  deleted: false,
  task: {
    status: "todo",
    statusChangedAt: 0,
    assignee: null,
    priority: "high",
    createdBy: "user:ana",
    blockedBy: [],
    blocking: [],
    run: null,
    completedAt: null,
    canceledAt: null,
    updatedAt: 0,
  } as unknown as TaskView,
} as unknown as MessageView;

interface Call {
  args: Record<string, unknown>;
  resolve: (task?: Partial<TaskView>) => void;
  reject: (error: unknown) => void;
}

const calls: Call[] = [];

sendMutation.mockImplementation(
  (_client: unknown, _fn: unknown, args: Record<string, unknown>) =>
    new Promise((resolve, reject) => {
      calls.push({
        args,
        resolve: (patch) =>
          resolve({
            ...root,
            task: { ...root.task, priority: args.priority, ...patch },
          }),
        reject,
      });
    }),
);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function undoButton() {
  const options = toasts.add.mock.calls.find(([o]) => o.actionProps)![0] as {
    actionProps: { onClick: () => void };
  };
  return () => options.actionProps.onClick();
}

function notices() {
  return toasts.add.mock.calls
    .map(([options]) => options as { id?: string; title: string })
    .filter((options) => options.id === UNDO_NOTICE_ID)
    .map((options) => options.title);
}

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
  calls.length = 0;
  toasts.add.mockReset();
  toasts.add.mockImplementation(() => "toast");
  toasts.close.mockReset();
});

describe("Undo of one task change", () => {
  it("pressed while the change is still being saved, waits for it and is not refused", async () => {
    useUpdateTask()(root, { priority: "low" });
    undoButton()();
    await flush();
    expect(calls).toHaveLength(1);
    calls[0]!.resolve();
    await flush();
    expect(calls[1]!.args).toEqual({
      board: "main",
      id: "12",
      priority: "high",
      expectPriority: "low",
    });
  });

  it("runs once on a double click", async () => {
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.resolve();
    const press = undoButton();
    press();
    press();
    await flush();
    expect(calls).toHaveLength(2);
  });

  it("sends nothing when the change was not saved: its own error says so", async () => {
    useUpdateTask()(root, { priority: "low" });
    undoButton()();
    calls[0]!.reject(
      new BoardError({ code: "forbidden", message: "You can't change #12.", status: 403 }),
    );
    await flush();
    expect(calls).toHaveLength(1);
    expect(notices()).toEqual([]);
    expect(toasts.add.mock.calls.at(-1)![0]).toMatchObject({
      type: "error",
      title: "You can't change #12.",
    });
  });

  it("says plainly when someone changed the task since", async () => {
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.resolve();
    undoButton()();
    await flush();
    calls[1]!.reject(
      new BoardError({ code: "task_changed", message: "#12 changed since.", status: 409 }),
    );
    await flush();
    expect(notices()).toEqual(["Someone changed #12 since; not undone."]);
  });

  it("says so when the server did not make the change", async () => {
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.resolve({ priority: "high" });
    undoButton()();
    await flush();
    expect(calls).toHaveLength(1);
    expect(notices()).toEqual(["Nothing to undo: #12 was not changed."]);
  });
});
