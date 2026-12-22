import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
vi.mock("@birdwatch/factory-ui/src/components/toast", () => ({ toastManager: toasts }));
/** The keys useHotkeys was given, newest last. */
const hotkeys = vi.hoisted(
  () =>
    [] as {
      keys: string;
      run: (event: KeyboardEvent) => void;
      options: { ignoreEventWhen: (event: KeyboardEvent) => boolean };
    }[],
);
vi.mock("react-hotkeys-hook", () => ({
  useHotkeys: (keys: string, run: (event: KeyboardEvent) => void, options: never) =>
    hotkeys.push({ keys, run, options }),
}));

import {
  createUndo,
  holdUndoNotices,
  runLatestUndo,
  showUndoNotice,
  startTaskChange,
  UNDO_NOTICE_ID_PREFIX,
  UNDO_NOTICE_MIN_MS,
  type UndoOutcome,
  useUndoKey,
} from "./undo";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("an Undo", () => {
  it("shows the earlier values at once, waits for the save, then runs once", async () => {
    let save!: (value: string) => void;
    const saved = new Promise<string>((resolve) => (save = resolve));
    const undo = vi.fn(async (value: string): Promise<UndoOutcome> => ({
      notice: { type: "success", title: `undid ${value}` },
      keep: true,
    }));
    const end = vi.fn();
    const show = vi.fn(() => end);
    const notify = vi.fn();
    const one = createUndo(saved, undo, { show, notify });
    expect(one.started()).toBe(false);
    void one.run();
    void one.run();
    expect(one.started()).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    await flush();
    expect(undo).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
    save("the change");
    await one.run();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledExactlyOnceWith(true);
    expect(notify).toHaveBeenCalledExactlyOnceWith({ type: "success", title: "undid the change" });
  });

  it("does nothing more when the change was not saved", async () => {
    const undo = vi.fn(async () => ({ notice: null, keep: true }));
    const end = vi.fn();
    const notify = vi.fn();
    await createUndo(Promise.reject(new Error("offline")), undo, {
      show: () => end,
      notify,
    }).run();
    expect(undo).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    // The save's own failure put the earlier values back.
    expect(end).toHaveBeenCalledWith(true);
  });

  it("closes the waiting notice at once when the change was not saved", async () => {
    vi.useFakeTimers();
    toasts.add.mockClear();
    toasts.close.mockClear();
    let fail!: (error: Error) => void;
    const saved = new Promise<number>((_resolve, reject) => (fail = reject));
    const notify = vi.fn();
    const running = createUndo(saved, async () => ({ notice: null, keep: true }), {
      notify,
      pending: "Undoing #12…",
    }).run();
    expect(toasts.add).toHaveBeenCalledOnce();
    const [{ id }] = toasts.add.mock.calls[0]!;
    fail(new Error("offline"));
    // No wait: there is nothing to read in "Undoing…" once the save failed.
    await vi.advanceTimersByTimeAsync(0);
    await running;
    expect(toasts.close).toHaveBeenCalledExactlyOnceWith(id);
    expect(notify).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("says so when the Undo itself fails, and shows the change again", async () => {
    const notify = vi.fn();
    const end = vi.fn();
    const failed = new BoardError({ code: "forbidden", message: "You can't.", status: 403 });
    await createUndo(
      Promise.resolve(1),
      async () => {
        throw failed;
      },
      { show: () => end, notify },
    ).run();
    expect(notify).toHaveBeenCalledWith({ type: "error", title: "Couldn't undo: You can't." });
    expect(end).toHaveBeenCalledWith(false);
  });

  it("says it is on its way at once, then shows its result in its place", async () => {
    vi.useFakeTimers();
    toasts.add.mockClear();
    toasts.close.mockClear();
    let save!: (value: number) => void;
    const saved = new Promise<number>((resolve) => (save = resolve));
    const notify = vi.fn();
    const one = createUndo(
      saved,
      async () => ({ notice: { type: "success", title: "Undone for #12." }, keep: true }),
      { notify, pending: "Undoing #12…" },
    );
    const running = one.run();
    // No moment without a notice: the waiting one shows as the change notice leaves.
    expect(toasts.add).toHaveBeenCalledOnce();
    const [{ id, type, title }] = toasts.add.mock.calls[0]!;
    expect([type, title]).toEqual(["loading", "Undoing #12…"]);
    expect(String(id).startsWith(UNDO_NOTICE_ID_PREFIX)).toBe(true);
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS * 2);
    save(1);
    await running;
    expect(toasts.close).toHaveBeenCalledWith(id);
    expect(notify).toHaveBeenCalledWith({ type: "success", title: "Undone for #12." });
    vi.useRealTimers();
  });

  it("never flashes the waiting notice when the Undo is quick", async () => {
    vi.useFakeTimers();
    toasts.add.mockClear();
    toasts.close.mockClear();
    const notify = vi.fn();
    const end = vi.fn();
    const running = createUndo(
      Promise.resolve(1),
      async () => ({ notice: { type: "success", title: "Undone for #12." }, keep: true }),
      { notify, pending: "Undoing #12…", show: () => end },
    ).run();
    await vi.advanceTimersByTimeAsync(0);
    // The page shows the outcome at once; the notice keeps "Undoing…" up long enough to read.
    expect(end).toHaveBeenCalledWith(true);
    expect(notify).not.toHaveBeenCalled();
    expect(toasts.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(toasts.close).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe("an Undo's notice", () => {
  const open = new Map<string, { onClose?: () => void }>();
  const shown = () => [...open.entries()].map(([id, options]) => ({ id, ...options }));

  beforeEach(() => {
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

  it("replaces an earlier one that says the same thing with a new toast", () => {
    showUndoNotice({ type: "success", title: "Undone for 2 tasks." });
    showUndoNotice({ type: "success", title: "Undone for 2 tasks." });
    const ids = toasts.add.mock.calls.map(([options]) => options.id as string);
    expect(ids).toHaveLength(2);
    expect(ids.every((id) => id.startsWith(UNDO_NOTICE_ID_PREFIX))).toBe(true);
    // A new toast, so a screen reader announces it again.
    expect(ids[0]).not.toBe(ids[1]);
    expect(shown().map((each) => each.id)).toEqual([ids[1]]);
  });

  it("keeps a refusal when a success follows it", () => {
    showUndoNotice({ type: "info", title: "Undone for 1 task. #139 changed since." });
    showUndoNotice({ type: "success", title: "Undone for 2 tasks." });
    expect(shown().map((each) => (each as { title?: string }).title)).toEqual([
      "Undone for 1 task. #139 changed since.",
      "Undone for 2 tasks.",
    ]);
  });

  const titles = () => shown().map((each) => (each as { title?: string }).title);

  /** A change to #163 whose Undo answers when `answer` is called. */
  function slowUndoneChange() {
    let answer!: () => void;
    const sent = new Promise<void>((resolve) => (answer = resolve));
    const undo = createUndo(
      Promise.resolve("saved"),
      async (): Promise<UndoOutcome> => {
        await sent;
        return { notice: { type: "success", title: "Undone for #163." }, keep: true };
      },
      { pending: "Undoing #163…" },
    );
    const change = startTaskChange(() => void undo.run());
    change.show({ type: "success", title: "Moved #163 to In Review" });
    return { answer };
  }

  it("shows a slow Undo's result once it answers, after its change toast has closed", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    expect(titles()).toEqual(["Moved #163 to In Review"]);
    // Mod+Z: the change toast closes at once, and the waiting notice takes its place.
    expect(runLatestUndo()).toBe(true);
    expect(titles()).toEqual(["Undoing #163…"]);
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    expect(titles()).toEqual(["Undoing #163…"]);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(["Undone for #163."]);
    vi.useRealTimers();
  });

  it("gives up the Undoing notice to a newer change's toast; the result waits for it", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    runLatestUndo();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    const newer = startTaskChange(() => {});
    newer.show({ type: "success", title: "Set the priority of #162 to High" });
    // The Undoing notice would cover the newer toast's Undo button.
    expect(titles()).toEqual(["Set the priority of #162 to High"]);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(titles()).toEqual(["Set the priority of #162 to High"]);
    newer.end();
    expect(titles()).toEqual(["Undone for #163."]);
    vi.useRealTimers();
  });

  it("waits while a change toast with Undo shows", () => {
    const release = holdUndoNotices();
    showUndoNotice({ type: "success", title: "Undone for 2 tasks." });
    expect(toasts.add).not.toHaveBeenCalled();
    release();
    expect(toasts.add).toHaveBeenCalledTimes(1);
    // Released once only.
    release();
    expect(toasts.add).toHaveBeenCalledTimes(1);
  });
});

/** A stand-in for an open dialog: the right panel's sheet (data-right-panel) or another. */
function openDialog(rightPanel: boolean) {
  const dialog = {
    closest: (selector: string) =>
      selector.includes('[role="dialog"]') || (rightPanel && selector === "[data-right-panel]")
        ? dialog
        : null,
    matches: (selector: string) => rightPanel && selector.includes("[data-right-panel]"),
  };
  // A control inside it has focus.
  const button = { closest: (selector: string) => dialog.closest(selector) };
  vi.stubGlobal("document", { activeElement: button, querySelectorAll: () => [dialog] });
  return button;
}

describe("Mod+Z", () => {
  afterEach(() => vi.unstubAllGlobals());

  function press() {
    useUndoKey();
    const { keys, run, options } = hotkeys.at(-1)!;
    expect(keys).toBe("mod+z");
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;
    if (!options.ignoreEventWhen(event)) run(event);
    return event;
  }

  it("undoes the latest change in the task panel, also when the panel is a sheet", () => {
    const button = openDialog(true);
    const undo = vi.fn();
    startTaskChange(undo);
    const event = press();
    expect(undo).toHaveBeenCalledExactlyOnceWith("key", button);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("leaves the keyboard to any other open dialog", () => {
    openDialog(false);
    const undo = vi.fn();
    const change = startTaskChange(undo);
    const event = press();
    expect(undo).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    change.end();
  });
});
