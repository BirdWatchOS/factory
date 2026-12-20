import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chipStatus, removeLabel, tileStatus } from "./attachment-tray";
import { filesChange, removeFilesQuestion } from "./edit-files";
import type { FileView } from "./file-urls";
import {
  backoffMs,
  progressText,
  timeLeftText,
  UploadAbortedError,
  UploadNetworkError,
  type PostOptions,
  type UploadForm,
} from "./upload";
import {
  createUploadAnnouncer,
  createUploadQueue,
  failedUploadText,
  sendRule,
  type UploadDeps,
  type UploadItem,
  uploadingLabel,
} from "./upload-store";

vi.mock("~/data/queries", () => ({ useMe: () => ({ actor: "user:maya" }) }));

const ME = "main/t/7";

function view(id: string, name: string, size: number): FileView {
  return {
    id,
    name,
    type: "text/plain",
    size,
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

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/**
 * A fake server and S3: every start, post and finish waits until the test answers it. The
 * browser says it is offline unless `online` is set, so a network error is a lost connection.
 */
function setup({ online = false }: { online?: boolean } = {}) {
  let ids = 0;
  const starts: {
    args: { name: string; idempotencyKey?: string };
    answer: ReturnType<typeof deferred>;
  }[] = [];
  const posts: {
    form: UploadForm;
    options: PostOptions;
    answer: ReturnType<typeof deferred<void>>;
  }[] = [];
  const finishes: { id: string; answer: ReturnType<typeof deferred<{ file: FileView }>> }[] = [];
  const discarded: string[] = [];
  const said: string[] = [];
  const deps: UploadDeps = {
    start: (args) => {
      const answer = deferred();
      starts.push({ args, answer });
      return answer.promise as never;
    },
    post: (form, _file, options) => {
      const answer = deferred<void>();
      posts.push({ form, options, answer });
      options.signal.addEventListener("abort", () => answer.reject(new UploadAbortedError()));
      return answer.promise;
    },
    finish: (id) => {
      const answer = deferred<{ file: FileView }>();
      finishes.push({ id, answer });
      return answer.promise;
    },
    discard: async (list) => {
      discarded.push(...list);
    },
    prepare: async (file) => file,
    localUrl: () => null,
    revoke: () => {},
    readMedia: async () => ({}),
    remember: () => {},
    announce: (message) => said.push(message),
    newKey: () => `k${++ids}`,
    online: () => online,
  };
  const queue = createUploadQueue(deps);
  const pending = (id: string, expiresAt = Date.now() + 600_000) => ({
    id,
    state: "pending",
    url: "https://files.test/upload",
    fields: { key: `incoming/${id}` },
    expiresAt,
  });
  return { queue, starts, posts, finishes, discarded, said, pending };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const files = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => new File([`file ${i}`], `f${i}.txt`, { type: "text/plain" }),
  );

const statuses = (items: UploadItem[]) => items.map((item) => item.status);

describe("the upload queue", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 20, 12) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs 3 at a time and calls the upload start only at an upload's turn", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(5), folders: [] });
    await flush();
    expect(t.starts.map((s) => s.args.name)).toEqual(["f0.txt", "f1.txt", "f2.txt"]);
    expect(statuses(t.queue.list(ME))).toEqual([
      "uploading",
      "uploading",
      "uploading",
      "waiting",
      "waiting",
    ]);
    // The first finishes all three steps; the fourth starts.
    t.starts[0]!.answer.resolve(t.pending("att_0"));
    await flush();
    t.posts[0]!.answer.resolve();
    await flush();
    expect(t.finishes[0]!.id).toBe("att_0");
    t.finishes[0]!.answer.resolve({ file: view("att_0", "f0.txt", 6) });
    await flush();
    expect(t.queue.list(ME)[0]).toMatchObject({ status: "ready", fileId: "att_0" });
    expect(t.starts.map((s) => s.args.name)).toEqual(["f0.txt", "f1.txt", "f2.txt", "f3.txt"]);
  });

  it("waits instead of failing when the live-forms cap answers 429", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.reject(
      new BoardError({
        code: "rate_limited",
        message: "You have 20 uploads in progress. Wait for them to finish.",
        status: 429,
        retryAfter: 30,
      }),
    );
    await flush();
    expect(t.queue.list(ME)[0]).toMatchObject({ status: "waiting", error: null });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(t.starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.starts).toHaveLength(2);
    // The same key, so the server can't count it twice.
    expect(t.starts[1]!.args.idempotencyKey).toBe(t.starts[0]!.args.idempotencyKey);
  });

  it("fails with the server's words for the hourly cap", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.reject(
      new BoardError({
        code: "rate_limited",
        message: "You started 300 uploads in the last hour. Try again in 12 minutes.",
        status: 429,
        retryAfter: 700,
      }),
    );
    await flush();
    expect(t.queue.list(ME)[0]).toMatchObject({
      status: "failed",
      error: "You started 300 uploads in the last hour. Try again in 12 minutes.",
    });
    expect(t.said).toContain("f0.txt failed to upload");
  });

  it("cancel aborts the upload and discards its file; a start that answers later is discarded too", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(2), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0"));
    await flush();
    const [first, second] = t.queue.list(ME);
    t.queue.remove(first!.localId);
    await flush();
    expect(t.discarded).toEqual(["att_0"]);
    expect(t.queue.list(ME).map((item) => item.name)).toEqual(["f1.txt"]);
    // The second is canceled before its start answers.
    t.queue.remove(second!.localId);
    t.starts[1]!.answer.resolve(t.pending("att_1"));
    await flush();
    expect(t.discarded).toEqual(["att_0", "att_1"]);
    expect(t.queue.list(ME)).toEqual([]);
  });

  it("waits for the connection with a back-off, and goes at once when it comes back", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0"));
    await flush();
    t.posts[0]!.answer.reject(new UploadNetworkError());
    await flush();
    expect(t.queue.list(ME)[0]!.status).toBe("offline");
    expect(chipStatus(t.queue.list(ME)[0]!, Date.now())).toBe("Waiting for connection");
    await vi.advanceTimersByTimeAsync(2_000);
    // The second try starts from byte 0, with the same form (it is far from its end).
    expect(t.posts).toHaveLength(2);
    expect(t.starts).toHaveLength(1);
    t.posts[1]!.answer.reject(new UploadNetworkError());
    await flush();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(t.posts).toHaveLength(2);
    // The browser's online event.
    t.queue.wake();
    await flush();
    expect(t.posts).toHaveLength(3);
  });

  it("asks for a fresh form before a try when the form is within a minute of its end", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0", Date.now() + 90_000));
    await flush();
    t.posts[0]!.answer.reject(new UploadNetworkError());
    await flush();
    // The try after 2 s still uses the form: it has 88 s left.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.posts).toHaveLength(2);
    expect(t.starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(38_000);
    t.posts[1]!.answer.reject(new UploadNetworkError());
    await flush();
    // The next one, with 50 s left, asks for a new form first.
    t.queue.wake();
    await flush();
    expect(t.starts).toHaveLength(2);
    expect(t.starts[1]!.args.idempotencyKey).toBe(t.starts[0]!.args.idempotencyKey);
  });

  it("fails after 10 minutes without progress", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0", Date.now() + 3_000_000));
    await flush();
    for (let i = 0; i < 20; i++) {
      t.posts.at(-1)!.answer.reject(new UploadNetworkError());
      await flush();
      if (t.queue.list(ME)[0]!.status === "failed") break;
      await vi.advanceTimersByTimeAsync(120_000);
    }
    expect(t.queue.list(ME)[0]).toMatchObject({
      status: "failed",
      error: "The connection was lost for 10 minutes. Retry.",
    });
  });

  it("stops a post that sends nothing for 45 s and waits for the connection", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0", Date.now() + 3_000_000));
    await flush();
    // Some bytes go, then the connection hangs without an error.
    t.posts[0]!.options.onProgress(3);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(t.queue.list(ME)[0]!.status).toBe("uploading");
    await vi.advanceTimersByTimeAsync(6_000);
    expect(t.posts[0]!.options.signal.aborted).toBe(true);
    expect(t.queue.list(ME)[0]!.status).toBe("offline");
    expect(chipStatus(t.queue.list(ME)[0]!, Date.now())).toBe("Waiting for connection");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.posts).toHaveLength(2);
  });

  it("starts a hung post again at once when the browser comes back online", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0", Date.now() + 3_000_000));
    await flush();
    await vi.advanceTimersByTimeAsync(2_000);
    // A post that sent bytes a moment ago is left alone.
    t.posts[0]!.options.onProgress(3);
    t.queue.wake();
    await flush();
    expect(t.posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(6_000);
    t.queue.wake();
    await flush();
    expect(t.posts[0]!.options.signal.aborted).toBe(true);
    expect(t.posts).toHaveLength(2);
    expect(t.queue.list(ME)[0]!.status).toBe("uploading");
  });

  it("fails, not waits, when tries fail before a byte is sent while the browser is online", async () => {
    const t = setup({ online: true });
    // Waits out the back-off until the next try posts.
    const nextTry = async () => {
      const count = t.posts.length;
      for (let i = 0; i < 200 && t.posts.length === count; i++) {
        await vi.advanceTimersByTimeAsync(1_000);
      }
    };
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.resolve(t.pending("att_0", Date.now() + 3_000_000));
    await flush();
    for (let i = 0; i < 3; i++) {
      t.posts.at(-1)!.answer.reject(new UploadNetworkError());
      await flush();
      expect(t.queue.list(ME)[0]!.status).toBe("offline");
      await nextTry();
    }
    // A try that got bytes through is a lost connection, and starts the count again.
    t.posts.at(-1)!.options.onProgress(3);
    t.posts.at(-1)!.answer.reject(new UploadNetworkError());
    await flush();
    for (let i = 0; i < 3; i++) {
      await nextTry();
      t.posts.at(-1)!.answer.reject(new UploadNetworkError());
      await flush();
      expect(t.queue.list(ME)[0]!.status).toBe("offline");
    }
    await nextTry();
    t.posts.at(-1)!.answer.reject(new UploadNetworkError());
    await flush();
    expect(t.queue.list(ME)[0]).toMatchObject({ status: "failed", error: "Upload failed. Retry." });
  });

  it("counts the 10 minutes from an upload's turn, not from when it was added", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(4), folders: [] });
    await flush();
    // The first three take 11 minutes; the fourth waits in the line meanwhile.
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    for (let i = 0; i < 3; i++)
      t.starts[i]!.answer.resolve({
        id: `att_${i}`,
        state: "ready",
        file: view(`att_${i}`, `f${i}.txt`, 6),
      });
    await flush();
    expect(t.starts).toHaveLength(4);
    t.starts[3]!.answer.reject(new UploadNetworkError());
    await flush();
    expect(t.queue.list(ME)[3]!.status).toBe("offline");
  });

  it("tells a waiting send once when its tray settles, even after canceling its only file", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    const results: string[] = [];
    t.queue.whenSettled(ME, (result) => results.push(result));
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toEqual([]);
    t.queue.remove(t.queue.list(ME)[0]!.localId);
    expect(results).toEqual(["ready"]);
    // A later upload in the same tray changes nothing: the wait is over.
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.queue.remove(t.queue.list(ME)[0]!.localId);
    expect(results).toEqual(["ready"]);
    // A failure ends it too, and a send that takes the files inside `done` is told only once.
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.queue.whenSettled(ME, (result) => {
      results.push(result);
      t.queue.clear(ME);
    });
    t.starts
      .at(-1)!
      .answer.reject(
        new BoardError({ code: "forbidden", message: "You can't post on Main.", status: 403 }),
      );
    await flush();
    expect(results).toEqual(["ready", "failed"]);
  });

  it("retries a failed upload", async () => {
    const t = setup();
    t.queue.attach(ME, "main", { files: files(1), folders: [] });
    await flush();
    t.starts[0]!.answer.reject(
      new BoardError({ code: "forbidden", message: "You can't post on Main.", status: 403 }),
    );
    await flush();
    const failed = t.queue.list(ME)[0]!;
    expect(failed.status).toBe("failed");
    t.queue.retry(failed.localId);
    await flush();
    expect(t.starts).toHaveLength(2);
    expect(t.queue.list(ME)[0]!.status).toBe("uploading");
  });

  it("refuses what the server would refuse before any request, with one notice", async () => {
    const t = setup();
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: 101 * 1024 * 1024 });
    t.queue.attach(ME, "main", { files: [...files(10), big, ...files(1)], folders: [] });
    await flush();
    expect(t.queue.list(ME)).toHaveLength(10);
    expect(t.queue.getState().notices[ME]).toEqual([
      "big.bin is 101.0 MB. Files can be up to 100 MB.",
      "A message can carry up to 10 files.",
    ]);
    expect(t.starts).toHaveLength(3);
    t.queue.dismissNotice(ME);
    expect(t.queue.getState().notices[ME]).toBeUndefined();
  });

  it("hands finished files to a send, and keeps them in other trays apart", async () => {
    const t = setup();
    t.queue.restore(ME, "main", [{ id: "att_a", name: "a.png", type: "image/png", size: 3 }]);
    t.queue.restore("other", "main", [{ id: "att_b", name: "b.png", type: "image/png", size: 3 }]);
    const taken = t.queue.take(ME);
    expect(taken.map((item) => item.fileId)).toEqual(["att_a"]);
    expect(t.queue.list(ME)).toEqual([]);
    expect(t.queue.list("other")).toHaveLength(1);
    expect(t.discarded).toEqual([]);
  });

  it("brings back a draft's files, and marks one older than 7 days as expired", () => {
    const t = setup();
    const now = Date.now();
    t.queue.restore(
      ME,
      "main",
      [
        { id: "att_a", name: "a.png", type: "image/png", size: 3, readyAt: now - 1000 },
        {
          id: "att_b",
          name: "b.pdf",
          type: "application/pdf",
          size: 3,
          readyAt: now - 8 * 86_400_000,
        },
      ],
      { now },
    );
    const [fresh, old] = t.queue.list(ME);
    expect(fresh).toMatchObject({ status: "ready", retryable: false });
    expect(old).toMatchObject({ status: "failed", error: "This file expired. Attach it again." });
  });

  it("never discards files the edited message carries", async () => {
    const t = setup();
    t.queue.restore("edit", "main", [{ id: "att_a", name: "a.png", type: "image/png", size: 3 }], {
      carried: true,
    });
    t.queue.clear("edit");
    await flush();
    expect(t.discarded).toEqual([]);
  });
});

describe("the upload announcer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 20, 12) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says progress at most every 2 s, then that all are done", () => {
    const said: string[] = [];
    const announcer = createUploadAnnouncer((message) => said.push(message));
    announcer.added(10);
    announcer.finished();
    announcer.finished();
    announcer.finished();
    expect(said).toEqual(["1 of 10 files uploaded"]);
    vi.advanceTimersByTime(2_000);
    expect(said).toEqual(["1 of 10 files uploaded", "3 of 10 files uploaded"]);
    for (let i = 0; i < 6; i++) announcer.finished();
    announcer.failed("report.pdf");
    expect(said.slice(-2)).toEqual(["report.pdf failed to upload", "All 9 files uploaded"]);
  });
});

describe("what the tray and Send show", () => {
  const item = (status: UploadItem["status"], extra: Partial<UploadItem> = {}) =>
    ({
      status,
      name: "report.pdf",
      size: 1000,
      loaded: 0,
      startedAt: null,
      samples: [],
      error: null,
      ...extra,
    }) as UploadItem;

  it("Send works with text or a file, waits for uploads, and stops on a failed file", () => {
    expect(sendRule({ hasText: false, tooLong: false, items: [] })).toEqual({
      enabled: false,
      waits: false,
    });
    expect(sendRule({ hasText: false, tooLong: false, items: [item("ready")] })).toEqual({
      enabled: true,
      waits: false,
    });
    expect(sendRule({ hasText: true, tooLong: false, items: [item("uploading")] })).toEqual({
      enabled: true,
      waits: true,
    });
    expect(sendRule({ hasText: true, tooLong: false, items: [item("failed")] }).enabled).toBe(
      false,
    );
    expect(sendRule({ hasText: true, tooLong: true, items: [] }).enabled).toBe(false);
  });

  it("labels chips and their X", () => {
    const now = 10_000;
    expect(chipStatus(item("waiting"), now)).toBe("Waiting");
    expect(chipStatus(item("ready"), now)).toBe("1000 bytes");
    expect(chipStatus(item("failed", { error: "Upload failed. Retry." }), now)).toBe(
      "Upload failed. Retry.",
    );
    expect(
      chipStatus(
        item("uploading", {
          loaded: 450,
          startedAt: now - 1_000,
          samples: [
            { at: now - 1000, loaded: 0 },
            { at: now, loaded: 450 },
          ],
        }),
        now,
      ),
    ).toBe("45%");
    expect(tileStatus(item("waiting"), now)).toBe("Waiting");
    expect(tileStatus(item("offline"), now)).toBe("Waiting for connection");
    expect(tileStatus(item("uploading"), now)).toBe("Starting…");
    expect(tileStatus(item("uploading", { startedAt: now - 1_000 }), now)).toBeNull();
    expect(tileStatus(item("ready"), now)).toBeNull();
    expect(removeLabel(item("uploading"))).toBe("Cancel upload of report.pdf");
    expect(removeLabel(item("ready"))).toBe("Remove report.pdf");
    expect(uploadingLabel(2)).toBe("Uploading 2 files…");
    expect(uploadingLabel(1)).toBe("Uploading 1 file…");
    expect(failedUploadText([{ name: "a.pdf" }, { name: "b.png" }])).toBe(
      "a.pdf and b.png failed to upload. Retry or remove them.",
    );
  });

  it("shows time left after 3 s, from the last 5 s of progress", () => {
    const at = 100_000;
    const samples = [
      { at: at - 5_000, loaded: 0 },
      { at, loaded: 5 * 1024 * 1024 },
    ];
    expect(
      progressText({
        loaded: 5 * 1024 * 1024,
        size: 100 * 1024 * 1024,
        startedAt: at - 2_000,
        samples,
        now: at,
      }),
    ).toBe("5%");
    expect(
      progressText({
        loaded: 5 * 1024 * 1024,
        size: 100 * 1024 * 1024,
        startedAt: at - 5_000,
        samples,
        now: at,
      }),
    ).toBe("5% · about 2 min left");
    expect(timeLeftText(12)).toBe("about 15 s left");
    expect(timeLeftText(3 * 3600)).toBe("about 3 h left");
  });

  it("backs off 2, 4, 8 … 64 s, then every 120 s", () => {
    expect([1, 2, 3, 6, 7, 8, 20].map(backoffMs)).toEqual([
      2_000, 4_000, 8_000, 64_000, 120_000, 120_000, 120_000,
    ]);
  });
});

describe("editing a message's files", () => {
  const a = { id: "att_a", name: "report.pdf" };
  const b = { id: "att_b", name: "chart.png" };

  it("names the files a save drops, and the question it asks", () => {
    expect(filesChange([a, b], ["att_a", "att_b"])).toEqual({ dropped: [], changed: false });
    expect(filesChange([a, b], ["att_b", "att_a"])).toEqual({ dropped: [], changed: true });
    expect(filesChange([a, b], ["att_b", "att_c"])).toEqual({ dropped: [a], changed: true });
    expect(removeFilesQuestion([a])).toEqual({
      title: "Remove report.pdf from this message?",
      description: "It will be deleted for everyone.",
    });
    expect(removeFilesQuestion([a, b])).toEqual({
      title: "Remove 2 files from this message?",
      description: "report.pdf and chart.png will be deleted for everyone.",
    });
    expect(
      removeFilesQuestion([a, b, { name: "a-very-long-screenshot-name-from-a-phone-camera.png" }])
        .description,
    ).toBe(
      "report.pdf, chart.png and a-very-long-screenshot-na…one-camera.png will be deleted for everyone.",
    );
  });
});
