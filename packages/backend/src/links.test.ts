import { expect, test } from "vitest";
import { api } from "./api";
import * as boardApi from "./boardApi";
import { BoardError } from "./lib/errors";
import { sql } from "./db/sql";
import { sha256Hex } from "./lib/hash";
import { TASK_SCOPE } from "./lib/scope";
import { addBoard, addPerson, newTest } from "./test/setup";

import { handleBoardApi } from "./http";
const fetchApi = (path: string, init?: RequestInit) =>
  handleBoardApi(new Request(`https://factory.test${path}`, init));
const board = "main";
async function setup() {
  const t = await newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada", "owner");
  const bo = await addPerson(t, "bo");
  const token = "fpt_links-test";
  const boToken = "fpt_links-test-bo";
  await t.run(async (db) => {
    for (const [principal, value] of [
      ["user:ada", token],
      ["user:bo", boToken],
    ] as const) {
      await db.insert("tokens", {
        kind: "person",
        name: "test",
        principal,
        hash: sha256Hex(value),
        hint: "test",
        can: null,
        createdBy: principal,
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
      });
    }
  });
  const auth = { token, profile: null };
  const boAuth = { token: boToken, profile: null };
  const post = async (text = "Body", channel = "eng") =>
    (await ada.mutation(api.board.post, { board, channel, text })).message;
  /** The HTTP API's events from the start, as Ada sees them unless another token is given. */
  const feed = (all = false, as = auth) =>
    t.query(boardApi.events, { auth: as, board, after: "main:0", all });
  return { t, ada, bo, post, token, auth, boAuth, feed };
}
async function code(p: Promise<unknown>) {
  try {
    await p;
    return null;
  } catch (error) {
    if (error instanceof BoardError) return (error.data as { code: string }).code;
    throw error;
  }
}

test("task creation links both roots atomically and emits one link event", async () => {
  const { t, ada, post, feed } = await setup();
  const thread = await post();
  const { task } = await ada.mutation(api.board.createTask, {
    board,
    title: "Work",
    links: [thread.id, thread.id],
  });
  expect(task).toMatchObject({ channel: null, title: "Work", text: "" });
  expect((await ada.query(api.board.thread, { board, id: thread.id }))?.links).toEqual([
    expect.objectContaining({
      id: task.id,
      kind: "task",
      channel: null,
      title: "Work",
      status: "todo",
    }),
  ]);
  expect((await ada.query(api.board.thread, { board, id: task.id }))?.links).toEqual([
    expect.objectContaining({ id: thread.id, kind: "thread", channel: "eng" }),
  ]);
  expect(
    await t.run(async (db) => (await db.many(sql`select * from links limit 100`)).length),
  ).toBe(1);
  const events = await feed(true);
  expect(events.events.filter((e) => e.type === "link.added").map((e) => e.payload)).toEqual([
    { from: task.id, to: thread.id },
  ]);
  const before = await t.run(
    async (db) => (await db.many(sql`select * from messages limit 100`)).length,
  );
  expect(
    await code(ada.mutation(api.board.createTask, { board, title: "Rolled back", links: ["999"] })),
  ).toBe("message_not_found");
  expect(
    await t.run(async (db) => (await db.many(sql`select * from messages limit 100`)).length),
  ).toBe(before);
  expect(
    await code(
      ada.mutation(api.board.createTask, {
        board,
        title: "Too many",
        links: Array(11).fill(thread.id),
      }),
    ),
  ).toBe("too_large");
});

test("links refuse private, reply, deleted, missing and identical ends; duplicates and deletes are idempotent", async () => {
  const { t, ada, bo, post, feed } = await setup();
  const a = await post(),
    b = await post("Second");
  const reply = (await ada.mutation(api.board.post, { board, re: a.id, text: "Reply" })).message;
  const gone = await post("Deleted");
  await ada.mutation(api.board.remove, { board, id: gone.id });
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const secret = (await bo.mutation(api.board.post, { board, channel: "vault", text: "Secret" }))
    .message;
  for (const [to, expected] of [
    [secret.id, "message_not_found"],
    ["999", "message_not_found"],
    [reply.id, "invalid_request"],
    [gone.id, "invalid_request"],
    [a.id, "invalid_request"],
  ]) {
    expect(await code(ada.mutation(api.board.link, { board, from: a.id, to: to! }))).toBe(expected);
  }
  const first = await ada.mutation(api.board.link, { board, from: `#${a.id}`, to: Number(b.id) });
  expect(first.link).toMatchObject({ id: b.id });
  await ada.mutation(api.board.link, { board, from: b.id, to: a.id });
  expect(
    await t.run(async (db) => (await db.many(sql`select * from links limit 100`)).length),
  ).toBe(1);
  expect((await feed(true)).events.filter((e) => e.type === "link.added")).toHaveLength(1);
  expect(await ada.mutation(api.board.unlink, { board, from: a.id, to: b.id })).toEqual({
    removed: true,
  });
  expect(await ada.mutation(api.board.unlink, { board, from: a.id, to: b.id })).toEqual({
    removed: false,
  });
  expect((await feed(true)).events.filter((e) => e.type === "link.removed")).toHaveLength(1);
  await bo.mutation(api.board.link, { board, from: a.id, to: secret.id });
  expect(await code(ada.mutation(api.board.unlink, { board, from: a.id, to: secret.id }))).toBe(
    "message_not_found",
  );
  expect((await bo.query(api.board.thread, { board, id: a.id }))?.links).toHaveLength(1);
});

test("both link indexes count toward the 50 link limit", async () => {
  const { t, ada, post } = await setup();
  const low = await post("Low"),
    center = await post("Center");
  const roots: Array<{ id: string }> = [];
  for (let i = 0; i < 50; i++) roots.push(await post(`Root ${i}`));
  await t.run(async (db) => {
    const b = await db.one<{ id: string }>(sql`select id from boards limit 1`);
    await db.insert("links", {
      boardId: b.id,
      a: Number(low.id),
      b: Number(center.id),
      by: "user:ada",
      at: Date.now(),
    });
    for (const root of roots.slice(0, 49))
      await db.insert("links", {
        boardId: b.id,
        a: Number(center.id),
        b: Number(root.id),
        by: "user:ada",
        at: Date.now(),
      });
  });
  expect(
    await code(ada.mutation(api.board.link, { board, from: center.id, to: roots[49]!.id })),
  ).toBe("too_large");
  expect(
    (await ada.mutation(api.board.link, { board, from: center.id, to: low.id })).link,
  ).toMatchObject({ id: low.id });
});

test("private links redact exactly; forum summaries count links and filter by linked task state", async () => {
  const { ada, bo, post } = await setup();
  const publicThread = await post();
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const secret = (
    await bo.mutation(api.board.post, {
      board,
      channel: "vault",
      title: "Secret title",
      text: "Secret body",
    })
  ).message;
  const { task } = await bo.mutation(api.board.createTask, {
    board,
    title: "Public work",
    links: [publicThread.id, secret.id],
  });
  await bo.mutation(api.board.link, { board, from: publicThread.id, to: secret.id });
  expect((await ada.query(api.board.thread, { board, id: task.id }))?.links).toEqual([
    expect.objectContaining({ id: publicThread.id }),
    { kind: "thread", private: true },
  ]);
  expect(
    (await bo.query(api.board.thread, { board, id: task.id }))?.links.some(
      (v) => "id" in v && v.id === secret.id && v.title === "Secret title",
    ),
  ).toBe(true);
  const list = await ada.query(api.board.threads, { board });
  expect(list.threads.map((r) => r.root.id)).toEqual([publicThread.id]);
  expect(list.threads[0]).toMatchObject({
    title: "Body",
    linked: {
      taskCount: 1,
      threadCount: 0,
      privateCount: 1,
      tasks: [{ id: task.id, title: "Public work", status: "todo" }],
    },
  });
  expect(
    (await ada.query(api.board.threads, { board, status: "open" })).threads.map((r) => r.root.id),
  ).toEqual([publicThread.id]);
  expect((await ada.query(api.board.threads, { board, status: "done" })).threads).toEqual([]);
  expect(
    (await ada.query(api.board.tasks, { board, channel: "eng" })).tasks.map((r) => r.root.id),
  ).toEqual([task.id]);
  expect((await ada.query(api.board.tasks, { board, channel: "vault" })).tasks).toEqual([]);
});

test("task chat and all public outputs conceal the stored scope", async () => {
  const { t, ada, bo, post, boAuth, feed } = await setup();
  const thread = await post();
  const created = await bo.mutation(api.board.createTask, {
    board,
    title: "Quasar work",
    text: "@ada Quasar brief",
    assignee: "user:bo",
    links: [thread.id],
  });
  const { message: reply } = await bo.mutation(api.board.post, {
    board,
    re: created.task.id,
    text: "@ada Quasar reply",
  });
  const detail = await bo.query(api.board.thread, { board, id: created.task.id });
  expect(detail?.replies).toEqual([expect.objectContaining({ id: reply.id, channel: null })]);
  const outputs = [
    created,
    detail,
    await bo.query(api.board.threads, { board }),
    await bo.query(api.board.tasks, { board }),
    await bo.query(api.board.inbox, { board }),
    await bo.query(api.board.activity, { board }),
    await feed(false, boAuth),
    await bo.query(api.board.search, { board, q: "Quasar" }),
    await bo.query(api.board.sidebar, { board }),
    await bo.mutation(api.board.link, { board, from: thread.id, to: created.task.id }),
  ];
  for (const output of outputs) expect(JSON.stringify(output)).not.toContain(TASK_SCOPE);
  expect((await bo.query(api.board.tasks, { board })).tasks[0]?.root.channel).toBeNull();
  expect((await bo.query(api.board.inbox, { board })).assigned[0]?.root.channel).toBeNull();
  expect((await bo.query(api.board.search, { board, q: "Quasar" }))[0]).toMatchObject({
    channel: null,
    kind: "task",
    rootTitle: "Quasar work",
  });
  const marks = await t.run(
    async (db) =>
      await db.many<{ principal: string; channel: string }>(
        sql`select * from channel_reads limit 100`,
      ),
  );
  expect(marks.some((m) => m.channel === TASK_SCOPE)).toBe(false);
  expect(
    await t.run(async (db) =>
      (await db.many<{ path: string }>(sql`select * from channels limit 100`)).some(
        (c) => c.path === TASK_SCOPE,
      ),
    ),
  ).toBe(false);
  expect((await ada.query(api.board.channelInfo, { board, path: "eng" }))?.threadCount).toBe(1);
});

test("titles are validated, derived, editable without text or mention churn, and searchable", async () => {
  const { t, ada, auth, feed } = await setup();
  for (const title of [undefined, "   ", "line\nbreak"])
    expect(
      await code(
        ada.mutation(api.board.createTask, { board, ...(title !== undefined ? { title } : {}) }),
      ),
    ).toBe("invalid_request");
  expect(await code(ada.mutation(api.board.createTask, { board, title: "x".repeat(201) }))).toBe(
    "too_large",
  );
  for (const old of [{ channel: "eng" }, { re: "1" }])
    expect(await code(ada.mutation(api.board.createTask, { board, title: "No", ...old }))).toBe(
      "invalid_request",
    );
  expect(await code(t.mutation(boardApi.createTask, { auth, board }))).toBe("invalid_request");
  const derived = await t.mutation(boardApi.createTask, {
    auth,
    board,
    text: "**Derived** title\n\nBrief",
  });
  expect(derived.task.title).toBe("Derived title");
  const { message } = await ada.mutation(api.board.post, {
    board,
    channel: "eng",
    text: "**Opening** @bo",
  });
  expect(message.title).toBe("Opening @bo");
  const before = await t.run(
    async (db) => await db.many(sql`select * from mentions order by id limit 100`),
  );
  const edited = await ada.mutation(api.board.edit, {
    board,
    id: message.id,
    title: "  Nebulastone  ",
  });
  expect(edited).toMatchObject({ title: "Nebulastone", text: message.text, revision: 2 });
  expect(
    await t.run(async (db) => await db.many(sql`select * from mentions order by id limit 100`)),
  ).toEqual(before);
  expect((await feed()).events.find((e) => e.type === "message.edited")?.payload).toEqual({
    revision: 2,
    title: true,
  });
  expect((await ada.query(api.board.search, { board, q: "Nebulastone" }))[0]).toMatchObject({
    id: message.id,
    rootTitle: "Nebulastone",
    kind: "thread",
  });
  expect(await code(ada.mutation(api.board.edit, { board, id: message.id }))).toBe(
    "invalid_request",
  );
  expect(
    await code(
      ada.mutation(api.board.post, { board, re: message.id, title: "Reply title", text: "Reply" }),
    ),
  ).toBe("invalid_request");
  const reply = (await ada.mutation(api.board.post, { board, re: message.id, text: "Reply" }))
    .message;
  expect(reply.title).toBeUndefined();
  expect(await code(ada.mutation(api.board.edit, { board, id: reply.id, title: "No" }))).toBe(
    "invalid_request",
  );
  await ada.mutation(api.board.remove, { board, id: message.id });
  expect((await ada.query(api.board.thread, { board, id: message.id }))?.root.title).toBe("");
});

test("activity and event feeds require readable ends for link stories", async () => {
  const { ada, bo, post, feed } = await setup();
  const root = await post();
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const secret = (await bo.mutation(api.board.post, { board, channel: "vault", text: "Hidden" }))
    .message;
  await bo.mutation(api.board.link, { board, from: root.id, to: secret.id });
  expect(
    (await bo.query(api.board.activity, { board })).rows.some((r) => r.event.type === "link.added"),
  ).toBe(true);
  expect(
    (await ada.query(api.board.activity, { board })).rows.some(
      (r) => r.event.type === "link.added",
    ),
  ).toBe(false);
  expect((await feed()).events.some((e) => e.type === "link.added")).toBe(false);
  await bo.mutation(api.board.unlink, { board, from: root.id, to: secret.id });
  expect((await feed()).events.some((e) => e.type === "link.removed")).toBe(false);
});

test("HTTP supports adding and deleting links with POST and DELETE", async () => {
  const { post, token } = await setup();
  const a = await post(),
    b = await post("Other");
  const request = async (path: string, method: string, body?: unknown) =>
    await fetchApi(`/api/v1/boards/main/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const added = await request("links", "POST", { from: a.id, to: b.id });
  expect(added.status).toBe(200);
  expect(await added.json()).toMatchObject({ link: { id: b.id } });
  expect(await (await request("links/delete", "POST", { from: a.id, to: b.id })).json()).toEqual({
    removed: true,
  });
  await request("links", "POST", { from: a.id, to: b.id });
  expect(await (await request(`links?from=${a.id}&to=${b.id}`, "DELETE")).json()).toEqual({
    removed: true,
  });
  await request("links", "POST", { from: a.id, to: b.id });
  expect(await (await request("links", "DELETE", { from: a.id, to: b.id })).json()).toEqual({
    removed: true,
  });
  const created = await request("tasks", "POST", {
    title: "HTTP task",
    brief: "Alias brief",
    links: [a.id],
  });
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({
    task: { channel: null, title: "HTTP task", text: "Alias brief" },
  });
});

test("task-only grants work and linking still requires post on both readable ends", async () => {
  const { t, ada, post } = await setup();
  const thread = await post();
  const taskOnly = await ada.action(api.people.createToken, {
    kind: "service",
    name: "taskbot",
    can: [{ channel: TASK_SCOPE, can: ["post", "label"] }],
  });
  const taskAuth = { token: taskOnly.token, profile: null };
  const { task } = await t.mutation(boardApi.createTask, {
    auth: taskAuth,
    board,
    title: "Task-only service",
  });
  expect(task.channel).toBeNull();
  expect(
    (await t.query(boardApi.tasks, { auth: taskAuth, board })).tasks.map((r) => r.root.id),
  ).toEqual([task.id]);
  expect(
    await code(t.mutation(boardApi.link, { auth: taskAuth, board, from: task.id, to: thread.id })),
  ).toBe("message_not_found");
  const reader = await ada.action(api.people.createToken, {
    kind: "service",
    name: "reader",
    can: [{ channel: "*", can: ["read"] }],
  });
  expect(
    await code(
      t.mutation(boardApi.link, {
        auth: { token: reader.token, profile: null },
        board,
        from: task.id,
        to: thread.id,
      }),
    ),
  ).toBe("forbidden");
  const noPost = await t
    .mutation(boardApi.createTask, {
      auth: { token: reader.token, profile: null },
      board,
      title: "No post",
    })
    .catch((error) => error);
  expect(JSON.stringify(noPost)).not.toContain(TASK_SCOPE);
});

test("links sort open tasks before finished tasks, then threads and private rows; deleted ends disappear", async () => {
  const { ada, bo, post } = await setup();
  const root = await post("Root"),
    related = await post("Related");
  const done = (
    await ada.mutation(api.board.createTask, { board, title: "Done", links: [root.id] })
  ).task;
  await ada.mutation(api.board.updateTask, { board, id: done.id, status: "done" });
  const open = (
    await ada.mutation(api.board.createTask, { board, title: "Open", links: [root.id] })
  ).task;
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const secret = (await bo.mutation(api.board.post, { board, channel: "vault", text: "Secret" }))
    .message;
  await bo.mutation(api.board.link, { board, from: root.id, to: secret.id });
  await ada.mutation(api.board.link, { board, from: root.id, to: related.id });
  expect(
    (await ada.query(api.board.thread, { board, id: root.id }))?.links.map((v) =>
      "id" in v ? v.id : "private",
    ),
  ).toEqual([open.id, done.id, related.id, "private"]);
  expect(
    (await ada.query(api.board.threads, { board, channel: "eng" })).threads.find(
      (r) => r.root.id === root.id,
    )?.linked,
  ).toMatchObject({ taskCount: 2, threadCount: 1, privateCount: 1 });
  await ada.mutation(api.board.remove, { board, id: related.id });
  expect(
    (await ada.query(api.board.thread, { board, id: root.id }))?.links.some(
      (v) => "id" in v && v.id === related.id,
    ),
  ).toBe(false);
  expect((await ada.query(api.board.thread, { board, id: related.id }))?.links).toEqual([]);
  const reply = (await bo.mutation(api.board.post, { board, re: open.id, text: "Update" })).message;
  const activity = await ada.query(api.board.activity, { board });
  expect(activity.rows.find((r) => r.message?.id === reply.id)?.message?.kind).toBe("task");
});

test("batches derive titles, keep local blockers and link each standalone root", async () => {
  const { t, ada, auth, post } = await setup();
  const thread = await post();
  const batch = await t.mutation(boardApi.createBatch, {
    auth,
    board,
    tasks: [
      { key: "first", text: "**First** brief", links: [thread.id] },
      { text: "", title: "Second task", blockedBy: [{ key: "first" }], links: [thread.id] },
    ],
  });
  const first = batch.tasks[0]!,
    second = batch.tasks[1]!;
  expect(first).toMatchObject({
    channel: null,
    title: "First brief",
    task: { status: "todo", blockedBy: [] },
  });
  expect(second).toMatchObject({
    channel: null,
    title: "Second task",
    task: { status: "todo", blockedBy: [{ id: first.id, status: "todo" }] },
  });
  expect(
    (await ada.query(api.board.thread, { board, id: thread.id }))?.links.map((v) =>
      "id" in v ? v.id : null,
    ),
  ).toEqual([first.id, second.id]);
  expect(
    await code(
      t.mutation(boardApi.createBatch, {
        auth,
        board,
        channel: "eng",
        tasks: [{ text: "Legacy" }],
      }),
    ),
  ).toBe("invalid_request");
  expect(
    await t.run(async (db) =>
      (
        await db.many<{ path: string }>(
          sql`select * from channels order by created_at, id limit 100`,
        )
      ).map((c) => c.path),
    ),
  ).toEqual(["eng"]);
});

test("a title derived from a brief with a tab still passes the title rules", async () => {
  const { t, auth } = await setup();
  const { task } = await t.mutation(boardApi.createTask, {
    auth,
    board,
    text: "Fix\tthe build\n\nDetails",
  });
  expect(task.title).toBe("Fix the build");
});

test("linked tasks keep assignees after completion and search hits carry status", async () => {
  const { ada, post } = await setup();
  const thread = await post();
  const { task } = await ada.mutation(api.board.createTask, {
    board,
    title: "Distinctive completion",
    links: [thread.id],
  });
  const linked = async () =>
    (await ada.query(api.board.thread, { board, id: thread.id }))!.links[0];
  await ada.mutation(api.board.updateTask, { board, id: task.id, status: "in_progress" });
  expect(await linked()).toMatchObject({ assignee: "user:ada", status: "in_progress" });
  await ada.mutation(api.board.updateTask, { board, id: task.id, status: "done" });
  expect(await linked()).toMatchObject({ assignee: "user:ada", status: "done" });
  expect(await ada.query(api.board.search, { board, q: "Distinctive" })).toEqual([
    expect.objectContaining({ id: task.id, kind: "task", channel: null, status: "done" }),
  ]);
});

test("batch accepts brief and text wins, including HTTP callers", async () => {
  const { t, auth, token } = await setup();
  const result = await t.mutation(boardApi.createBatch, {
    auth,
    board,
    tasks: [
      { title: "Brief alias", brief: "Alias body" },
      { title: "Text wins", text: "Explicit body", brief: "Ignored body" },
      { title: "Empty brief" },
    ],
  });
  expect(result.tasks.map((m) => m.text)).toEqual(["Alias body", "Explicit body", ""]);
  const response = await fetchApi("/api/v1/boards/main/tasks/batch", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ tasks: [{ title: "HTTP brief", brief: "Via HTTP" }] }),
  });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ tasks: [{ text: "Via HTTP", channel: null }] });
});

test("activity includes only readable other ends for link changes", async () => {
  const { ada, bo, post } = await setup();
  const thread = await post("Readable thread");
  const { task } = await ada.mutation(api.board.createTask, {
    board,
    title: "Related task",
    links: [thread.id],
  });
  await ada.mutation(api.board.unlink, { board, from: task.id, to: thread.id });
  const changes = (await ada.query(api.board.activity, { board, all: true })).rows.filter((r) =>
    r.event.type.startsWith("link."),
  );
  expect(changes.map((r) => r.other)).toEqual([
    { id: thread.id, kind: "thread", title: "Readable thread", channel: "eng" },
    { id: thread.id, kind: "thread", title: "Readable thread", channel: "eng" },
  ]);
  await ada.mutation(api.board.link, { board, from: thread.id, to: task.id });
  const latest = (await ada.query(api.board.activity, { board, all: true })).rows[0]!;
  expect(latest.other).toEqual({
    id: task.id,
    kind: "task",
    title: "Related task",
    channel: null,
    status: "todo",
  });
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const secret = (
    await bo.mutation(api.board.post, {
      board,
      channel: "vault",
      title: "Hidden title",
      text: "Hidden body",
    })
  ).message;
  await bo.mutation(api.board.link, { board, from: task.id, to: secret.id });
  const hidden = await ada.query(api.board.activity, { board, all: true });
  expect(JSON.stringify(hidden)).not.toContain("Hidden title");
  expect(hidden.rows.some((r) => r.other?.id === secret.id)).toBe(false);
  expect((await bo.query(api.board.activity, { board, all: true })).rows[0]?.other).toMatchObject({
    id: secret.id,
    title: "Hidden title",
  });
});

test("link suggestions list the tasks of the root's linked threads and the recent roots the caller can read", async () => {
  const { ada, bo, post } = await setup();
  const thread = await post("Pricing page");
  const task = async (title: string, links: string[] = []) =>
    (await ada.mutation(api.board.createTask, { board, title, links })).task;
  const root = await task("Root", [thread.id]);
  const older = await task("Older", [thread.id]);
  const already = await task("Already linked", [thread.id, root.id]);
  const gone = await task("Gone", [thread.id]);
  await ada.mutation(api.board.remove, { board, id: gone.id });
  const newer = await task("Newer", [thread.id]);
  // A private thread Ada cannot read: its tasks are suggested to Bo only.
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const secret = (await bo.mutation(api.board.post, { board, channel: "vault", text: "Secret" }))
    .message;
  const hidden = (await bo.mutation(api.board.createTask, { board, title: "Hidden" })).task;
  await bo.mutation(api.board.link, { board, from: root.id, to: secret.id });
  await bo.mutation(api.board.link, { board, from: secret.id, to: hidden.id });
  const reply = (await ada.mutation(api.board.post, { board, re: thread.id, text: "Reply" }))
    .message;

  const suggested = await ada.query(api.board.linkSuggestions, { board, root: root.id });
  expect(suggested.related.map((r) => r.id)).toEqual([newer.id, older.id]);
  expect(suggested.related[0]).toEqual({
    id: newer.id,
    kind: "task",
    title: "Newer",
    channel: null,
    status: "todo",
  });
  expect(suggested.recent).toEqual([]);
  expect(
    (await bo.query(api.board.linkSuggestions, { board, root: root.id })).related.map((r) => r.id),
  ).toEqual([hidden.id, newer.id, older.id]);

  // Recent keeps the order sent, at most 5, and drops the root itself, replies, deleted,
  // missing and unreadable roots.
  const recent = await ada.query(api.board.linkSuggestions, {
    board,
    root: root.id,
    recent: [
      thread.id,
      root.id,
      secret.id,
      reply.id,
      gone.id,
      "99999",
      already.id,
      older.id,
      thread.id,
      newer.id,
      hidden.id,
    ],
  });
  expect(recent.recent.map((r) => r.id)).toEqual([
    thread.id,
    already.id,
    older.id,
    newer.id,
    hidden.id,
  ]);
  expect(recent.recent[0]).toEqual({
    id: thread.id,
    kind: "thread",
    title: "Pricing page",
    channel: "eng",
  });
  // With no root (the New task dialog) only recent comes back.
  expect(await ada.query(api.board.linkSuggestions, { board, recent: [older.id] })).toEqual({
    recent: [expect.objectContaining({ id: older.id })],
    related: [],
  });
});

test("a task's blockers, the tasks it blocks and its links come back with status and assignee", async () => {
  const { ada, post } = await setup();
  const thread = await post("Spec");
  const blocker = (await ada.mutation(api.board.createTask, { board, title: "Blocker" })).task;
  const task = (
    await ada.mutation(api.board.createTask, {
      board,
      title: "Task",
      blockedBy: [blocker.id],
      links: [thread.id],
    })
  ).task;
  const blocked = (
    await ada.mutation(api.board.createTask, { board, title: "Blocked", blockedBy: [task.id] })
  ).task;
  await ada.mutation(api.board.updateTask, {
    board,
    id: blocker.id,
    status: "in_progress",
    assignee: "user:ada",
  });
  await ada.mutation(api.board.link, { board, from: thread.id, to: blocker.id });
  const view = await ada.query(api.board.thread, { board, id: task.id });
  // Each blocker and blocked task comes with its assignee, when it has one.
  expect(view?.needs).toEqual([
    {
      id: blocker.id,
      title: "Blocker",
      status: "in_progress",
      channel: null,
      assignee: "user:ada",
    },
  ]);
  expect(view?.dependents).toEqual([
    { id: blocked.id, title: "Blocked", status: "todo", channel: null },
  ]);
  expect(view?.root.task?.blockedBy).toEqual([{ id: blocker.id, status: "in_progress" }]);
  // The thread shows each linked task's status and assignee.
  expect((await ada.query(api.board.thread, { board, id: thread.id }))?.links).toEqual([
    expect.objectContaining({ id: blocker.id, status: "in_progress", assignee: "user:ada" }),
    expect.objectContaining({ id: task.id, status: "todo" }),
  ]);
  // Removing a blocker from the blocked side and from the blocking side.
  await ada.mutation(api.board.setBlockers, { board, id: task.id, remove: [blocker.id] });
  await ada.mutation(api.board.setBlockers, { board, id: blocked.id, remove: [task.id] });
  const after = await ada.query(api.board.thread, { board, id: task.id });
  expect(after?.needs).toEqual([]);
  expect(after?.dependents).toEqual([]);
});
