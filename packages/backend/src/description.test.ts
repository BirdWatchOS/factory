// The task description (D153; lib/description.ts): saves against its own revision, the light
// save that continues a version, conflicts that keep the refused draft, squashing, history that
// keeps its files, restore, owner-only deletes, mentions, the limit, and the HTTP routes.
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
import { loadMigrations, migrate } from "./db/migrate";
import { sql } from "./db/sql";
import { handleBoardApi } from "./http";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

const board = "main";
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + 24 * 60 * MINUTE);
  return () => vi.useRealTimers();
});

async function errorOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (error) {
    if (error instanceof BoardError) return error.data;
    throw error;
  }
  throw new Error("Expected an error.");
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const ana = await addPerson(t, "ana", "owner");
  const bo = await addPerson(t, "bo");
  const task = (
    await ana.mutation(api.board.createTask, { board, title: "Plan", description: "First" })
  ).task;
  return { t, ana, bo, id: task.id };
}

const save = (
  client: TestClient,
  id: string,
  text: string,
  extra: {
    revision?: number;
    session?: string;
    attachments?: string[];
    addAttachments?: string[];
    restoredFrom?: string;
  } = {},
) => client.action(api.taskDescription.save, { board, id, text, ...extra });

const versions = async (t: Test, id: string) =>
  await t.run(
    async (db) =>
      await db.many<{ kind: string; text: string; author: string; files: string[] }>(
        sql`select kind, text, author, files from task_description_versions
            where task_n = ${Number(id)} order by saved_at, id`,
      ),
  );

const eventTypes = async (t: Test, id: string) =>
  (
    await t.run(
      async (db) =>
        await db.many<{ type: string }>(
          sql`select type from events where subject = ${Number(id)} order by seq`,
        ),
    )
  ).map((e) => e.type);

async function upload(t: Test, client: TestClient, name: string) {
  const bytes = new TextEncoder().encode(name);
  const started = await client.action(api.files.startUpload, {
    board,
    name,
    type: "text/plain",
    size: bytes.length,
  });
  if (started.state !== "pending") throw new Error("Expected a pending upload.");
  await t.files.upload(started.fields, bytes);
  return (await client.action(api.files.finishUpload, { id: started.id })).file.id;
}

describe("saving", () => {
  test("a save raises the description's own revision, and get reads it", async () => {
    const { ana, id } = await setup();
    const before = await ana.query(api.taskDescription.get, { board, id });
    expect(before).toMatchObject({ id, text: "First", revision: 0, editedBy: null });
    const saved = await save(ana, id, "Second", { revision: 0 });
    expect(saved.description).toMatchObject({ text: "Second", revision: 1, editedBy: "user:ana" });
    expect(await ana.query(api.taskDescription.get, { board, id })).toEqual(saved.description);
    const thread = await ana.query(api.board.thread, { board, id });
    expect(thread?.root.text).toBe("Second");
    expect(thread?.root.task?.descriptionRevision).toBe(1);
  });

  test("renaming the task or removing a file never makes a save conflict", async () => {
    const { t, ana, id } = await setup();
    const file = await upload(t, ana, "notes.txt");
    await save(ana, id, "With a file", { revision: 0, attachments: [file] });
    await ana.mutation(api.board.updateTask, { board, id, title: "Renamed" });
    await ana.mutation(api.board.edit, { board, id, attachments: [] });
    const saved = await save(ana, id, "Still mine", { revision: 1 });
    expect(saved.description.revision).toBe(2);
    expect((await ana.query(api.board.thread, { board, id }))?.root.title).toBe("Renamed");
  });

  test("any member may edit, as in Linear", async () => {
    const { bo, id } = await setup();
    const saved = await save(bo, id, "Bo's words", { revision: 0 });
    expect(saved.description.editedBy).toBe("user:bo");
  });

  test("a stale revision answers 409 with the current text and keeps the refused draft", async () => {
    const { t, ana, bo, id } = await setup();
    await save(ana, id, "Ana's", { revision: 0 });
    const refused = await errorOf(save(bo, id, "Bo's draft", { revision: 0, session: "s1" }));
    expect(refused.code).toBe("revision_conflict");
    expect(refused.status).toBe(409);
    expect(refused.current).toMatchObject({ text: "Ana's", revision: 1, editedBy: "user:ana" });
    await errorOf(save(bo, id, "Bo's draft, longer", { revision: 0, session: "s1" }));
    const drafts = (await versions(t, id)).filter((v) => v.kind === "conflict_draft");
    expect(drafts).toEqual([
      expect.objectContaining({ text: "Bo's draft, longer", author: "user:bo" }),
    ]);
    // The text itself is unchanged.
    expect((await ana.query(api.taskDescription.get, { board, id })).text).toBe("Ana's");
  });

  test("a stale save of the text it already has is no conflict (a retry, a save sent twice)", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "Sent twice", { revision: 0, session: "s1" });
    const again = await save(ana, id, "Sent twice", { revision: 0, session: "s1" });
    expect(again.description).toMatchObject({ text: "Sent twice", revision: 1 });
    expect((await versions(t, id)).filter((v) => v.kind === "conflict_draft")).toEqual([]);
  });

  test("a save that succeeds clears its session's conflict draft, not another's", async () => {
    const { t, ana, bo, id } = await setup();
    await save(ana, id, "Ana's", { revision: 0 });
    await errorOf(save(bo, id, "Bo's draft", { revision: 0, session: "s1" }));
    await errorOf(save(bo, id, "Bo's other tab", { revision: 0, session: "s2" }));
    // The merge in session s1 saved: its draft is in the saved text.
    await save(bo, id, "Ana's\n\nBo's draft", { revision: 1, session: "s1" });
    expect(
      (await versions(t, id)).filter((v) => v.kind === "conflict_draft").map((v) => v.text),
    ).toEqual(["Bo's other tab"]);
  });

  test("files to add join the task's files as they are then", async () => {
    const { t, ana, bo, id } = await setup();
    const mayas = await upload(t, ana, "ana.txt");
    const bos = await upload(t, bo, "bo.txt");
    await save(ana, id, "With Ana's file", { revision: 0, addAttachments: [mayas] });
    // Bo's tab never saw Ana's file; adding his own keeps hers.
    await save(bo, id, "With both", { revision: 1, addAttachments: [bos] });
    const thread = await ana.query(api.board.thread, { board, id });
    expect(thread?.root.attachments?.map((f) => f.id)).toEqual([mayas, bos]);
  });

  test("past the task's file limit, adding a file is refused with the file limit's words", async () => {
    const { t, ana, id } = await setup();
    const ten = [];
    for (let i = 0; i < 10; i++) ten.push(await upload(t, ana, `f${i}.txt`));
    await save(ana, id, "Ten files", { revision: 0, attachments: ten });
    const extra = await upload(t, ana, "extra.txt");
    const over = await errorOf(save(ana, id, "Eleven", { revision: 1, addAttachments: [extra] }));
    expect(over).toMatchObject({ code: "too_large", status: 413 });
    expect(over.message).toMatch(/files/);
  });

  test("who edited it last comes from its history, not a rename or the creator", async () => {
    const { ana, bo, id } = await setup();
    await ana.mutation(api.board.updateTask, { board, id, title: "Renamed" });
    expect(await ana.query(api.taskDescription.get, { board, id })).toMatchObject({
      editedBy: null,
      editedAt: null,
    });
    await save(bo, id, "Bo's words", { revision: 0 });
    expect((await ana.query(api.taskDescription.get, { board, id })).editedBy).toBe("user:bo");
  });

  test("the limit is 50,000 characters", async () => {
    const { ana, id } = await setup();
    const longest = "a".repeat(50_000);
    expect((await save(ana, id, longest, { revision: 0 })).description.text).toBe(longest);
    const over = await errorOf(save(ana, id, `${longest}a`, { revision: 1 }));
    expect(over.code).toBe("too_large");
    expect(over.status).toBe(413);
  });

  test("a task is made with a description longer than a message", async () => {
    const { ana } = await setup();
    const long = "b".repeat(20_000);
    const made = await ana.mutation(api.board.createTask, {
      board,
      title: "Long",
      description: long,
    });
    expect((await ana.query(api.taskDescription.get, { board, id: made.task.id })).text).toBe(long);
  });

  test("saving the same text changes nothing", async () => {
    const { t, ana, id } = await setup();
    const same = await save(ana, id, "First", { revision: 0 });
    expect(same.description.revision).toBe(0);
    expect(await versions(t, id)).toEqual([]);
  });
});

describe("light saves and squashing", () => {
  test("a session's saves become one version; a squash is light", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "One", { revision: 0, session: "s" });
    const events = await eventTypes(t, id);
    const version = (await ana.query(api.board.thread, { board, id }))!.root.version;
    const published = t.published.length;
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    await save(ana, id, "One two", { revision: 1, session: "s" });
    await t.finishAfterWork();
    expect(await eventTypes(t, id)).toEqual(events);
    expect((await ana.query(api.board.thread, { board, id }))!.root.version).toBe(version);
    expect(t.published.length).toBe(published);
    expect(t.hints.at(-1)?.hint).toEqual({
      kind: "description",
      task: id,
      revision: 2,
      by: "user:ana",
    });
    expect((await versions(t, id)).map((v) => [v.kind, v.text])).toEqual([
      ["created", "First"],
      ["edit", "One two"],
    ]);
  });

  test("a new version is one board write with one event", async () => {
    const { t, ana, id } = await setup();
    const before = await eventTypes(t, id);
    await save(ana, id, "Changed", { revision: 0 });
    expect((await eventTypes(t, id)).slice(before.length)).toEqual(["task.description_edited"]);
    const [event] = await t.run(
      async (db) =>
        await db.many<{ payload: Record<string, unknown> }>(
          sql`select payload from events where type = 'task.description_edited'`,
        ),
    );
    expect(event?.payload).toMatchObject({ revision: 1 });
  });

  test("ten minutes after the version started, or another author, starts a new one", async () => {
    const { t, ana, bo, id } = await setup();
    await save(ana, id, "A1", { revision: 0 });
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await save(ana, id, "A2", { revision: 1 });
    await save(bo, id, "B1", { revision: 2 });
    expect((await versions(t, id)).map((v) => v.text)).toEqual(["First", "A1", "A2", "B1"]);
  });

  test("Keep mine in the same person's other tab keeps the other text as a version", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "Heading", { revision: 0, session: "tab1" });
    // Tab two went offline at revision 1; tab one saves on.
    await save(ana, id, "Heading A-version", { revision: 1, session: "tab1" });
    const refused = await errorOf(
      save(ana, id, "Heading B-version", { revision: 1, session: "tab2" }),
    );
    expect(refused.code).toBe("revision_conflict");
    // Compare → Keep mine: tab two saves its text against the current revision.
    await save(ana, id, "Heading B-version", { revision: 2, session: "tab2" });
    expect((await versions(t, id)).map((v) => [v.kind, v.text])).toEqual([
      ["created", "First"],
      ["edit", "Heading A-version"],
      ["edit", "Heading B-version"],
    ]);
    // Tab two's next saves continue its own version.
    await save(ana, id, "Heading B-version, more", { revision: 3, session: "tab2" });
    expect((await versions(t, id)).map((v) => v.text)).toEqual([
      "First",
      "Heading A-version",
      "Heading B-version, more",
    ]);
  });

  test("an API caller's save after its own refused draft adds a version", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "From one script", { revision: 0 });
    await errorOf(save(ana, id, "From another script", { revision: 0 }));
    await save(ana, id, "From another script", { revision: 1 });
    expect(
      (await versions(t, id)).filter((v) => v.kind !== "conflict_draft").map((v) => v.text),
    ).toEqual(["First", "From one script", "From another script"]);
  });

  test("a newly mentioned person gets one Inbox mention, not one per save", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "Ask @bo", { revision: 0 });
    await save(ana, id, "Ask @bo please", { revision: 1 });
    const rows = await t.run(
      async (db) =>
        await db.many<{ actor: string }>(
          sql`select actor from mentions where n = ${Number(id)} order by at`,
        ),
    );
    expect(rows.map((r) => r.actor)).toEqual(["user:bo"]);
    expect((await ana.query(api.taskDescription.get, { board, id })).text).toBe(
      "Ask @[user:bo] please",
    );
  });

  test("the editing hint tells the task's tabs who types", async () => {
    const { t, bo, id } = await setup();
    await bo.mutation(api.taskDescription.editing, { board, id });
    await t.finishAfterWork();
    expect(t.hints.at(-1)?.hint).toEqual({ kind: "editing", task: id, by: "user:bo" });
  });
});

describe("history", () => {
  test("lists newest first, reads one version, and restores it with its files", async () => {
    const { t, ana, id } = await setup();
    const file = await upload(t, ana, "shot.txt");
    await save(ana, id, "With ![shot](/api/files/x)", { revision: 0, attachments: [file] });
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    // The file comes off the task; the version that showed it keeps it.
    await ana.mutation(api.board.edit, { board, id, attachments: [] });
    await save(ana, id, "Without", { revision: 1 });
    const [state] = await t.run(
      async (db) => await db.many<{ state: string }>(sql`select state from files`),
    );
    expect(state?.state).toBe("ready");

    const list = await ana.query(api.taskDescription.versions, { board, id });
    expect(list.versions.map((v) => v.kind)).toEqual(["edit", "edit", "created"]);
    expect(list.versions[0]?.text).toBeUndefined();
    const withFile = list.versions[1]!;
    expect(withFile.files).toEqual([file]);
    const one = await ana.query(api.taskDescription.version, { board, id, version: withFile.id });
    expect(one.text).toBe("With ![shot](/api/files/x)");

    const restored = await save(ana, id, one.text!, { revision: 2, restoredFrom: withFile.id });
    expect(restored.description.text).toBe(one.text);
    const thread = await ana.query(api.board.thread, { board, id });
    expect(thread?.root.attachments?.map((f) => f.id)).toEqual([file]);
    const latest = (await ana.query(api.taskDescription.versions, { board, id })).versions[0];
    expect(latest).toMatchObject({ kind: "restore", restoredFrom: withFile.id });
  });

  test("Remove from task keeps the file in history, also for a task with no history yet", async () => {
    const { t, ana, bo } = await setup();
    const file = await upload(t, ana, "made.txt");
    const id = (
      await ana.mutation(api.board.createTask, {
        board,
        title: "With a file",
        description: "See ![made](/api/files/x)",
        attachments: [file],
      })
    ).task.id;
    // Any member may take a file off the task.
    await bo.mutation(api.board.edit, { board, id, attachments: [] });
    const state = async () =>
      (
        await t.run(
          async (db) =>
            await db.many<{ state: string }>(sql`select state from files where id = ${file}`),
        )
      )[0]?.state;
    expect(await state()).toBe("ready");
    expect(await versions(t, id)).toEqual([
      expect.objectContaining({ kind: "created", files: [file] }),
    ]);
    const first = (await ana.query(api.taskDescription.versions, { board, id })).versions[0]!;
    await save(ana, id, "See ![made](/api/files/x)", { revision: 0, restoredFrom: first.id });
    const thread = await ana.query(api.board.thread, { board, id });
    expect(thread?.root.attachments?.map((f) => f.id)).toEqual([file]);
  });

  test("a file attached outside a description save stays in history once removed", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "Edited", { revision: 0 });
    const file = await upload(t, ana, "report.pdf");
    // An agent attaches it through edit_message: no description save, so no version lists it yet.
    await ana.mutation(api.board.edit, { board, id, attachments: [file] });
    await ana.mutation(api.board.edit, { board, id, attachments: [] });
    const state = await t.run(
      async (db) =>
        await db.many<{ state: string }>(sql`select state from files where id = ${file}`),
    );
    expect(state[0]?.state).toBe("ready");
    expect((await versions(t, id)).at(-1)).toMatchObject({ text: "Edited", files: [file] });
  });

  test("a version continued after a file left the task keeps listing it", async () => {
    const { t, ana, id } = await setup();
    const file = await upload(t, ana, "pasted.txt");
    await save(ana, id, "One", { revision: 0, session: "s", addAttachments: [file] });
    await ana.mutation(api.board.edit, { board, id, attachments: [] });
    await save(ana, id, "One two", { revision: 1, session: "s" });
    expect((await versions(t, id)).at(-1)).toMatchObject({ text: "One two", files: [file] });
  });

  test("owners delete a version, with an audit row; never the first or the current", async () => {
    const { t, ana, bo, id } = await setup();
    await save(ana, id, "secret: hunter2", { revision: 0 });
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await save(ana, id, "no secret", { revision: 1 });
    const list = (await ana.query(api.taskDescription.versions, { board, id })).versions;
    const [current, leaked, first] = list;
    expect(
      (
        await errorOf(
          bo.mutation(api.taskDescription.deleteVersion, { board, id, version: leaked!.id }),
        )
      ).code,
    ).toBe("forbidden");
    for (const keep of [current!, first!]) {
      expect(
        (
          await errorOf(
            ana.mutation(api.taskDescription.deleteVersion, { board, id, version: keep.id }),
          )
        ).code,
      ).toBe("forbidden");
    }
    await ana.mutation(api.taskDescription.deleteVersion, { board, id, version: leaked!.id });
    expect((await versions(t, id)).map((v) => v.text)).toEqual(["First", "no secret"]);
    const audit = await t.run(
      async (db) =>
        await db.many<{ action: string; target: string; details: Record<string, unknown> }>(
          sql`select action, target, details from audit_log
              where action = 'task.description_version_deleted'`,
        ),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.target).toBe(`task:main/${id}`);
    expect(JSON.stringify(audit)).not.toContain("hunter2");
  });

  test("deleting the task deletes its history", async () => {
    const { t, ana, id } = await setup();
    await save(ana, id, "Edited", { revision: 0 });
    await ana.mutation(api.board.remove, { board, id });
    expect(await versions(t, id)).toEqual([]);
  });

  test("history keeps 200 versions, never deleting the first", async () => {
    const { t, ana, id } = await setup();
    let revision = 0;
    for (let i = 0; i < 205; i++) {
      vi.setSystemTime(Date.now() + 11 * MINUTE);
      revision = (await save(ana, id, `v${i}`, { revision })).description.revision;
    }
    const all = await versions(t, id);
    expect(all.length).toBe(201);
    expect(all[0]?.kind).toBe("created");
    expect(all.at(-1)?.text).toBe("v204");
  }, 60_000);
});

describe("editing a task root's text", () => {
  test("goes through the description: any member, one history version", async () => {
    const { t, bo, id } = await setup();
    await bo.mutation(api.board.edit, { board, id, text: "Edited by Bo" });
    expect((await versions(t, id)).map((v) => [v.kind, v.author])).toEqual([
      ["created", "user:ana"],
      ["edit", "user:bo"],
    ]);
    expect(await eventTypes(t, id)).toContain("task.description_edited");
  });

  test("an edit naming the revision it read conflicts once the description was saved", async () => {
    const { ana, bo, id } = await setup();
    const read = (await bo.query(api.board.thread, { board, id }))!.root.revision;
    // Ana types for a while: light saves, then more.
    await save(ana, id, "Ana's work", { revision: 0, session: "s1" });
    await save(ana, id, "Ana's work, more", { revision: 1, session: "s1" });
    const refused = await errorOf(
      bo.mutation(api.board.edit, { board, id, text: "Bo's old text", revision: read }),
    );
    expect(refused.code).toBe("revision_conflict");
    expect((await ana.query(api.taskDescription.get, { board, id })).text).toBe("Ana's work, more");
  });
});

describe("the HTTP API", () => {
  async function withToken() {
    const s = await setup();
    await s.t.run(async (db) => {
      await db.insert("tokens", {
        kind: "person",
        name: "agent",
        principal: "user:bo",
        hash: sha256Hex("fpt_description-bo"),
        hint: "test",
        can: null,
        createdBy: "user:bo",
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
      });
    });
    const call = async (path: string, init: RequestInit = {}) => {
      const response = await handleBoardApi(
        new Request(`https://factory.test/api/v1/boards/main/${path}`, {
          ...init,
          headers: {
            authorization: "Bearer fpt_description-bo",
            "x-board-profile": "claude",
            "content-type": "application/json",
          },
        }),
      );
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    return { ...s, call };
  }

  test("reads, saves with a revision, and answers a stale one with the current text", async () => {
    const { call, id } = await withToken();
    const read = await call(`tasks/${id}/description`);
    expect(read.body).toMatchObject({ text: "First", revision: 0 });
    const noRevision = await call(`tasks/${id}/description`, {
      method: "POST",
      body: JSON.stringify({ text: "x" }),
    });
    expect(noRevision.status).toBe(400);
    const saved = await call(`tasks/${id}/description`, {
      method: "POST",
      body: JSON.stringify({ text: "From the agent", revision: 0 }),
    });
    expect(saved.status).toBe(200);
    expect(saved.body.description).toMatchObject({
      text: "From the agent",
      revision: 1,
      editedBy: "user:bo+claude",
    });
    const stale = await call(`tasks/${id}/description`, {
      method: "POST",
      body: JSON.stringify({ text: "Old", revision: 0 }),
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({
      code: "revision_conflict",
      current: { text: "From the agent", revision: 1 },
    });
    const list = await call(`tasks/${id}/description/versions`);
    expect(list.body.versions.map((v: { kind: string }) => v.kind)).toEqual([
      "conflict_draft",
      "edit",
      "created",
    ]);
    const one = await call(`tasks/${id}/description/versions/${list.body.versions[1].id}`);
    expect(one.body.text).toBe("From the agent");
  });

  test("the token answer is the same function the viewer runs", async () => {
    const { t, id } = await withToken();
    const answer = await t.query(boardApi.description, {
      auth: { token: "fpt_description-bo", profile: null },
      board,
      id,
    });
    expect(answer.text).toBe("First");
  });
});

describe("0010_task_description_versions.sql", () => {
  test("makes each live task's current description its first version, with its files", async () => {
    const db = new PGlite({ parsers: { 20: (value: string) => Number(value) } });
    const target = {
      exec: async (text: string) => {
        await db.exec(text, { onNotice: () => undefined });
      },
      rows: async (text: string) => (await db.query<Record<string, unknown>>(text)).rows,
    };
    const all = await loadMigrations();
    await migrate(
      target,
      all.filter((m) => m.name < "0010_"),
    );
    const A = "00000000-0000-4000-8000-00000000000a";
    await db.exec(`insert into boards (id, name, key, next_message, next_seq, created_at, created_by)
      values ('${A}', 'a', 'a', 10, 1, 1, 'user:ana')`);
    const author = `'{"actor":"user:ana+claude","principal":"user:ana","profile":"claude"}'`;
    const columns = `(board_id, n, channel, title, text, author, labels, reactions, mentions,
      created_at, edited_at, deleted, revision, version, reply_count, last_post_n,
      last_activity_at, is_task)`;
    await db.exec(`insert into messages ${columns} values
      ('${A}', 1, '~tasks', 'T1', 'Brief one', ${author}, '[]', '[]', '[]', 5, null, false, 1, 1, 0, 1, 1, true),
      ('${A}', 2, '~tasks', 'T2', 'Edited', ${author}, '[]', '[]', '[]', 5, 9, false, 1, 1, 0, 2, 1, true),
      ('${A}', 3, '~tasks', '', '', ${author}, '[]', '[]', '[]', 5, null, true, 1, 1, 0, 3, 1, true),
      ('${A}', 4, 'general', 'Thread', 'Not a task', ${author}, '[]', '[]', '[]', 5, null, false, 1, 1, 0, 4, 1, false)`);
    for (const n of [1, 2, 3]) {
      await db.exec(`insert into tasks (board_id, n, channel, state, status, owner, created_by,
          needs, epoch, created_at, updated_at)
        values ('${A}', ${n}, '~tasks', 'ready', 'todo', 'user:ana', 'user:ana', '[]', 1, 5, 5)`);
    }
    await db.exec(`insert into files (id, board_id, purpose, key, name, declared_type, type, size,
        state, uploaded_by, principal, created_at)
      values ('att_aaaaaaaaaaaaaaaa', '${A}', 'attachment', 'k', 'a.png', 'image/png', 'image/png',
        1, 'ready', 'user:ana', 'user:ana', 1)`);
    await db.exec(`insert into message_files (board_id, n, file_id, position, channel, root,
        shared_by, created_at)
      values ('${A}', 1, 'att_aaaaaaaaaaaaaaaa', 0, '~tasks', 1, 'user:ana', 1)`);
    expect(await migrate(target, all)).toContain("0010_task_description_versions.sql");
    const rows = (
      await db.query<Record<string, unknown>>(
        `select task_n, kind, text, files, author, revision, started_at from task_description_versions
         order by task_n`,
      )
    ).rows;
    expect(rows).toEqual([
      {
        task_n: 1,
        kind: "created",
        text: "Brief one",
        files: ["att_aaaaaaaaaaaaaaaa"],
        author: "user:ana+claude",
        revision: 0,
        started_at: 5,
      },
      {
        task_n: 2,
        kind: "created",
        text: "Edited",
        files: [],
        author: "user:ana+claude",
        revision: 0,
        started_at: 9,
      },
    ]);
    const revisions = (
      await db.query<{ description_revision: number }>(
        "select description_revision from tasks order by n",
      )
    ).rows;
    expect(revisions.map((r) => r.description_revision)).toEqual([0, 0, 0]);
  });
});
