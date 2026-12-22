import { describe, expect, it, vi } from "vitest";

import type { UploadItem, UploadState } from "~/features/files/upload-store";
import type { WaitingSend } from "~/features/files/waiting-sends";

import { BoardError } from "@birdwatch/factory-backend/lib/errors";

import {
  boardOfPath,
  failureToast,
  leaveFileIds,
  nearestControl,
  newlyFailed,
  placeOf,
  postFailureToast,
  topBarStatus,
} from "./upload-status";

vi.mock("~/components/avatar", () => ({ Avatar: () => null }));
vi.mock("~/components/message-text", () => ({ MessageText: () => null }));
vi.mock("~/data/queries", () => ({ q: {}, useMe: () => ({ actor: "user:maya" }) }));

const send: WaitingSend = {
  key: "m1",
  composer: "main/t/7",
  target: { board: "main", channel: "eng", root: "7", task: false },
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
    expect(failureToast(failed, { board: "main", root: "12" }, place)).not.toBeNull();
    expect(failureToast(failed, { board: "main", root: "7" }, place)).toBeNull();
    // Thread 7 of another board is open: this one is out of sight.
    expect(failureToast(failed, { board: "load", root: "7" }, place)).not.toBeNull();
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

describe("a waiting send's refused post", () => {
  const offline = new Error("Failed to fetch");
  const gone = new BoardError({
    code: "message_not_found",
    message: "No message #7.",
    status: 404,
  });
  const shut = new BoardError({ code: "forbidden", message: "You can't post.", status: 403 });

  it("toasts with Open when its thread is not open, on its own board", () => {
    const opens = { kind: "thread", board: "main", root: "7", task: false };
    expect(postFailureToast(send, offline, null)).toEqual({
      title: "Message not sent in Fix the login bug",
      action: "open",
      opens,
    });
    expect(postFailureToast(send, offline, { board: "load", root: "7" })).toMatchObject({ opens });
    // Its failed row shows in the open thread.
    expect(postFailureToast(send, offline, { board: "main", root: "7" })).toBeNull();
  });

  it("offers the text when the thread is gone or closed to the person", () => {
    expect(postFailureToast(send, gone, null)).toEqual({
      title: "Message not sent in Fix the login bug",
      description: "It was deleted, or you can't see it any more.",
      action: "copy",
      text: "Here",
    });
    expect(postFailureToast(send, shut, null)).toMatchObject({
      description: "You can't post there any more.",
      action: "copy",
    });
    expect(postFailureToast({ ...send, text: " " }, shut, null)).toMatchObject({ action: null });
  });

  it("knows a page's board from its address", () => {
    expect(boardOfPath("/board/main/c/eng")).toBe("main");
    expect(boardOfPath("/board/load%20test")).toBe("load test");
    expect(boardOfPath("/settings/account")).toBeNull();
  });
});

describe("the top bar's status", () => {
  it("says uploads first, then messages waiting, then messages not sent", () => {
    expect(topBarStatus(2, [send])).toEqual({
      label: "Uploading 2 files…",
      count: 2,
      failed: false,
    });
    expect(topBarStatus(0, [send])).toEqual({
      label: "1 message waiting to send",
      count: 1,
      failed: false,
    });
    expect(topBarStatus(0, [{ ...send, status: "failed" }])).toEqual({
      label: "1 message not sent",
      count: 1,
      failed: true,
    });
    expect(
      topBarStatus(0, [
        { ...send, status: "failed" },
        { ...send, status: "failed" },
      ]),
    ).toMatchObject({ label: "2 messages not sent", count: 2 });
    expect(topBarStatus(0, [{ ...send, status: "sending" }])).toBeNull();
    expect(topBarStatus(0, [])).toBeNull();
  });

  it("hands focus to the next header control when the button goes, else the one before", () => {
    expect(nearestControl(["title"], ["new thread", "search"])).toBe("new thread");
    expect(nearestControl(["back", "title"], [])).toBe("title");
    expect(nearestControl([], [])).toBeNull();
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
