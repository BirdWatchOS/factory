import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
const sendMutation = vi.hoisted(() => vi.fn());
const labelsMutate = vi.hoisted(() => vi.fn());
/** The page: what each task's optimistic patch set, newest last. */
const patches = vi.hoisted(() => [] as Record<string, unknown>[]);
/** How each Undo press's earlier values ended: kept (true) or put back (false). */
const ends = vi.hoisted(() => [] as boolean[]);

vi.mock("@birdwatch/factory-ui/src/components/toast", () => ({ toastManager: toasts }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("~/data/mutations", () => ({
  sendMutation,
  useBoardMutation: () => ({ mutate: labelsMutate }),
}));
vi.mock("~/data/local-store", () => ({ cacheStore: () => ({ getAllQueries: () => [] }) }));
vi.mock("~/data/optimistic", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/data/optimistic")>()),
  patchTaskEverywhere: (_store: unknown, _board: string, _id: string, change: object) =>
    patches.push({ ...change }),
}));
vi.mock("~/data/writes", () => ({
  holdOptimistic: (_client: unknown, update: (store: unknown) => void) => {
    update({});
    return (keep: boolean) => ends.push(keep);
  },
}));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:ana", principal: "user:ana", name: "Ana", handle: "ana" }),
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("./task-keys", () => ({
  restoreFocusAfterUndo: () => {},
  trackFocusOutsideToasts: () => {},
}));

import { useRenameTask, useSetLabels, useUpdateTask } from "./mutations";
import { runLatestUndo, UNDO_NOTICE_ID_PREFIX, UNDO_NOTICE_MIN_MS } from "./undo";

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
  (
    _client: unknown,
    _fn: unknown,
    args: Record<string, unknown>,
    optimistic?: (store: unknown, args: Record<string, unknown>) => void,
  ) =>
    new Promise((resolve, reject) => {
      optimistic?.({}, args);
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

/** Lets the Undo answer, and its "Undoing…" notice show long enough for the result to replace it. */
const flush = () => vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);

function undoButton() {
  const options = toasts.add.mock.calls.find(([o]) => o.actionProps)![0] as {
    actionProps: { onClick: () => void };
  };
  return () => options.actionProps.onClick();
}

function notices() {
  return (
    toasts.add.mock.calls
      .map(([options]) => options as { id?: string; title: string })
      .filter((options) => options.id?.startsWith(UNDO_NOTICE_ID_PREFIX))
      // The results, not the "Undoing…" notice that shows while an Undo is on its way.
      .filter((options) => (options as { type?: string }).type !== "loading")
      .map((options) => options.title)
  );
}

/** The toasts that show, by id: closing one runs its onClose, as the toast manager does. */
const open = new Map<string, { onClose?: () => void }>();

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
  // An earlier test's change leaves Mod+Z with nothing to undo.
  runLatestUndo();
  vi.stubGlobal("navigator", { onLine: true });
  calls.length = 0;
  patches.length = 0;
  ends.length = 0;
  for (const id of open.keys()) toasts.close(id);
  toasts.add.mockReset();
  toasts.add.mockImplementation((options: { id?: string; onClose?: () => void }) => {
    const id = options.id ?? `toast-${toasts.add.mock.calls.length}`;
    open.set(id, options);
    return id;
  });
  toasts.close.mockImplementation((id: string) => {
    const options = open.get(id);
    open.delete(id);
    options?.onClose?.();
  });
});

describe("Undo of one task change", () => {
  it("pressed while the change is still being saved, waits for it and is not refused", async () => {
    useUpdateTask()(root, { priority: "low" });
    expect(patches).toEqual([{ priority: "low" }]);
    undoButton()();
    // The earlier value shows at once, before the change has been saved.
    expect(patches.at(-1)).toEqual({ priority: "high" });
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
    expect(ends).toEqual([]);
    calls[1]!.resolve();
    await flush();
    expect(ends).toEqual([true]);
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
    // The page shows the change again.
    expect(ends).toEqual([false]);
  });

  it("says so when the server did not make the change", async () => {
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.resolve({ priority: "high" });
    undoButton()();
    await flush();
    expect(calls).toHaveLength(1);
    expect(notices()).toEqual(["Nothing to undo: #12 was not changed."]);
  });

  it("Mod+Z undoes it while its notice shows, and says so", async () => {
    vi.stubGlobal("document", { activeElement: null });
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.resolve();
    await flush();
    expect(runLatestUndo()).toBe(true);
    // The notice closes with the Undo, and a second Mod+Z has nothing to undo.
    expect([...open.keys()].some((id) => !id.startsWith(UNDO_NOTICE_ID_PREFIX))).toBe(false);
    expect(runLatestUndo()).toBe(false);
    await flush();
    expect(calls[1]!.args).toEqual({
      board: "main",
      id: "12",
      priority: "high",
      expectPriority: "low",
    });
    calls[1]!.resolve();
    await flush();
    expect(notices()).toEqual(["Undone for #12."]);
    vi.unstubAllGlobals();
  });

  it("Mod+Z does nothing once the notice has closed", () => {
    useUpdateTask()(root, { priority: "low" });
    const [id] = [...open.keys()];
    toasts.close(id!);
    expect(runLatestUndo()).toBe(false);
  });

  it("shows one change notice at a time: a newer change closes the older one's", async () => {
    const update = useUpdateTask();
    update(root, { priority: "low" });
    const first = [...open.keys()];
    update({ ...root, id: "13" } as MessageView, { priority: "low" });
    expect([...open.keys()]).toHaveLength(1);
    expect(open.has(first[0]!)).toBe(false);
  });

  it("a later change without an Undo ends the earlier change's notice and Mod+Z", () => {
    const update = useUpdateTask();
    const later: [string, () => void][] = [
      ["a label change", () => useSetLabels()({ board: "main", id: "12", set: { area: "db" } })],
      ["a rename", () => useRenameTask()(root, "A new title")],
      ["a change with undo: false", () => update(root, { status: "done" }, { undo: false })],
    ];
    for (const [what, change] of later) {
      update(root, { priority: "low" });
      // The change's notice is the toast it just opened.
      const notice = [...open.keys()].at(-1)!;
      change();
      expect(open.has(notice), what).toBe(false);
      expect(runLatestUndo(), what).toBe(false);
    }
    expect(labelsMutate).toHaveBeenCalledOnce();
  });
});
