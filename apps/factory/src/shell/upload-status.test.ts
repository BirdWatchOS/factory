import { describe, expect, it, vi } from "vitest";

import type { UploadItem, UploadState } from "~/features/files/upload-store";
import type { WaitingSend } from "~/features/files/waiting-sends";

import { failureToast, leaveFileIds, newlyFailed, placeOf, statusLabel } from "./upload-status";

vi.mock("~/components/avatar", () => ({ Avatar: () => null }));
vi.mock("~/components/message-text", () => ({ MessageText: () => null }));
vi.mock("~/data/queries", () => ({ q: {}, useMe: () => ({ actor: "user:maya" }) }));

const send: WaitingSend = {
  key: "m1",
  composer: "main/t/7",
  target: { board: "main", root: "7", task: false },
  title: "Fix the login bug",
  text: "Here",
  files: [],
  createdAt: 0,
  status: "waiting",
  sendNow: false,
};
const sends = { find: (key: string) => (key === "m1" ? send : undefined) };
const titles = (board: string, root: string) =>
  board === "main" && root === "9" ? { title: "Release notes", task: true } : null;

function item(localId: string, composer: string, status: UploadItem["status"]): UploadItem {
  return {
    localId,
    composer,
    board: "main",
    name: `${localId}.pdf`,
    type: "application/pdf",
    size: 10,
    status,
    loaded: 0,
    startedAt: null,
    samples: [],
    error: null,
    fileId: `att_${localId}`,
    view: null,
    localUrl: null,
    width: null,
    height: null,
    durationMs: null,
    readyAt: null,
    carried: false,
    retryable: true,
  };
}

describe("where an upload goes", () => {
  it("names the thread, the dialog or the message", () => {
    expect(placeOf("send:m1", sends, titles)).toEqual({
      label: "Fix the login bug",
      opens: { kind: "thread", board: "main", root: "7", task: false },
    });
    expect(placeOf("main/t/9", sends, titles)).toEqual({
      label: "Release notes",
      opens: { kind: "thread", board: "main", root: "9", task: true },
    });
    expect(placeOf("main/t/12", sends, titles).label).toBe("Thread #12");
    expect(placeOf(`new-thread:${JSON.stringify(["main", "general"])}`, sends, titles)).toEqual({
      label: "New thread in #general",
      opens: { kind: "channel", board: "main", channel: "general" },
    });
    expect(placeOf('new-task:["main"]', sends, titles).opens).toEqual({ kind: "new-task" });
    expect(placeOf("edit:main/42", sends, titles).opens).toBeNull();
  });
});

describe("the failure toast", () => {
  it("shows only when the upload's thread is not open", () => {
    const failed = item("report", "send:m1", "failed");
    const place = placeOf(failed.composer, sends, titles);
    expect(failureToast(failed, null, place)).toEqual({
      title: "report.pdf failed to upload in Fix the login bug",
      opens: { kind: "thread", board: "main", root: "7", task: false },
    });
    expect(failureToast(failed, "12", place)).not.toBeNull();
    expect(failureToast(failed, "7", place)).toBeNull();
    // A dialog is in front of the person: no toast.
    const dialog = item("x", 'new-task:["main"]', "failed");
    expect(failureToast(dialog, null, placeOf(dialog.composer, sends, titles))).toBeNull();
  });

  it("is told only about uploads that just failed", () => {
    const before: UploadState = {
      lists: { "send:m1": [item("a", "send:m1", "uploading"), item("b", "send:m1", "failed")] },
      notices: {},
    };
    const after: UploadState = {
      lists: { "send:m1": [item("a", "send:m1", "failed"), item("b", "send:m1", "failed")] },
      notices: {},
    };
    expect(newlyFailed(after, before).map((each) => each.localId)).toEqual(["a"]);
    expect(newlyFailed(after, after)).toEqual([]);
  });
});

describe("the top bar's status", () => {
  it("says uploads first, then messages waiting", () => {
    expect(statusLabel(2, [send])).toBe("Uploading 2 files…");
    expect(statusLabel(0, [send])).toBe("1 message waiting to send");
    expect(statusLabel(0, [{ ...send, status: "sending" }])).toBeNull();
    expect(statusLabel(0, [])).toBeNull();
  });

  it("discards unfinished uploads and the files of unsent messages as the page goes", () => {
    const queue = {
      unfinishedFileIds: () => ["att_a"],
      list: (tray: string) =>
        tray === "send:m1" ? [item("a", tray, "uploading"), item("b", tray, "ready")] : [],
    };
    expect(leaveFileIds(queue, [send, { ...send, key: "m2", status: "sending" }])).toEqual([
      "att_a",
      "att_b",
    ]);
  });
});
