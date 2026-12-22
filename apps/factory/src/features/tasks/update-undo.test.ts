import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

const sendMutation = vi.hoisted(() => vi.fn());
const labelsMutate = vi.hoisted(() => vi.fn());
/** The page: what each task's optimistic patch set, newest last. */
const patches = vi.hoisted(() => [] as Record<string, unknown>[]);
/** How each Undo press's earlier values ended: kept (true) or put back (false). */
const ends = vi.hoisted(() => [] as boolean[]);

vi.mock("@birdwatch/factory-ui/src/components/toast", async () => {
  const { fakeToasts } = await import("./fake-toasts");
  return { toastManager: fakeToasts.manager, frontToastId: fakeToasts.frontId };
});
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

import { fakeToasts } from "./fake-toasts";
import { useRenameTask, useSetLabels, useUpdateTask } from "./mutations";
import { endTaskChange, runLatestUndo, UNDO_NOTICE_MIN_MS } from "./undo";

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

/** The change notice's Undo button, as it is now (a press later still reaches it). */
function undoButton() {
  const action = fakeToasts.list().find((toast) => toast.actionProps)!.actionProps!;
  return () => action.onClick!(undefined as never);
}

/** What the notices said after the change, in order, leaving out "Undoing…". */
function notices() {
  return fakeToasts.shown
    .filter((each) => !each.action && each.type !== "loading")
    .map((each) => each.title);
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
  // An earlier test's change ends, without its Undo: Mod+Z has nothing to undo.
  endTaskChange();
  vi.stubGlobal("navigator", { onLine: true });
  calls.length = 0;
  patches.length = 0;
  ends.length = 0;
  fakeToasts.reset();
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
    // The error takes "Undoing…"'s place, and nothing says the change was undone.
    expect(notices()).toEqual(["You can't change #12."]);
    expect(fakeToasts.list()).toMatchObject([{ type: "error", title: "You can't change #12." }]);
  });

  it("says why a change failed in its notice's place", async () => {
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.reject(new BoardError({ code: "forbidden", message: "Not allowed.", status: 403 }));
    await flush();
    expect(fakeToasts.list()).toMatchObject([{ type: "error", title: "Not allowed." }]);
    // In place: the change's notice never closed and opened again.
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(1);
    expect(runLatestUndo()).toBe(false);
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
    // The notice says the Undo is on its way, without its Undo button, and a second Mod+Z has
    // nothing to undo.
    expect(fakeToasts.list()).toMatchObject([
      { title: "Undoing the change to #12…", actionProps: undefined },
    ]);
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
    expect(notices()).toEqual(["Undid the change to #12."]);
    vi.unstubAllGlobals();
  });

  it("Mod+Z still undoes it once the notice has closed, and shows the notice again", async () => {
    vi.stubGlobal("document", { activeElement: null });
    useUpdateTask()(root, { priority: "low" });
    calls[0]!.resolve();
    await flush();
    const [id] = [...fakeToasts.open.keys()];
    fakeToasts.manager.close(id!);
    expect(fakeToasts.titles()).toEqual([]);
    expect(runLatestUndo()).toBe(true);
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #12…"]);
    await flush();
    calls[1]!.resolve();
    await flush();
    expect(notices()).toEqual(["Undid the change to #12."]);
    vi.unstubAllGlobals();
  });

  it("shows one change notice at a time: a newer change takes the older one's place", () => {
    const update = useUpdateTask();
    update(root, { priority: "low" });
    update({ ...root, id: "13" } as MessageView, { priority: "low" });
    expect(fakeToasts.titles()).toEqual(["Set the priority of #13 to Low"]);
    // In place, with no moment without a notice.
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(1);
    expect(fakeToasts.manager.close).not.toHaveBeenCalled();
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
      const notice = [...fakeToasts.open.keys()].at(-1)!;
      change();
      expect(fakeToasts.open.has(notice), what).toBe(false);
      expect(runLatestUndo(), what).toBe(false);
    }
    expect(labelsMutate).toHaveBeenCalledOnce();
  });
});
