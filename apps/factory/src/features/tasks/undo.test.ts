import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@birdwatch/factory-ui/src/components/toast", async () => {
  const { fakeToasts } = await import("./fake-toasts");
  return { toastManager: fakeToasts.manager, frontToastId: fakeToasts.frontId };
});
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

import { noteBoardChange } from "~/data/board-change";

import { fakeToasts } from "./fake-toasts";
import {
  CHANGE_NOTICE_ID_PREFIX,
  createUndo,
  endTaskChange,
  leaveUndoPage,
  type PendingNotice,
  runLatestUndo,
  showUndoNotice,
  startTaskChange,
  UNDO_KEY_MS,
  UNDO_NOTICE_MIN_MS,
  type UndoOutcome,
  useUndoKey,
} from "./undo";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Notices that show nothing, so a test reads only what the Undo itself did. */
function silentNotices(notify = vi.fn()) {
  const pending = (): PendingNotice => ({ shown: async () => {}, close: () => {} });
  return { pending, notify };
}

beforeEach(() => {
  // An earlier test's change ends, without its Undo: Mod+Z has nothing to undo.
  endTaskChange();
  fakeToasts.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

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
    const one = createUndo(saved, undo, { show, notices: silentNotices(notify) });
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
      notices: silentNotices(notify),
    }).run();
    expect(undo).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    // The save's own failure put the earlier values back.
    expect(end).toHaveBeenCalledWith(true);
  });

  it("closes the waiting notice at once when the change was not saved", async () => {
    vi.useFakeTimers();
    let fail!: (error: Error) => void;
    const saved = new Promise<number>((_resolve, reject) => (fail = reject));
    const running = createUndo(saved, async () => ({ notice: null, keep: true }), {
      pending: "Undoing the change to #12…",
    }).run();
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #12…"]);
    fail(new Error("offline"));
    // No wait: there is nothing to read in "Undoing…" once the save failed.
    await vi.advanceTimersByTimeAsync(0);
    await running;
    expect(fakeToasts.titles()).toEqual([]);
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
      { show: () => end, notices: silentNotices(notify) },
    ).run();
    expect(notify).toHaveBeenCalledWith({ type: "error", title: "Couldn't undo: You can't." });
    expect(end).toHaveBeenCalledWith(false);
  });

  it("says it is on its way at once, then shows its result in the same toast", async () => {
    vi.useFakeTimers();
    let save!: (value: number) => void;
    const saved = new Promise<number>((resolve) => (save = resolve));
    const running = createUndo(
      saved,
      async () => ({
        notice: { type: "success", title: "Undid the change to #12." },
        keep: true,
      }),
      { pending: "Undoing the change to #12…" },
    ).run();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS * 2);
    save(1);
    await running;
    const [waiting, result] = fakeToasts.shown;
    expect(waiting).toMatchObject({ type: "loading", title: "Undoing the change to #12…" });
    expect(result).toMatchObject({ type: "success", title: "Undid the change to #12." });
    // In place: one toast, never closed and opened again.
    expect(result!.id).toBe(waiting!.id);
    expect(waiting!.id.startsWith(CHANGE_NOTICE_ID_PREFIX)).toBe(true);
    expect(fakeToasts.manager.close).not.toHaveBeenCalled();
  });

  it("never flashes the waiting notice when the Undo is quick", async () => {
    vi.useFakeTimers();
    const end = vi.fn();
    const running = createUndo(
      Promise.resolve(1),
      async () => ({
        notice: { type: "success", title: "Undid the change to #12." },
        keep: true,
      }),
      { pending: "Undoing the change to #12…", show: () => end },
    ).run();
    await vi.advanceTimersByTimeAsync(0);
    // The page shows the outcome at once; the notice keeps "Undoing…" up long enough to read.
    expect(end).toHaveBeenCalledWith(true);
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #12…"]);
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS - 1);
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #12…"]);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(fakeToasts.titles()).toEqual(["Undid the change to #12."]);
  });
});

describe("the change notice", () => {
  /** A change to #163 whose Undo answers `outcome` when `answer` is called. */
  function slowUndoneChange(
    title = "Moved #163 to In Review",
    outcome: UndoOutcome = {
      notice: { type: "success", title: "Undid the change to #163." },
      keep: true,
    },
  ) {
    let answer!: () => void;
    const sent = new Promise<void>((resolve) => (answer = resolve));
    const change = startTaskChange(() => void undo.run());
    const undo = createUndo(
      Promise.resolve("saved"),
      async (): Promise<UndoOutcome> => {
        await sent;
        return outcome;
      },
      { pending: "Undoing the change to #163…", notices: change },
    );
    change.show({ type: "success", title });
    return { answer, change };
  }

  it("changes in place: the change, then Undoing…, then what the Undo did", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    expect(fakeToasts.titles()).toEqual(["Moved #163 to In Review"]);
    // Mod+Z: "Undoing…" takes the change's words at once, and its Undo button goes.
    expect(runLatestUndo()).toBe(true);
    expect(fakeToasts.list()).toMatchObject([
      { type: "loading", title: "Undoing the change to #163…", actionProps: undefined },
    ]);
    answer();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    expect(fakeToasts.titles()).toEqual(["Undid the change to #163."]);
    // One toast all along.
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(1);
    expect(fakeToasts.manager.close).not.toHaveBeenCalled();
  });

  it("keeps Undoing… readable for a moment when the Undo answers at once", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    answer();
    runLatestUndo();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS - 1);
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #163…"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakeToasts.titles()).toEqual(["Undid the change to #163."]);
  });

  it("is taken over in place by a newer change, whose Undo replaces the older one", () => {
    const older = vi.fn();
    startTaskChange(older).show({ type: "success", title: "Moved #12 to Done" });
    const olderButton = fakeToasts.list()[0]!.actionProps!;
    const newer = vi.fn();
    startTaskChange(newer).show({ type: "success", title: "Moved #13 to Done" });
    // The same toast, with the newer words and Undo: no moment without a notice.
    expect(fakeToasts.list()).toMatchObject([{ title: "Moved #13 to Done" }]);
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(1);
    expect(fakeToasts.manager.close).not.toHaveBeenCalled();
    // The older Undo button, if a press still reaches it, does nothing.
    olderButton.onClick!(undefined as never);
    expect(older).not.toHaveBeenCalled();
    fakeToasts.press();
    expect(newer).toHaveBeenCalledOnce();
  });

  it("opens Undoing… in front when another toast opened in front of the notice", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    // Copy link's toast opens in front: the stack hides the notice's words behind it.
    fakeToasts.manager.add({ type: "success", title: "Copied", timeout: 2000 });
    expect(runLatestUndo()).toBe(true);
    // "Undoing…" opens in front, as the hidden notice goes.
    expect(fakeToasts.titles()).toEqual(["Copied", "Undoing the change to #163…"]);
    expect(fakeToasts.front()).toMatchObject({ type: "loading", actionProps: undefined });
    answer();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    // In front now, the result takes its words in place.
    expect(fakeToasts.front()?.title).toBe("Undid the change to #163.");
    expect(fakeToasts.titles()).toEqual(["Copied", "Undid the change to #163."]);
  });

  it("shows a newer change's Undo in front when an older change's failure opened there", () => {
    const older = startTaskChange(() => {});
    older.show({ type: "success", title: "Moved 3 tasks to Done" });
    const newer = vi.fn();
    const newerChange = startTaskChange(newer);
    newerChange.show({ type: "success", title: "Set the priority of #162 to High" });
    const retry = vi.fn();
    older.fail({
      type: "error",
      title: "Nothing changed: #12: offline.",
      action: { children: "Retry", onClick: retry },
    });
    // The failure opens a toast of its own, in front of the newer notice.
    expect(fakeToasts.front()?.title).toBe("Nothing changed: #12: offline.");
    // The newer change's words open in front again when they change.
    newerChange.show({ type: "info", title: "Set the priority of 1 of 2 tasks to High" });
    expect(fakeToasts.front()?.title).toBe("Set the priority of 1 of 2 tasks to High");
    fakeToasts.press();
    expect(newer).toHaveBeenCalledOnce();
  });

  it("closes an older change's failure when its Retry is pressed", () => {
    const older = startTaskChange(() => {});
    older.show({ type: "success", title: "Moved 3 tasks to Done" });
    startTaskChange(() => {}).show({ type: "success", title: "Set the priority of #162 to High" });
    const retry = vi.fn();
    older.fail({
      type: "error",
      title: "Nothing changed: #12: offline.",
      action: { children: "Retry", onClick: retry },
    });
    fakeToasts.press();
    expect(retry).toHaveBeenCalledOnce();
    // Base UI's toast button leaves its toast open: the failure closes itself.
    expect(fakeToasts.titles()).toEqual(["Set the priority of #162 to High"]);
  });

  it("opens a newer change with the same words as a new toast, so it is heard", () => {
    const older = vi.fn();
    startTaskChange(older).show({ type: "success", title: "Moved 3 tasks to Backlog" });
    const newer = vi.fn();
    startTaskChange(newer).show({ type: "success", title: "Moved 3 tasks to Backlog" });
    // The live region announces only a text that changes: an update in place with the same
    // words says nothing, so the newer notice opens as a toast of its own as the older one goes.
    expect(fakeToasts.titles()).toEqual(["Moved 3 tasks to Backlog"]);
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(2);
    expect(fakeToasts.front()?.actionProps?.children).toBe("Undo");
    // The older toast's close ends nothing: Mod+Z undoes the newer change.
    expect(runLatestUndo()).toBe(true);
    expect(newer).toHaveBeenCalledOnce();
    expect(older).not.toHaveBeenCalled();
  });

  it("starts its time again when a newer change takes it over", () => {
    startTaskChange(() => {}).show({ type: "success", title: "Moved #12 to Done" });
    startTaskChange(() => {}).show({ type: "success", title: "Moved #13 to Done" });
    const [, update] = fakeToasts.manager.update.mock.calls.at(-1)!;
    expect(update.timeout).toBe(5000);
  });

  it("keeps a refusal: a newer change opens a toast of its own in front of it", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange("Moved #163 to In Review", {
      notice: { type: "info", title: "Maya changed #163 since; not undone." },
      keep: false,
    });
    runLatestUndo();
    answer();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    startTaskChange(() => {}).show({ type: "success", title: "Moved #12 to Done" });
    expect(fakeToasts.titles()).toEqual([
      "Maya changed #163 since; not undone.",
      "Moved #12 to Done",
    ]);
  });

  it("gives Undoing… up to a newer change; the result waits until that notice closes", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    runLatestUndo();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    const newer = startTaskChange(() => {});
    newer.show({ type: "success", title: "Set the priority of #162 to High" });
    // The result would take the newer notice's Undo button away.
    expect(fakeToasts.titles()).toEqual(["Set the priority of #162 to High"]);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(fakeToasts.titles()).toEqual(["Set the priority of #162 to High"]);
    newer.end();
    expect(fakeToasts.titles()).toEqual(["Undid the change to #163."]);
  });

  it("says why a change failed in its place, and Mod+Z then has nothing to undo", () => {
    const change = startTaskChange(() => {});
    change.show({ type: "success", title: "Moved #12 to Done" });
    change.fail({ type: "error", title: "You can't change #12." });
    expect(fakeToasts.list()).toMatchObject([
      { type: "error", title: "You can't change #12.", actionProps: undefined },
    ]);
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(1);
    expect(runLatestUndo()).toBe(false);
  });

  it("lets a failure's Retry put the retried change in its place", () => {
    const change = startTaskChange(() => {});
    change.show({ type: "success", title: "Moved 2 tasks to Done" });
    change.fail({
      type: "error",
      title: "Nothing changed: #12: offline.",
      action: {
        children: "Retry",
        onClick: () =>
          startTaskChange(() => {}).show({ type: "success", title: "Moved 2 tasks to Done" }),
      },
    });
    fakeToasts.press();
    expect(fakeToasts.titles()).toEqual(["Moved 2 tasks to Done"]);
    expect(new Set(fakeToasts.shown.map((each) => each.id)).size).toBe(1);
  });

  it("still undoes on a press as it fades out, in a notice of its own", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    const toast = fakeToasts.list()[0]!;
    // Its time ran out: the button still works while it fades out.
    fakeToasts.manager.close(toast.id);
    toast.actionProps!.onClick!(undefined as never);
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #163…"]);
    // The Undo ran: Mod+Z has nothing left to undo.
    expect(runLatestUndo()).toBe(false);
    answer();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    expect(fakeToasts.titles()).toEqual(["Undid the change to #163."]);
  });

  it("keeps Mod+Z after the notice closed, for a minute, and shows the notice again", async () => {
    vi.useFakeTimers();
    const { answer } = slowUndoneChange();
    fakeToasts.manager.close(fakeToasts.list()[0]!.id);
    expect(fakeToasts.titles()).toEqual([]);
    await vi.advanceTimersByTimeAsync(UNDO_KEY_MS - 1000);
    expect(runLatestUndo()).toBe(true);
    expect(fakeToasts.titles()).toEqual(["Undoing the change to #163…"]);
    expect(runLatestUndo()).toBe(false);
    answer();
    await vi.advanceTimersByTimeAsync(UNDO_NOTICE_MIN_MS);
    expect(fakeToasts.titles()).toEqual(["Undid the change to #163."]);
  });

  it("ends Mod+Z a minute after the change once its notice has closed", async () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    const change = startTaskChange(undo);
    change.show({ type: "success", title: "Moved #12 to Done" });
    // The notice still shows when the minute is up (the pointer rests on it): Mod+Z works until
    // it closes.
    await vi.advanceTimersByTimeAsync(UNDO_KEY_MS);
    fakeToasts.manager.close(fakeToasts.list()[0]!.id);
    expect(runLatestUndo()).toBe(false);
    startTaskChange(undo).show({ type: "success", title: "Moved #13 to Done" });
    fakeToasts.manager.close(fakeToasts.list()[0]!.id);
    await vi.advanceTimersByTimeAsync(UNDO_KEY_MS);
    expect(runLatestUndo()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });

  it("ends Mod+Z when the person leaves the page, once the notice has closed", () => {
    const undo = vi.fn();
    startTaskChange(undo).show({ type: "success", title: "Moved #12 to Done" });
    // While the notice shows, its Undo still means this change.
    leaveUndoPage();
    fakeToasts.manager.close(fakeToasts.list()[0]!.id);
    expect(runLatestUndo()).toBe(false);
    startTaskChange(undo).show({ type: "success", title: "Moved #13 to Done" });
    fakeToasts.manager.close(fakeToasts.list()[0]!.id);
    leaveUndoPage();
    expect(runLatestUndo()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });

  it("closes when a change without an Undo is made", () => {
    startTaskChange(() => {}).show({ type: "success", title: "Moved #12 to Done" });
    endTaskChange();
    expect(fakeToasts.titles()).toEqual([]);
    expect(runLatestUndo()).toBe(false);
  });

  it("ends Mod+Z when any other change is made, also after the notice closed", () => {
    const undo = vi.fn();
    startTaskChange(undo).show({ type: "success", title: "Moved #12 to Done" });
    fakeToasts.manager.close(fakeToasts.list()[0]!.id);
    // A blocker, a new task, a description edit, a post: each notes a board change.
    noteBoardChange();
    expect(runLatestUndo()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });

  it("holds an Undo result shown on its own until it closes", () => {
    const change = startTaskChange(() => {});
    change.show({ type: "success", title: "Moved #12 to Done" });
    showUndoNotice({ type: "success", title: "Undid the change to 2 tasks." });
    expect(fakeToasts.titles()).toEqual(["Moved #12 to Done"]);
    change.end();
    expect(fakeToasts.titles()).toEqual(["Undid the change to 2 tasks."]);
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
