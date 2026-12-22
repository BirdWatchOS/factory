import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("@birdwatch/factory-ui/src/components/toast", () => ({ toastManager: toasts }));

import { createUndo, showUndoNotice, UNDO_NOTICE_ID, type UndoNotice } from "./undo";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("an Undo", () => {
  it("waits for the save, then runs once however often it is pressed", async () => {
    let save!: (value: string) => void;
    const saved = new Promise<string>((resolve) => (save = resolve));
    const undo = vi.fn(async (value: string): Promise<UndoNotice> => ({
      type: "success",
      title: `undid ${value}`,
    }));
    const notify = vi.fn();
    const one = createUndo(saved, undo, notify);
    expect(one.started()).toBe(false);
    void one.run();
    void one.run();
    expect(one.started()).toBe(true);
    await flush();
    expect(undo).not.toHaveBeenCalled();
    save("the change");
    await one.run();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledExactlyOnceWith({ type: "success", title: "undid the change" });
  });

  it("does nothing when the change was not saved", async () => {
    const undo = vi.fn(async () => null);
    const notify = vi.fn();
    await createUndo(Promise.reject(new Error("offline")), undo, notify).run();
    expect(undo).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("says so when the Undo itself fails", async () => {
    const notify = vi.fn();
    const failed = new BoardError({ code: "forbidden", message: "You can't.", status: 403 });
    await createUndo(
      Promise.resolve(1),
      async () => {
        throw failed;
      },
      notify,
    ).run();
    expect(notify).toHaveBeenCalledWith({ type: "error", title: "Couldn't undo: You can't." });
  });

  it("shows every result in one notice, which the next replaces", () => {
    showUndoNotice({ type: "success", title: "Undone for 2 tasks." });
    showUndoNotice({ type: "success", title: "Undone for 2 tasks." });
    expect(toasts.add.mock.calls.map(([options]) => options.id)).toEqual([
      UNDO_NOTICE_ID,
      UNDO_NOTICE_ID,
    ]);
  });
});
