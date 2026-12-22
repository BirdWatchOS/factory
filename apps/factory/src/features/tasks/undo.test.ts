import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
vi.mock("@birdwatch/factory-ui/src/components/toast", () => ({ toastManager: toasts }));

import {
  createUndo,
  holdUndoNotices,
  showUndoNotice,
  UNDO_NOTICE_ID_PREFIX,
  type UndoOutcome,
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
});

describe("an Undo's notice", () => {
  const open = new Map<string, { onClose?: () => void }>();
  const shown = () => [...open.entries()].map(([id, options]) => ({ id, ...options }));

  beforeEach(() => {
    for (const id of open.keys()) toasts.close(id);
    toasts.add.mockReset();
    toasts.add.mockImplementation((options: { id: string; onClose?: () => void }) => {
      open.set(options.id, options);
      return options.id;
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
