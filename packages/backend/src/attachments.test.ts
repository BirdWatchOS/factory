// Files on messages and tasks (docs/plans/board/12-completeness.md#files-and-uploads): attaching
// in the board write (lib/files.ts checkAttachments), the views that carry attachments, edits and
// deletes, the read rule's message clause, the file page's data (files.describe), the Files list
// (files.listFiles) and the attachment half of the daily cleanup, on PGlite with the S3 fake.
import sharp from "sharp";
import { afterEach, describe, expect, test, vi } from "vitest";

import * as apiFns from "./boardApi";
import * as boardFns from "./board";
import type { FileRow } from "./db/rows";
import { sql } from "./db/sql";
import { expireUnattached, purgeDeletedFiles } from "./fileJobs";
import * as files from "./files";
import { runMutation, runQuery } from "./functions";
import { sha256Hex } from "./lib/hash";
import { nameQuery } from "./lib/files";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

const T0 = Date.parse("2026-12-20T12:00:00Z");
const DAY = 24 * 3600_000;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Moves Date (only Date: PGlite's own timers keep running) to T0 plus ms. */
function clock(ms = 0): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0 + ms);
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada");
  const bob = await addPerson(t, "bob");
  return { t, ada, bob };
}

const bytes = (text: string) => new TextEncoder().encode(text);
const code = (c: string) => ({ data: { code: c } });

/** Uploads and finishes a text file on a board. Returns its ID. */
async function file(t: Test, client: TestClient, name = "notes.txt", board = "main") {
  const data = bytes(`contents of ${name}`);
  const started = await client.action(files.startUpload, {
    board,
    name,
    type: "text/plain",
    size: data.length,
  });
  if (started.state !== "pending") throw new Error("Expected a pending upload.");
  await t.files.upload(started.fields, data);
  return (await client.action(files.finishUpload, { id: started.id })).file.id;
}

async function pngFile(t: Test, client: TestClient) {
  const data = new Uint8Array(
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366cc" } })
      .png()
      .toBuffer(),
  );
  const started = await client.action(files.startUpload, {
    board: "main",
    name: "dot.png",
    type: "image/png",
    size: data.length,
  });
  if (started.state !== "pending") throw new Error("Expected a pending upload.");
  await t.files.upload(started.fields, data);
  return (await client.action(files.finishUpload, { id: started.id })).file.id;
}

function post(client: TestClient, args: Record<string, unknown>) {
  return client.mutation(boardFns.post, { board: "main", ...args } as never);
}

const row = (t: Test, id: string) =>
  t.run((db) => db.one<FileRow>(sql`select * from files where id = ${id}`));

const ids = (view: { attachments?: Array<{ id: string }> }) =>
  (view.attachments ?? []).map((f) => f.id);

const access = (handle: string, id: string) =>
  runQuery(files.access, { id }, { identity: { subject: `auth_${handle}` } });

describe("posting with files", () => {
  test("a message may be only files, and its view carries them with their previews", async () => {
    const { t, ada, bob } = await setup();
    const id = await pngFile(t, ada);
    await t.finishAfterWork();
    const { message } = await post(ada, { channel: "general", attachments: [id] });
    expect(message.text).toBe("");
    expect(message.title).toBe("dot.png");
    expect(message.attachments).toEqual([
      expect.objectContaining({ id, name: "dot.png", width: 64, height: 48, preview: "ready" }),
    ]);
    const thread = await bob.query(boardFns.thread, { board: "main", id: message.id });
    expect(ids(thread!.root)).toEqual([id]);
    // Readers of the message read the file.
    expect((await access("bob", id)).view.id).toBe(id);
  });

  test("a message needs text or a file", async () => {
    const { ada } = await setup();
    await expect(post(ada, { channel: "general" })).rejects.toMatchObject(code("invalid_request"));
    await expect(
      post(ada, { channel: "general", text: "", attachments: [] }),
    ).rejects.toMatchObject(code("invalid_request"));
  });

  test("up to 10 files, each once", async () => {
    const { t, ada } = await setup();
    const ten = [];
    for (let i = 0; i < 11; i++) ten.push(await file(t, ada, `f${i}.txt`));
    const eleven = ten.splice(10);
    const { message } = await post(ada, { channel: "general", attachments: ten });
    expect(ids(message)).toEqual(ten);
    await expect(
      post(ada, { channel: "general", attachments: [...ten, ...eleven] }),
    ).rejects.toMatchObject({ data: { code: "too_large", status: 413 } });
    await expect(
      post(ada, { channel: "general", attachments: [eleven[0], eleven[0]] }),
    ).rejects.toMatchObject(code("invalid_request"));
  });

  test("refuses files of another board, unfinished uploads and unknown IDs", async () => {
    const { t, ada, bob } = await setup();
    await addBoard(t, "side");
    const side = await file(t, ada, "side.txt", "side");
    await expect(post(ada, { channel: "general", attachments: [side] })).rejects.toMatchObject(
      code("file_not_found"),
    );
    const pending = await ada.action(files.startUpload, {
      board: "main",
      name: "report.pdf",
      type: "application/pdf",
      size: 10,
    });
    await expect(
      post(ada, { channel: "general", attachments: [pending.id] }),
    ).rejects.toMatchObject({
      data: { code: "file_not_ready", status: 409, message: "report.pdf is still uploading." },
    });
    // Someone else's unfinished upload is not found: its ID reveals nothing, not even its name.
    await expect(
      post(bob, { channel: "general", attachments: [pending.id] }),
    ).rejects.toMatchObject({
      data: { code: "file_not_found", message: `No file ${pending.id}.` },
    });
    for (const bad of ["att_zzzzzzzzzzzzzzzz", "nope", "../x"]) {
      await expect(post(ada, { channel: "general", attachments: [bad] })).rejects.toMatchObject(
        code("file_not_found"),
      );
    }
    const discarded = await file(t, ada, "gone.txt");
    await ada.mutation(files.discardUploads, { ids: [discarded] });
    await expect(post(ada, { channel: "general", attachments: [discarded] })).rejects.toMatchObject(
      code("file_not_found"),
    );
  });

  test("someone else's file only in the same channel, or on the same task", async () => {
    const { t, ada, bob } = await setup();
    const general = await file(t, ada, "general.txt");
    await post(ada, { channel: "general", text: "here", attachments: [general] });
    const eng = await file(t, ada, "eng.txt");
    await post(ada, { channel: "eng", text: "here", attachments: [eng] });
    const web = await file(t, ada, "web.txt");
    await post(ada, { channel: "eng/web", text: "here", attachments: [web] });

    // Never into another channel, a child or a parent.
    for (const [channel, id] of [
      ["random", general],
      ["eng/web", eng],
      ["eng", web],
    ] as const) {
      await expect(
        post(bob, { channel, text: "mine now", attachments: [id] }),
      ).rejects.toMatchObject(code("file_not_found"));
    }
    // A file of their own that nobody carries yet is still refused to others.
    const loose = await file(t, ada, "loose.txt");
    await expect(
      post(bob, { channel: "general", text: "x", attachments: [loose] }),
    ).rejects.toMatchObject(code("file_not_found"));
    // The same channel, in another thread.
    const shared = await post(bob, { channel: "general", text: "again", attachments: [general] });
    expect(ids(shared.message)).toEqual([general]);

    // Tasks all live in one scope: the same task only.
    const brief = await file(t, ada, "brief.txt");
    const one = await ada.mutation(boardFns.createTask, {
      board: "main",
      title: "One",
      attachments: [brief],
    });
    const two = await ada.mutation(boardFns.createTask, { board: "main", title: "Two" });
    expect(ids(one.task)).toEqual([brief]);
    await expect(
      post(bob, { re: two.task.id, text: "x", attachments: [brief] }),
    ).rejects.toMatchObject(code("file_not_found"));
    const chat = await post(bob, { re: one.task.id, text: "see", attachments: [brief] });
    expect(ids(chat.message)).toEqual([brief]);
  });

  test("a replayed post answers the same message and carries its files once", async () => {
    const { t, ada } = await setup();
    const id = await file(t, ada);
    const args = { channel: "general", attachments: [id], idempotencyKey: "k1" };
    const first = await post(ada, args);
    const again = await post(ada, args);
    expect(again.replayed).toBe(true);
    expect(again.message.id).toBe(first.message.id);
    const count = await t.run((db) =>
      db.one<{ n: number }>(sql`select count(*)::int as n from message_files`),
    );
    expect(count.n).toBe(1);
  });

  test("events carry file IDs and never names", async () => {
    const { t, ada } = await setup();
    const a = await file(t, ada, "secret-plan.txt");
    const b = await file(t, ada, "other.txt");
    const { message } = await post(ada, { channel: "general", attachments: [a] });
    await ada.mutation(boardFns.edit, { board: "main", id: message.id, attachments: [a, b] });
    const events = await t.run((db) =>
      db.many<{ type: string; payload: Record<string, unknown> }>(
        sql`select type, payload from events where type like 'message.%' order by seq`,
      ),
    );
    expect(events.map((e) => [e.type, e.payload.files])).toEqual([
      ["message.posted", [a]],
      ["message.edited", [a, b]],
    ]);
    expect(JSON.stringify(events)).not.toContain("secret-plan");
  });

  test("a task's brief may be only files; with no title its first file names it", async () => {
    const { t, ada } = await setup();
    const id = await file(t, ada, "spec.md");
    const token = "fpt_attach-test";
    await t.run((db) =>
      db.insert("tokens", {
        kind: "person",
        name: "test",
        principal: "user:ada",
        hash: sha256Hex(token),
        hint: "test",
        can: null,
        createdBy: "user:ada",
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
      }),
    );
    const created = await runMutation(apiFns.createTask, {
      board: "main",
      attachments: [id],
      auth: { token, profile: null },
    });
    expect(created.task.title).toBe("spec.md");
    expect(created.task.text).toBe("");
    expect(ids(created.task)).toEqual([id]);
    // Without files a task still needs a title or a brief.
    await expect(
      runMutation(apiFns.createTask, { board: "main", auth: { token, profile: null } }),
    ).rejects.toMatchObject(code("invalid_request"));
  });
});

describe("editing and deleting", () => {
  test("an edit adds, removes and reorders files; dropped files are deleted and purged", async () => {
    const { t, ada } = await setup();
    const [a, b, c] = [
      await file(t, ada, "a.txt"),
      await file(t, ada, "b.txt"),
      await file(t, ada, "c.txt"),
    ];
    const { message } = await post(ada, { channel: "general", text: "files", attachments: [a, b] });
    const edit = (attachments: string[], extra = {}) =>
      ada.mutation(boardFns.edit, { board: "main", id: message.id, attachments, ...extra });

    expect(ids(await edit([b, c]))).toEqual([b, c]);
    expect((await row(t, a)).state).toBe("deleted");
    await t.finishAfterWork();
    const aRow = await row(t, a);
    expect(aRow.purgedAt).not.toBe(null);
    expect(t.files.removed).toContain(aRow.key);

    expect(ids(await edit([c, b]))).toEqual([c, b]);
    expect((await row(t, b)).state).toBe("ready");
    // Text may go while files remain; nothing left is refused.
    const textless = await ada.mutation(boardFns.edit, {
      board: "main",
      id: message.id,
      text: "",
    });
    expect(textless.text).toBe("");
    await expect(edit([])).rejects.toMatchObject({
      data: { code: "invalid_request", message: "A message needs text or a file." },
    });
    // Files keep their place in the Files list when an edit keeps them.
    const before = await t.run((db) =>
      db.one<{ createdAt: number }>(sql`select created_at from message_files where file_id = ${b}`),
    );
    const d = await file(t, ada, "d.txt");
    expect(ids(await edit([c, b, d]))).toEqual([c, b, d]);
    const after = await t.run((db) =>
      db.one<{ createdAt: number }>(sql`select created_at from message_files where file_id = ${b}`),
    );
    expect(after.createdAt).toBe(before.createdAt);
  });

  test("an edit checks only the files it adds", async () => {
    const { t, ada, bob } = await setup();
    const id = await file(t, ada);
    const { message } = await post(bob, { channel: "general", text: "mine" });
    await expect(
      bob.mutation(boardFns.edit, { board: "main", id: message.id, attachments: [id] }),
    ).rejects.toMatchObject(code("file_not_found"));
    await expect(
      bob.mutation(boardFns.edit, { board: "main", id: message.id }),
    ).rejects.toMatchObject(code("invalid_request"));
  });

  test("deleting a message deletes the files no other message carries", async () => {
    const { t, ada } = await setup();
    const shared = await file(t, ada, "shared.txt");
    const own = await file(t, ada, "own.txt");
    const first = await post(ada, { channel: "general", text: "1", attachments: [shared, own] });
    const second = await post(ada, { channel: "general", text: "2", attachments: [shared] });
    const deleted = await ada.mutation(boardFns.remove, { board: "main", id: first.message.id });
    expect(deleted.attachments).toBeUndefined();
    expect((await row(t, shared)).state).toBe("ready");
    expect((await row(t, own)).state).toBe("deleted");
    await t.finishAfterWork();
    expect(t.files.removed).toContain((await row(t, own)).key);
    expect(t.files.removed).not.toContain((await row(t, shared)).key);

    await ada.mutation(boardFns.remove, { board: "main", id: second.message.id });
    expect((await row(t, shared)).state).toBe("deleted");
    const left = await t.run((db) =>
      db.one<{ n: number }>(sql`select count(*)::int as n from message_files`),
    );
    expect(left.n).toBe(0);
  });

  test("a purge that fails after the write is done by the minute job", async () => {
    clock();
    const { t, ada } = await setup();
    const id = await file(t, ada);
    const { message } = await post(ada, { channel: "general", attachments: [id] });
    t.files.fail("remove");
    await ada.mutation(boardFns.remove, { board: "main", id: message.id });
    await t.finishAfterWork();
    expect((await row(t, id)).purgedAt).toBe(null);
    clock(31_000);
    expect(await purgeDeletedFiles()).toBe(1);
  });
});

describe("views", () => {
  test("every view builder carries attachments: post, edit, task, thread, lists", async () => {
    const { t, ada, bob } = await setup();
    const a = await file(t, ada, "a.txt");
    const b = await file(t, ada, "b.txt");
    const root = await post(ada, { channel: "general", text: "root", attachments: [a] });
    const reply = await post(bob, { re: root.message.id, text: "reply" });
    const edited = await bob.mutation(boardFns.edit, {
      board: "main",
      id: reply.message.id,
      attachments: [a],
    });
    expect(ids(edited)).toEqual([a]);
    const reacted = await ada.mutation(boardFns.react, {
      board: "main",
      id: root.message.id,
      emoji: "eyes",
    });
    expect(ids(reacted)).toEqual([a]);
    const task = await ada.mutation(boardFns.createTask, {
      board: "main",
      title: "Task",
      text: "brief",
      attachments: [b],
    });
    const assigned = await ada.mutation(boardFns.updateTask, {
      board: "main",
      id: task.task.id,
      assignee: "user:ada",
    });
    expect(ids(assigned)).toEqual([b]);

    const threads = await bob.query(boardFns.threads, { board: "main" });
    const summary = threads.threads.find((s) => s.root.id === root.message.id)!;
    expect(ids(summary.root)).toEqual([a]);
    expect(ids(summary.last!)).toEqual([a]);
    const tasks = await bob.query(boardFns.tasks, { board: "main" });
    expect(ids(tasks.tasks[0]!.root)).toEqual([b]);
    // A message without files has no attachments field.
    const plain = await post(ada, { channel: "general", text: "plain" });
    expect("attachments" in plain.message).toBe(false);
  });

  test("a thread page and a thread list read files in one query", async () => {
    const { t, ada } = await setup();
    const root = await post(ada, {
      channel: "general",
      text: "root",
      attachments: [await file(t, ada)],
    });
    for (let i = 0; i < 5; i++) {
      await post(ada, {
        re: root.message.id,
        text: `r${i}`,
        attachments: [await file(t, ada, `r${i}.txt`)],
      });
    }
    for (let i = 0; i < 3; i++) {
      const r = await post(ada, {
        channel: "general",
        text: `t${i}`,
        attachments: [await file(t, ada, `t${i}.txt`)],
      });
      await post(ada, {
        re: r.message.id,
        text: "x",
        attachments: [await file(t, ada, `x${i}.txt`)],
      });
    }
    const spy = vi.spyOn(t.pglite, "query");
    const fileReads = () =>
      spy.mock.calls.filter(([text]) => String(text).includes("as carrier_n, f.*")).length;
    const thread = await ada.query(boardFns.thread, { board: "main", id: root.message.id });
    expect(thread!.replies.every((r) => r.attachments?.length === 1)).toBe(true);
    expect(fileReads()).toBe(1);
    spy.mockClear();
    const list = await ada.query(boardFns.threads, { board: "main" });
    expect(list.threads.every((s) => s.root.attachments?.length === 1)).toBe(true);
    expect(fileReads()).toBe(1);
  });

  test("activity shows a message with no text by its files", async () => {
    const { t, ada } = await setup();
    const one = await file(t, ada, "screenshot.png.txt");
    const root = await post(ada, { channel: "general", attachments: [one] });
    const many = [
      await file(t, ada, "a.txt"),
      await file(t, ada, "b.txt"),
      await file(t, ada, "c.txt"),
    ];
    await post(ada, { re: root.message.id, attachments: many });
    const feed = await ada.query(boardFns.activity, { board: "main", kind: "messages" });
    expect(feed.rows.map((r) => r.message?.excerpt)).toEqual([
      "Shared 3 files",
      "Shared screenshot.png.txt",
    ]);
  });
});

describe("reading files on messages", () => {
  async function privateFile() {
    const x = await setup();
    await x.ada.mutation(boardFns.createChannel, {
      board: "main",
      path: "vault",
      visibility: "private",
    });
    const id = await file(x.t, x.ada, "vault.txt");
    const { message } = await post(x.ada, { channel: "vault", text: "secret", attachments: [id] });
    return { ...x, id, message };
  }

  test("an outsider of a private channel reads nothing of its files", async () => {
    const { ada, bob, id, message } = await privateFile();
    expect((await access("ada", id)).view.id).toBe(id);
    await expect(access("bob", id)).rejects.toMatchObject(code("file_not_found"));
    await expect(bob.query(files.describe, { id })).rejects.toMatchObject(code("file_not_found"));
    expect((await bob.query(files.listFiles, { board: "main" })).files).toEqual([]);
    await expect(
      bob.query(files.listFiles, { board: "main", channel: "vault" }),
    ).rejects.toMatchObject(code("channel_not_found"));
    await expect(
      bob.query(files.listFiles, { board: "main", root: message.id }),
    ).rejects.toMatchObject(code("message_not_found"));
    await expect(
      post(bob, { channel: "general", text: "leak", attachments: [id] }),
    ).rejects.toMatchObject(code("file_not_found"));
    // Members read it.
    expect((await ada.query(files.listFiles, { board: "main" })).files).toHaveLength(1);
  });

  test("a file on another board is never read or listed through this one", async () => {
    const { t, ada, bob } = await setup();
    await addBoard(t, "side");
    const id = await file(t, ada, "side.txt", "side");
    await post(ada, { board: "side", channel: "general", text: "x", attachments: [id] });
    // Readers of the message on its own board read it.
    expect((await bob.query(files.describe, { id })).board).toBe("side");
    expect((await bob.query(files.listFiles, { board: "main" })).files).toEqual([]);
    expect((await bob.query(files.listFiles, { board: "side" })).files).toHaveLength(1);
  });

  test("a file stops being readable when its last message is deleted", async () => {
    const { t, ada } = await setup();
    const id = await file(t, ada);
    const { message } = await post(ada, { channel: "general", text: "x", attachments: [id] });
    expect((await access("bob", id)).view.id).toBe(id);
    await ada.mutation(boardFns.remove, { board: "main", id: message.id });
    await expect(access("bob", id)).rejects.toMatchObject(code("file_not_found"));
    await expect(access("ada", id)).rejects.toMatchObject(code("file_not_found"));
  });

  test("describe names the newest message the reader can read", async () => {
    const { t, ada, bob } = await setup();
    const id = await file(t, ada);
    expect(await ada.query(files.describe, { id })).toMatchObject({
      file: { id },
      board: "main",
      message: null,
    });
    const first = await post(ada, { channel: "general", text: "1", attachments: [id] });
    const reply = await post(bob, { re: first.message.id, text: "2", attachments: [id] });
    expect((await bob.query(files.describe, { id })).message).toEqual({
      id: reply.message.id,
      root: first.message.id,
      channel: "general",
      author: { actor: "user:bob", principal: "user:bob", profile: null },
      createdAt: reply.message.createdAt,
    });
  });
});

describe("the Files list", () => {
  async function listSetup() {
    clock();
    const x = await setup();
    const { t, ada, bob } = x;
    const make = async (client: TestClient, name: string, type = "text/plain") => {
      const data = name.endsWith(".png")
        ? new Uint8Array(
            await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } })
              .png()
              .toBuffer(),
          )
        : bytes(`data of ${name}`);
      const started = await client.action(files.startUpload, {
        board: "main",
        name,
        type,
        size: data.length,
      });
      if (started.state !== "pending") throw new Error("Expected a pending upload.");
      await t.files.upload(started.fields, data);
      return (await client.action(files.finishUpload, { id: started.id })).file.id;
    };
    const shot = await make(ada, "Screenshot 2026-12-20.png", "image/png");
    clock(1000);
    const log = await make(bob, "build-output.log");
    clock(2000);
    const pdfLike = await make(ada, "Quarterly report.txt");
    clock(3000);
    await post(ada, { channel: "general", text: "shot", attachments: [shot] });
    clock(4000);
    await post(bob, { channel: "ops", text: "log", attachments: [log] });
    const task = await ada.mutation(boardFns.createTask, {
      board: "main",
      title: "Report",
      attachments: [pdfLike],
    });
    clock(5000);
    const chatFile = await make(bob, "notes.md", "text/markdown");
    await post(bob, { re: task.task.id, text: "notes", attachments: [chatFile] });
    await t.finishAfterWork();
    return { ...x, shot, log, pdfLike, chatFile, task: task.task.id };
  }

  const names = (page: { files: Array<{ file: { name: string } }> }) =>
    page.files.map((r) => r.file.name);

  test("lists a channel's, a task's or every readable file, newest first", async () => {
    const { bob, task } = await listSetup();
    const list = (args: Record<string, unknown>) =>
      bob.query(files.listFiles, { board: "main", ...args } as never);
    expect(names(await list({}))).toEqual([
      "notes.md",
      "Quarterly report.txt",
      "build-output.log",
      "Screenshot 2026-12-20.png",
    ]);
    expect(names(await list({ channel: "general" }))).toEqual(["Screenshot 2026-12-20.png"]);
    expect(names(await list({ root: task }))).toEqual(["notes.md", "Quarterly report.txt"]);
    expect(names(await list({ root: task, chatOnly: true }))).toEqual(["notes.md"]);
    const first = (await list({ channel: "ops" })).files[0]!;
    expect(first.message).toMatchObject({ channel: "ops", author: { actor: "user:bob" } });
    // A thread that is not a task is no root.
    const general = (await list({ channel: "general" })).files[0]!;
    await expect(list({ root: general.message.id })).rejects.toMatchObject(
      code("message_not_found"),
    );
    await expect(list({ channel: "general", root: task })).rejects.toMatchObject(
      code("invalid_request"),
    );
  });

  test("filters by kind, sharer and name, sorts, and pages", async () => {
    const { bob } = await listSetup();
    const list = (args: Record<string, unknown>) =>
      bob.query(files.listFiles, { board: "main", ...args } as never);
    expect(names(await list({ kind: "image" }))).toEqual(["Screenshot 2026-12-20.png"]);
    expect(names(await list({ kind: "text" }))).toEqual([
      "notes.md",
      "Quarterly report.txt",
      "build-output.log",
    ]);
    expect(names(await list({ kind: "pdf" }))).toEqual([]);
    expect(names(await list({ by: "user:bob" }))).toEqual(["notes.md", "build-output.log"]);
    expect(names(await list({ q: "quart" }))).toEqual(["Quarterly report.txt"]);
    expect(names(await list({ q: "build out" }))).toEqual(["build-output.log"]);
    expect(names(await list({ q: "screenshot 2026" }))).toEqual(["Screenshot 2026-12-20.png"]);
    expect(names(await list({ q: "nothing" }))).toEqual([]);
    expect(names(await list({ q: "  " }))).toHaveLength(4);
    expect(names(await list({ sort: "oldest" }))[0]).toBe("Screenshot 2026-12-20.png");
    expect(names(await list({ sort: "name" }))).toEqual([
      "build-output.log",
      "notes.md",
      "Quarterly report.txt",
      "Screenshot 2026-12-20.png",
    ]);
    for (const sort of ["newest", "oldest", "name"]) {
      const all = names(await list({ sort }));
      const paged: string[] = [];
      let before: string | undefined;
      for (;;) {
        const page = await list({ sort, limit: 1, ...(before ? { before } : {}) });
        paged.push(...names(page));
        if (page.next === null) break;
        before = page.next;
      }
      expect(paged).toEqual(all);
    }
    await expect(list({ before: "nope" })).rejects.toMatchObject(code("invalid_cursor"));
    await expect(list({ kind: "video" })).rejects.toMatchObject(code("invalid_request"));
    await expect(list({ limit: 101 })).rejects.toMatchObject(code("invalid_request"));
  });

  test("name filters quote their words", () => {
    expect(nameQuery("Report 2026")).toBe("'Report':* & '2026':*");
    expect(nameQuery("a's")).toBe("'a' & 's'");
    expect(nameQuery("o'neil:*")).toBe("'o' & 'neil':*");
    expect(nameQuery(" !! ")).toBe(null);
  });
});

describe("service keys", () => {
  test("a service's later key does not inherit files an earlier key uploaded", async () => {
    clock();
    const { t } = await setup();
    const id = "att_ssssssssssssssss";
    await t.run(async (db) => {
      await db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type, type,
          size, state, uploaded_by, principal, created_at, ready_at)
        select ${id}, b.id, 'attachment', 'attachment/' || b.id || '/' || ${id}, 'ops.txt',
          'text/plain', 'text/plain', 3, 'ready', 'service:bot', 'service:bot',
          ${T0}::bigint, ${T0}::bigint
        from boards b where b.key = 'main'`);
      for (const [token, createdAt] of [
        ["fst_old-key", T0 - 1000],
        ["fst_new-key", T0 + 1000],
      ] as const) {
        await db.insert("tokens", {
          kind: "service",
          name: "bot",
          principal: "service:bot",
          hash: sha256Hex(token),
          hint: token,
          can: [{ channel: "*", can: ["read", "post"] }],
          createdBy: "user:ada",
          createdAt,
          lastUsedAt: null,
          revokedAt: null,
        });
      }
    });
    const postAs = (token: string) =>
      runMutation(apiFns.post, {
        board: "main",
        channel: "general",
        text: "from the bot",
        attachments: [id],
        auth: { token, profile: null },
      } as never);
    // The key that started the upload may attach it; a key made after it may not.
    await expect(postAs("fst_new-key")).rejects.toMatchObject(code("file_not_found"));
    expect(await postAs("fst_old-key")).toMatchObject({ message: { attachments: [{ id }] } });
  });
});

describe("cleanup", () => {
  test("attaching writes a new version of the file's row, not only a lock", async () => {
    // PGlite runs one transaction at a time, so a cleanup cannot run beside a post here. On
    // Postgres the new row version is what makes a serializable discard or cleanup that read the
    // file as unused before the post committed fail and run again (lib/files.ts checkAttachments).
    const { t, ada } = await setup();
    const id = await file(t, ada);
    const version = async () =>
      (
        await t.run((db) =>
          db.one<{ v: string }>(sql`select xmin::text as v from files where id = ${id}`),
        )
      ).v;
    const before = await version();
    await post(ada, { channel: "general", text: "x", attachments: [id] });
    expect(await version()).not.toBe(before);
    await expect(ada.mutation(files.discardUploads, { ids: [id] })).resolves.toEqual({
      discarded: 0,
    });
  });

  test("attachments no message took go after 7 days; carried ones stay", async () => {
    clock();
    const { t, ada } = await setup();
    const loose = await file(t, ada, "loose.txt");
    const kept = await file(t, ada, "kept.txt");
    await post(ada, { channel: "general", text: "x", attachments: [kept] });
    clock(7 * DAY - 1000);
    expect(await expireUnattached()).toBe(0);
    clock(7 * DAY + 1000);
    expect(await expireUnattached()).toBe(1);
    expect((await row(t, loose)).state).toBe("deleted");
    expect((await row(t, kept)).state).toBe("ready");
    // An attach that comes after the cleanup finds the file gone.
    await expect(
      post(ada, { channel: "general", text: "late", attachments: [loose] }),
    ).rejects.toMatchObject(code("file_not_found"));
  });
});
