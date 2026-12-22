import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pendingMessage, rowKey } from "~/data/optimistic";

import type { FileView } from "./file-urls";
import type { PostOptions, UploadForm } from "./upload";
import { UploadAbortedError } from "./upload";
import { createUploadQueue, type UploadDeps } from "./upload-store";
import { BEHIND_TEXT, waitingLabel, waitingStatus } from "./waiting-row";
import {
  createWaitingSends,
  failedSendText,
  phasesOf,
  sendKeyOf,
  type SendResult,
  sendTray,
  type WaitingPost,
  type WaitingSend,
} from "./waiting-sends";

vi.mock("~/components/avatar", () => ({ Avatar: () => null }));
vi.mock("~/components/message-text", () => ({ MessageText: () => null }));
vi.mock("~/data/queries", () => ({ useMe: () => ({ actor: "user:maya" }) }));

const BOX = "main/t/7";
const TARGET = { board: "main", channel: "eng", root: "7", task: false };

function view(id: string, name: string): FileView {
  return {
    id,
    name,
    type: "text/plain",
    size: 6,
    width: null,
    height: null,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: 1,
    placeholder: null,
    preview: "none",
    scan: "off",
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** An upload queue over a fake server and S3 that the test answers, and a store over it. */
function setup() {
  let ids = 0;
  const starts: { answer: ReturnType<typeof deferred> }[] = [];
  const discarded: string[] = [];
  const deps: UploadDeps = {
    start: () => {
      const answer = deferred();
      starts.push({ answer });
      return answer.promise as never;
    },
    post: (_form: UploadForm, _file: Blob, options: PostOptions) =>
      new Promise<void>((_done, fail) =>
        options.signal.addEventListener("abort", () => fail(new UploadAbortedError())),
      ),
    finish: async () => ({ file: view("x", "x") }),
    discard: async (list) => {
      discarded.push(...list);
    },
    prepare: async (file) => file,
    localUrl: () => null,
    revoke: () => {},
    readMedia: async () => ({}),
    remember: () => {},
    announce: () => {},
    newKey: () => `k${++ids}`,
    online: () => false,
  };
  const queue = createUploadQueue(deps);
  const said: string[] = [];
  const sends = createWaitingSends(queue, {
    now: () => Date.UTC(2026, 11, 20, 12),
    announce: (message) => said.push(message),
  });
  const posted: WaitingPost[] = [];
  const answers: ReturnType<typeof deferred<SendResult>>[] = [];
  const sender = (post: WaitingPost) => {
    posted.push(post);
    const answer = deferred<SendResult>();
    answers.push(answer);
    return answer.promise;
  };
  /** Attaches one file to the box; its upload start waits for the test. */
  const attach = (name: string) =>
    queue.attach(BOX, "main", {
      files: [new File(["abcdef"], name, { type: "text/plain" })],
      folders: [],
    });
  /** The upload start of the nth upload answers with a file that is already there. */
  const finish = (n: number, id: string, name: string) =>
    starts[n]!.answer.resolve({ id, state: "ready", file: view(id, name) });
  /** Sends what the box holds now. */
  const send = (key: string, text: string) =>
    sends.add({ key, composer: BOX, target: TARGET, title: "Fix the login bug", text });
  return { queue, sends, posted, answers, sender, attach, finish, send, starts, discarded, said };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("waiting sends", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 20, 12) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the box's chips and posts with its own key when the last file finishes", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("report.pdf");
    await flush();
    t.send("m1", "Here it is");
    // The box is free at once; the chips belong to the send.
    expect(t.queue.list(BOX)).toEqual([]);
    expect(t.queue.list(sendTray("m1")).map((item) => item.name)).toEqual(["report.pdf"]);
    expect(t.sends.phase("m1")).toBe("uploading");
    expect(t.posted).toEqual([]);
    t.finish(0, "att_1", "report.pdf");
    await flush();
    expect(t.posted).toEqual([
      { text: "Here it is", idempotencyKey: "m1", attachments: ["att_1"] },
    ]);
    // The row stays until the post settles, so it shows until the pending row does.
    expect(t.sends.phase("m1")).toBe("sending");
    t.answers[0]!.resolve({ ok: true });
    await flush();
    expect(t.sends.list(BOX)).toEqual([]);
    expect(t.said).toEqual(["Message sent"]);
  });

  it("tells its listeners when the post is refused, after the thread was closed", async () => {
    const t = setup();
    const told: { send: WaitingSend; error: unknown }[] = [];
    t.sends.onPostFailed((send, error) => told.push({ send, error }));
    t.sends.register(BOX, t.sender);
    t.attach("report.pdf");
    await flush();
    t.send("m1", "Here it is");
    t.finish(0, "att_1", "report.pdf");
    await flush();
    const refused = new BoardError({
      code: "message_not_found",
      message: "No message #7.",
      status: 404,
    });
    t.answers[0]!.resolve({ ok: false, error: refused });
    await flush();
    expect(told).toEqual([
      {
        send: expect.objectContaining({
          key: "m1",
          text: "Here it is",
          target: TARGET,
          title: "Fix the login bug",
          files: [expect.objectContaining({ fileId: "att_1", name: "report.pdf" })],
        }),
        error: refused,
      },
    ]);
    expect(t.sends.list(BOX)).toEqual([]);
    expect(t.said).toEqual(["Message not sent"]);
  });

  it("treats a sender that throws as a refused post", async () => {
    const t = setup();
    const told: unknown[] = [];
    t.sends.onPostFailed((_send, error) => told.push(error));
    t.sends.register(BOX, () => Promise.reject(new Error("offline")));
    t.send("m1", "Hi");
    await flush();
    expect(told).toEqual([new Error("offline")]);
    expect(t.sends.list(BOX)).toEqual([]);
  });

  it("keeps its record in step with its tray: file IDs, canceled files and failure", async () => {
    const t = setup();
    t.attach("a.txt");
    t.attach("b.txt");
    await flush();
    t.send("m1", "Two");
    expect(t.sends.find("m1")?.files.map((file) => file.fileId)).toEqual([undefined, undefined]);
    t.finish(0, "att_a", "a.txt");
    await flush();
    expect(t.sends.find("m1")).toMatchObject({
      status: "waiting",
      target: { channel: "eng" },
      files: [{ name: "a.txt", fileId: "att_a" }, { name: "b.txt" }],
    });
    t.starts[1]!.answer.reject(
      new BoardError({ code: "forbidden", message: "You can't post on Main.", status: 403 }),
    );
    await flush();
    expect(t.sends.find("m1")?.status).toBe("failed");
    expect(t.said).toContain("Not sent: b.txt failed to upload");
    // Canceling the failed file leaves only the finished one, and the send is waiting again.
    t.queue.remove(t.queue.list(sendTray("m1"))[1]!.localId);
    await flush();
    expect(t.sends.find("m1")).toMatchObject({
      status: "waiting",
      files: [{ name: "a.txt", fileId: "att_a" }],
    });
  });

  it("keeps the same React key through the waiting, pending and stored rows", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("a.txt");
    await flush();
    t.send("key-1", "Hi");
    t.finish(0, "att_1", "a.txt");
    await flush();
    const posted = t.posted[0]!;
    const me = { actor: "user:maya", principal: "user:maya" };
    const pending = pendingMessage(
      {
        board: "main",
        channel: "eng",
        re: "7",
        text: posted.text,
        idempotencyKey: posted.idempotencyKey,
      },
      me,
      0,
    );
    // The waiting row's key is the send's key; the pending row and the stored one (same
    // clientKey) keep it.
    expect(rowKey(pending)).toBe("key-1");
    expect(rowKey({ id: "42", clientKey: posted.idempotencyKey })).toBe("key-1");
  });

  it("sends from one box in order: a later send waits behind an earlier one", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("big.bin");
    await flush();
    t.send("m1", "First");
    t.send("m2", "Second, no files");
    expect(t.sends.phases(BOX)).toEqual(["uploading", "behind"]);
    expect(t.posted).toEqual([]);
    t.finish(0, "att_1", "big.bin");
    await flush();
    expect(t.posted.map((post) => post.idempotencyKey)).toEqual(["m1", "m2"]);
  });

  it("Send now posts a later send at once, ahead of the earlier one", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("big.bin");
    await flush();
    t.send("m1", "First");
    t.send("m2", "Second");
    t.sends.sendNow("m2");
    await flush();
    expect(t.posted.map((post) => post.idempotencyKey)).toEqual(["m2"]);
    t.finish(0, "att_1", "big.bin");
    await flush();
    expect(t.posted.map((post) => post.idempotencyKey)).toEqual(["m2", "m1"]);
  });

  it("knows a new send from the box must wait while an earlier one does", async () => {
    const t = setup();
    expect(t.sends.busy(BOX)).toBe(false);
    t.attach("big.bin");
    await flush();
    t.send("m1", "First");
    expect(t.sends.busy(BOX)).toBe(true);
    t.finish(0, "att_1", "big.bin");
    await flush();
    // Its files are done; with no sender yet it is due, which holds nothing up.
    expect(t.sends.phases(BOX)).toEqual(["due"]);
    expect(t.sends.busy(BOX)).toBe(false);
  });

  it("survives its thread closing: it waits for a sender and posts once one comes", async () => {
    const t = setup();
    const stop = t.sends.register(BOX, t.sender);
    t.attach("a.txt");
    await flush();
    t.send("m1", "Hi");
    // The board page goes away (another page with no board shell).
    stop();
    t.finish(0, "att_1", "a.txt");
    await flush();
    expect(t.posted).toEqual([]);
    expect(t.sends.phase("m1")).toBe("due");
    t.sends.register(BOX, t.sender);
    expect(t.posted.map((post) => post.idempotencyKey)).toEqual(["m1"]);
  });

  it("Cancel puts the files back in the box, still uploading, and posts nothing", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("report.pdf");
    await flush();
    const localId = t.queue.list(BOX)[0]!.localId;
    t.send("m1", "Here it is");
    const back = t.sends.takeBack("m1");
    expect(back?.text).toBe("Here it is");
    expect(t.sends.list(BOX)).toEqual([]);
    expect(t.queue.list(BOX)).toMatchObject([{ localId, composer: BOX, status: "uploading" }]);
    expect(t.discarded).toEqual([]);
    // The upload goes on in the box.
    t.finish(0, "att_1", "report.pdf");
    await flush();
    expect(t.queue.list(BOX)[0]).toMatchObject({ status: "ready", fileId: "att_1" });
    expect(t.posted).toEqual([]);
  });

  it("Edit on a failed send puts its files back in the box and posts nothing", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("dot.png");
    await flush();
    t.send("m1", "Fail then edit");
    t.starts[0]!.answer.reject(
      new BoardError({ code: "forbidden", message: "You can't post on Main.", status: 403 }),
    );
    await flush();
    expect(t.sends.phase("m1")).toBe("failed");
    const back = t.sends.takeBack("m1");
    await flush();
    expect(back?.text).toBe("Fail then edit");
    expect(t.sends.list(BOX)).toEqual([]);
    expect(t.queue.list(BOX)).toMatchObject([{ name: "dot.png", status: "failed" }]);
    expect(t.posted).toEqual([]);
  });

  it("a failed upload makes a failed send with Retry, Edit and Discard", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("report.pdf");
    t.attach("notes.txt");
    await flush();
    t.send("m1", "Two files");
    t.finish(1, "att_2", "notes.txt");
    t.starts[0]!.answer.reject(
      new BoardError({ code: "forbidden", message: "You can't post on Main.", status: 403 }),
    );
    await flush();
    expect(t.sends.phase("m1")).toBe("failed");
    const items = t.queue.list(sendTray("m1"));
    expect(waitingStatus("failed", items)).toBe("Not sent: report.pdf failed to upload");
    // It holds up no later send.
    t.send("m2", "Later");
    expect(t.posted.map((post) => post.idempotencyKey)).toEqual(["m2"]);
    // Retry uploads the failed file again, then sends.
    t.sends.retry("m1");
    await flush();
    expect(t.sends.phase("m1")).toBe("uploading");
    t.finish(2, "att_1", "report.pdf");
    await flush();
    expect(t.posted.at(-1)).toEqual({
      text: "Two files",
      idempotencyKey: "m1",
      attachments: ["att_1", "att_2"],
    });
  });

  it("Discard on a failed send discards its uploads and posts nothing", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("report.pdf");
    t.attach("notes.txt");
    await flush();
    t.send("m1", "Fail then discard");
    t.finish(1, "att_2", "notes.txt");
    t.starts[0]!.answer.reject(
      new BoardError({ code: "forbidden", message: "You can't post on Main.", status: 403 }),
    );
    await flush();
    t.sends.discard("m1");
    await flush();
    expect(t.sends.list(BOX)).toEqual([]);
    expect(t.queue.list(sendTray("m1"))).toEqual([]);
    expect(t.discarded).toEqual(["att_2"]);
    expect(t.posted).toEqual([]);
  });

  it("posts nothing when every file was canceled and there is no text", async () => {
    const t = setup();
    t.sends.register(BOX, t.sender);
    t.attach("a.txt");
    await flush();
    t.send("m1", "");
    t.queue.remove(t.queue.list(sendTray("m1"))[0]!.localId);
    await flush();
    expect(t.posted).toEqual([]);
    expect(t.sends.list(BOX)).toEqual([]);
  });
});

describe("what a waiting row says", () => {
  it("names its phase", () => {
    const flying = [
      { status: "uploading" as const, name: "a" },
      { status: "ready" as const, name: "b" },
    ];
    expect(waitingStatus("uploading", flying)).toBe("Uploading 1 file…");
    expect(waitingStatus("offline", flying)).toBe("Waiting for connection");
    expect(waitingStatus("behind", [])).toBe(BEHIND_TEXT);
    expect(BEHIND_TEXT).toBe("Waiting for the message above to upload");
    expect(waitingStatus("sending", [])).toBe("Sending…");
    expect(failedSendText([{ name: "a.png" }, { name: "b.pdf" }, { name: "c.log" }])).toBe(
      "Not sent: a.png, b.pdf and c.log failed to upload",
    );
  });

  it("reads as its text, or its file names", () => {
    const files = [{ localId: "l", name: "shot.png", type: "image/png", size: 1 }];
    expect(waitingLabel({ text: "Look", files }, "uploading")).toBe("Waiting to send: Look");
    expect(waitingLabel({ text: "", files }, "failed")).toBe("Not sent: shot.png");
  });

  it("orders phases: a failed send holds up nothing, Send now jumps the line", () => {
    const send = (key: string, sendNow = false) => ({
      key,
      composer: BOX,
      target: TARGET,
      title: "",
      text: "",
      files: [],
      createdAt: 0,
      status: "waiting" as const,
      sendNow,
    });
    const trays: Record<string, { status: "uploading" | "failed" | "ready" }[]> = {
      a: [{ status: "failed" }],
      b: [{ status: "uploading" }],
      c: [{ status: "ready" }],
      d: [],
    };
    expect(
      phasesOf([send("a"), send("b"), send("c"), send("d", true)], (key) => trays[key] ?? []),
    ).toEqual(["failed", "uploading", "behind", "due"]);
    expect(sendKeyOf(sendTray("abc"))).toBe("abc");
    expect(sendKeyOf(BOX)).toBeNull();
  });
});
