import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

const sendMutation = vi.hoisted(() => vi.fn());
/** The page: each task's priority as the cache last showed it. */
const page = vi.hoisted(() => new Map<string, string>());
/** How each Undo press's earlier values ended: kept (true) or put back (false). */
const ends = vi.hoisted(() => [] as boolean[]);
/** Where each Undo put focus back: what had focus before, the board and the task. */
const focusBack = vi.hoisted(() => [] as unknown[][]);

vi.mock("@birdwatch/factory-ui/src/components/toast", async () => {
  const { fakeToasts } = await import("../fake-toasts");
  return { toastManager: fakeToasts.manager, frontToastId: fakeToasts.frontId };
});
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

import { fakeToasts } from "../fake-toasts";
import { NOTHING_TO_UNDO, useBulkUpdate } from "./bulk-update";
import { endTaskChange, runLatestUndo, UNDO_NOTICE_MIN_MS } from "../undo";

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

/** The change notice's Undo button as it is now (a press later still reaches it), and its close. */
function changeToast() {
  const toast = fakeToasts.list().findLast((each) => each.actionProps);
  expect(toast).toBeDefined();
  const action = toast!.actionProps!;
  return {
    press: () => action.onClick!(undefined as never),
    close: () => fakeToasts.manager.close(toast!.id),
  };
}

/** What the notices said after the change, in order, leaving out "Undoing…". */
function notices() {
  return fakeToasts.shown
    .filter((each) => !each.action && each.type !== "loading")
    .map((each) => each.title);
}

/** How many toasts opened: one, when every notice changed in place. */
const toastsOpened = () => new Set(fakeToasts.shown.map((each) => each.id)).size;

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
  // An earlier test's change ends, without its Undo: Mod+Z has nothing to undo.
  endTaskChange();
  calls.length = 0;
  focusBack.length = 0;
  page.clear();
  ends.length = 0;
  fakeToasts.reset();
});

const roots = [task("148", { priority: "high" }), task("139", { priority: "none" })];

describe("Undo after changing many tasks at once", () => {
  it("shows the change notice at once, before the server answers", () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    expect(fakeToasts.list()).toMatchObject([
      { type: "success", title: "Set the priority of 2 tasks to Low" },
    ]);
    expect(fakeToasts.list()[0]!.actionProps).toBeDefined();
  });

  it("puts back each task's own earlier value, expecting what the server saved", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    changeToast().press();
    expect(fakeToasts.titles()).toEqual(["Undoing the change to 2 tasks…"]);
    await flush();
    expect(calls[1]!.updates).toEqual([
      { id: "148", priority: "high", expectPriority: "low" },
      { id: "139", priority: "none", expectPriority: "low" },
    ]);
    calls[1]!.answer();
    await flush();
    expect(notices()).toEqual(["Undid the change to 2 tasks."]);
    // The change, "Undoing…" and the result, all in one toast.
    expect(toastsOpened()).toBe(1);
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
    expect(notices()).toEqual(["Undid the change to 2 tasks."]);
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
    // Nor its notice: no Undo that would do nothing.
    expect(fakeToasts.list().some((each) => each.actionProps)).toBe(false);
    calls[1]!.answer();
    await flush();
    expect(notices()).toEqual(["Undid the change to 2 tasks."]);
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
    expect(fakeToasts.list()).toMatchObject([{ type: "error", actionProps: undefined }]);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatch(/^Nothing changed/);
  });

  it("says in place when nothing saved, with Retry, and the retry takes its place", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer(
      roots.map((root) => ({
        id: root.id,
        ok: false,
        error: { code: "failed", message: `#${root.id}: offline.` },
      })),
    );
    await flush();
    expect(fakeToasts.list()).toMatchObject([{ type: "error" }]);
    expect(runLatestUndo()).toBe(false);
    fakeToasts.press();
    expect(calls).toHaveLength(2);
    expect(fakeToasts.titles()).toEqual(["Set the priority of 2 tasks to Low"]);
    expect(toastsOpened()).toBe(1);
  });

  it("changes its words in place when some tasks did not change, and keeps its Undo", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    calls[0]!.answer([
      { id: "148", ok: true, task: task("148", { priority: "low" }) },
      { id: "139", ok: false, error: { code: "task_changed", message: "#139 changed since." } },
    ]);
    await flush();
    const [shown] = fakeToasts.list();
    expect(shown!.type).toBe("info");
    expect(shown!.title).toMatch(/^Set the priority of 1 task to Low/);
    expect(shown!.actionProps).toBeDefined();
    expect(toastsOpened()).toBe(1);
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

  it("a newer change takes the older one's notice over at once, in place", async () => {
    const update = useBulkUpdate();
    update("main", roots, { priority: "low" });
    calls[0]!.answer();
    await flush();
    const older = changeToast();
    update("main", roots, { priority: "medium" });
    // Before the server answers the newer change: no moment without a notice or an Undo.
    expect(fakeToasts.list()).toMatchObject([{ title: "Set the priority of 2 tasks to Medium" }]);
    expect(fakeToasts.list()[0]!.actionProps).toBeDefined();
    expect(fakeToasts.manager.close).not.toHaveBeenCalled();
    calls[1]!.answer();
    await flush();
    // The older notice's Undo, if a press still reaches it, does nothing.
    older.press();
    await flush();
    expect(calls).toHaveLength(2);
    changeToast().press();
    await flush();
    expect(calls[2]!.updates.map((u) => u.expectPriority)).toEqual(["medium", "medium"]);
    calls[2]!.answer();
    await flush();
    expect(notices()).toEqual(["Undid the change to 2 tasks."]);
    expect(toastsOpened()).toBe(1);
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
    expect(notices()).toEqual(["Undid the change to 1 task. #139 changed since."]);
  });

  it("says so when the server changed nothing the Undo could put back", async () => {
    useBulkUpdate()("main", roots, { priority: "low" });
    // The server answered each task without the new priority.
    calls[0]!.answer(roots.map((root) => ({ id: root.id, ok: true, task: root })));
    await flush();
    changeToast().press();
    await flush();
    expect(calls).toHaveLength(1);
    expect(notices()).toEqual([NOTHING_TO_UNDO]);
  });

  it("keeps an older Undo's result waiting while a newer change's Undo shows", async () => {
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
    // The result would take the Medium notice's Undo button away: it waits.
    expect(fakeToasts.titles()).toEqual(["Set the priority of 2 tasks to Medium"]);
    expect(notices()).toEqual([]);
    changeToast().close();
    expect(notices()).toEqual(["Undid the change to 2 tasks."]);
  });
});
