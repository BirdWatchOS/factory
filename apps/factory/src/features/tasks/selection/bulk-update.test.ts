import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
const sendMutation = vi.hoisted(() => vi.fn());
/** The page: each task's priority as the cache last showed it. */
const page = vi.hoisted(() => new Map<string, string>());
/** How each Undo press's earlier values ended: kept (true) or put back (false). */
const ends = vi.hoisted(() => [] as boolean[]);
/** Where each Undo put focus back: what had focus before, the board and the task. */
const focusBack = vi.hoisted(() => [] as unknown[][]);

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
  setTasksEverywhere: (
    _store: unknown,
    _board: string,
    views: { id: string; task: { priority: string } }[],
  ) => {
    for (const view of views) page.set(view.id, view.task.priority);
  },
  findMessages: () => new Map(),
}));
vi.mock("../task-keys", () => ({
  restoreFocusAfterUndo: (...args: unknown[]) => focusBack.push(args),
  trackFocusOutsideToasts: () => {},
}));
vi.mock("./selection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./selection")>()),
  focusedRowId: () => null,
}));
vi.mock("~/data/writes", () => ({
  holdOptimistic: (_client: unknown, update: (store: unknown) => void) => {
    update({});
    return (keep: boolean) => ends.push(keep);
  },
}));

import { NOTHING_TO_UNDO, useBulkUpdate } from "./bulk-update";
import { runLatestUndo, UNDO_NOTICE_ID_PREFIX, UNDO_NOTICE_MIN_MS } from "../undo";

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
  (
    _client: unknown,
    _fn: unknown,
    args: { updates: Update[] },
    optimistic?: (store: unknown) => void,
  ) =>
    new Promise((resolve) => {
      optimistic?.({});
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

/** Lets the Undo answer, and its "Undoing…" notice show long enough for the result to replace it. */
const flush = () => vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);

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
  return (
    toasts.add.mock.calls
      .map(([options]) => options as { id?: string; title: string })
      .filter((options) => options.id?.startsWith(UNDO_NOTICE_ID_PREFIX))
      // The results, not the "Undoing…" notice that shows while an Undo is on its way.
      .filter((options) => (options as { type?: string }).type !== "loading")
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
  calls.length = 0;
  focusBack.length = 0;
  page.clear();
  ends.length = 0;
  for (const id of open.keys()) toasts.close(id);
  toasts.add.mockReset();
  toasts.add.mockImplementation((options: { id?: string; onClose?: () => void }) => {
    const id = options.id ?? `toast-${toasts.add.mock.calls.length}`;
    open.set(id, options);
    return id;
  });
  toasts.close.mockReset();
  toasts.close.mockImplementation((id: string) => {
    const options = open.get(id);
    open.delete(id);
    options?.onClose?.();
  });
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
    expect(runLatestUndo()).toBe(false);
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
    expect(page.get("148")).toBe("low");
    expect(runLatestUndo()).toBe(true);
    // The earlier values show at once, before the change has been saved.
    expect(Object.fromEntries(page)).toEqual({ "148": "high", "139": "none" });
    await flush();
    // Nothing goes out before the server has answered the change.
    expect(calls).toHaveLength(1);
    calls[0]!.answer();
    await flush();
    expect(calls[1]!.updates.map((u) => u.expectPriority)).toEqual(["low", "low"]);
    // The server's answer to the change does not put the change back on the page.
    expect(Object.fromEntries(page)).toEqual({ "148": "high", "139": "none" });
    // No change toast with an Undo that would do nothing.
    expect(toasts.add.mock.calls.some(([options]) => options.actionProps)).toBe(false);
    calls[1]!.answer();
    await flush();
    expect(notices().map((n) => n.title)).toEqual(["Undone for 2 tasks."]);
    expect(ends).toEqual([true]);
  });

  it("Mod+Z while the change is being saved, and then nothing saves: no Retry", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    expect(runLatestUndo()).toBe(true);
    calls[0]!.answer(
      roots.map((root) => ({
        id: root.id,
        ok: false,
        error: { code: "forbidden", message: `You can't change #${root.id}.` },
      })),
    );
    await flush();
    expect(calls).toHaveLength(1);
    const last = toasts.add.mock.calls.at(-1)![0] as { type: string; actionProps?: unknown };
    expect(last.type).toBe("error");
    expect(last.actionProps).toBeUndefined();
    expect(notices()).toEqual([]);
  });

  it("Mod+Z undoes the newest change, not an earlier one still on screen", async () => {
    const update = useBulkUpdate();
    update("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    update("main", roots, { priority: "medium" });
    expect(runLatestUndo()).toBe(true);
    calls[1]!.answer();
    await flush();
    expect(calls[2]!.updates.map((u) => u.expectPriority)).toEqual(["medium", "medium"]);
  });

  it("shows one change notice at a time, and the newer one's Undo says what it did", async () => {
    const update = useBulkUpdate();
    update("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    const older = changeToast();
    expect(open.size).toBe(1);
    update("main", roots, { priority: "medium" });
    // The older notice closes with its Undo as the newer change is made.
    expect(open.size).toBe(0);
    calls[1]!.answer();
    await flush();
    expect(open.size).toBe(1);
    // The older notice's Undo, still fading out, does nothing.
    older.press();
    await flush();
    expect(calls).toHaveLength(2);
    changeToast().press();
    await flush();
    expect(calls[2]!.updates.map((u) => u.expectPriority)).toEqual(["medium", "medium"]);
    calls[2]!.answer();
    await flush();
    // No change notice is left to hold it back: "Undone" shows at once.
    expect(notices().map((n) => n.title)).toEqual(["Undone for 2 tasks."]);
    expect([...open.keys()].every((id) => id.startsWith(UNDO_NOTICE_ID_PREFIX))).toBe(true);
  });

  it("gives focus back to the list's row after Undo", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    changeToast().press();
    // Nothing had focus before the press here: the first changed task's row takes it.
    expect(focusBack).toEqual([[null, "main", "148"]]);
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

  it("replaces an earlier success notice with a new one, so it is announced again", async () => {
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
    const [first, second] = notices();
    expect(first!.title).toBe(second!.title);
    expect(first!.id).not.toBe(second!.id);
    expect(toasts.close).toHaveBeenCalledWith(first!.id);
    expect(open.has(second!.id!)).toBe(true);
  });

  it("shows an Undo's notice only once a newer change toast with Undo has closed", async () => {
    const update = useBulkUpdate();
    update("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    changeToast().press();
    await flush();
    // The next change is made before the first Undo has been answered.
    update("main", roots, { priority: "medium" });
    calls[2]!.answer();
    await flush();
    calls[1]!.answer();
    await flush();
    const medium = changeToast();
    // The notice would cover the Medium toast's Undo button: it waits.
    expect(notices()).toEqual([]);
    medium.press();
    await flush();
    expect(notices().map((n) => n.title)).toEqual(["Undone for 2 tasks."]);
  });
});
