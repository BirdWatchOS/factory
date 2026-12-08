import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { TASK_SCOPE } from "./lib/scope";
import { addBoard, addPerson, legacyTask, newTest } from "./test.setup";
const board = "main";
const token = "c".repeat(43);

test("migration moves a legacy task, edges and live claim while preserving the original discussion", async () => {
  const t = newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada", "owner");
  await ada.mutation(api.board.createChannel, { board, path: "eng" });
  const need = (await ada.mutation(api.board.createTask, { board, title: "Prerequisite" })).task;
  const old = await legacyTask(t, "user:ada", "eng", "Legacy brief");
  const reply = (
    await ada.mutation(api.board.post, { board, re: old.id, text: "Keep this discussion" })
  ).message;
  // A completed need lets the legacy task retain a live claim during migration.
  await ada.mutation(api.board.claim, { board, id: need.id, token });
  await ada.mutation(api.board.complete, { board, id: need.id, epoch: 1, token });
  await ada.mutation(api.board.needs, { board, id: old.id, needs: [need.id] });
  await ada.mutation(api.board.edit, { board, id: old.id, title: "Explicit legacy title" });
  const dependent = (
    await ada.mutation(api.board.createTask, { board, title: "Dependent", needs: [old.id] })
  ).task;
  const claimed = await ada.mutation(api.board.claim, { board, id: old.id, token });
  const snapshot = await t.run(async (ctx) => {
    const b = (await ctx.db.query("boards").first())!;
    const task = (await ctx.db
      .query("tasks")
      .withIndex("by_board_n", (q) => q.eq("boardId", b._id).eq("n", Number(old.id)))
      .unique())!;
    const root = (await ctx.db
      .query("messages")
      .withIndex("by_board_n", (q) => q.eq("boardId", b._id).eq("n", Number(old.id)))
      .unique())!;
    return { task, root };
  });
  expect(await t.mutation(internal.migrations.tasksOutOfChannels, { board, limit: 1 })).toEqual({
    moved: 1,
    remaining: 0,
  });
  const moved = await t.run(async (ctx) => {
    const task = (await ctx.db.get(snapshot.task._id))!;
    return {
      task,
      edges: await ctx.db.query("taskNeeds").take(100),
      oldJob: await ctx.db.system.get(snapshot.task.claim!.job!),
      newJob: await ctx.db.system.get(task.claim!.job!),
    };
  });
  expect(moved.task).toMatchObject({
    channel: TASK_SCOPE,
    needs: [Number(need.id)],
    epoch: claimed.claim.epoch,
  });
  expect(moved.task.n).not.toBe(Number(old.id));
  expect(moved.task.claim?.until).toBe(claimed.claim.until);
  expect(moved.task.claim?.job).not.toBe(snapshot.task.claim?.job);
  expect(moved.oldJob?.state.kind).toBe("canceled");
  expect(moved.newJob?.args).toEqual([
    { boardId: snapshot.task.boardId, n: moved.task.n, epoch: claimed.claim.epoch },
  ]);
  expect(moved.edges.map((e) => [e.task, e.need])).toEqual(
    expect.arrayContaining([
      [moved.task.n, Number(need.id)],
      [Number(dependent.id), moved.task.n],
    ]),
  );
  const newThread = await ada.query(api.board.thread, { board, id: String(moved.task.n) });
  expect(newThread?.root).toMatchObject({
    channel: null,
    title: "Explicit legacy title",
    text: "Legacy brief",
    createdAt: snapshot.root.createdAt,
  });
  expect(newThread?.replies).toEqual([]);
  expect(newThread?.links).toEqual([expect.objectContaining({ id: old.id, kind: "thread" })]);
  const original = await ada.query(api.board.thread, { board, id: old.id });
  expect(original?.root.task).toBeUndefined();
  expect(original?.replies.map((r) => r.id)).toEqual([reply.id]);
  expect(
    (await ada.query(api.board.thread, { board, id: dependent.id }))?.root.task?.needs,
  ).toEqual([String(moved.task.n)]);
  const events = await ada.query(api.board.events, { board, after: "main:0", all: true });
  expect(events.events.filter((e) => ["task.moved", "link.added"].includes(e.type))).toEqual([
    expect.objectContaining({
      type: "task.moved",
      subject: String(moved.task.n),
      channel: "eng",
      payload: { from: old.id, to: String(moved.task.n) },
      by: null,
    }),
    expect.objectContaining({
      type: "link.added",
      subject: String(moved.task.n),
      channel: null,
      payload: { from: String(moved.task.n), to: old.id },
      by: null,
    }),
  ]);
  const activity = await ada.query(api.board.activity, { board, all: true });
  expect(activity.rows.find((row) => row.event.type === "task.moved")?.other).toEqual({
    id: old.id,
    kind: "thread",
    title: "Explicit legacy title",
    channel: "eng",
  });
  expect(await t.mutation(internal.migrations.tasksOutOfChannels, { board })).toEqual({
    moved: 0,
    remaining: 0,
  });
});

test("migration batches, derives titles, copies deletion and backfills only live roots", async () => {
  const t = newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada", "owner");
  const a = await legacyTask(t, "user:ada", "eng", "**Derived** title");
  const b = await legacyTask(t, "user:ada", "eng", "Gone");
  await ada.mutation(api.board.remove, { board, id: b.id });
  const empty = (
    await ada.mutation(api.board.post, { board, channel: "eng", text: "Title to backfill" })
  ).message;
  const reply = (await ada.mutation(api.board.post, { board, re: empty.id, text: "Reply" }))
    .message;
  await t.run(async (ctx) => {
    for (const m of await ctx.db.query("messages").take(100))
      await ctx.db.patch(m._id, { title: undefined });
  });
  expect(await t.mutation(internal.migrations.tasksOutOfChannels, { board, limit: 1 })).toEqual({
    moved: 1,
    remaining: 1,
  });
  expect(await t.mutation(internal.migrations.tasksOutOfChannels, { board, limit: 1 })).toEqual({
    moved: 1,
    remaining: 0,
  });
  const rows = await t.run(async (ctx) => await ctx.db.query("messages").take(100));
  expect(rows.find((m) => m.channel === TASK_SCOPE && !m.deleted)?.title).toBe("Derived title");
  expect(rows.find((m) => m.channel === TASK_SCOPE && m.deleted)).toMatchObject({
    text: "",
    deletedBy: "user:ada",
    title: `#${b.id}`,
  });
  expect(rows.find((m) => m.n === Number(a.id))).toMatchObject({
    isTask: false,
    title: "Derived title",
  });
  let cursor: string | null = null,
    patched = 0,
    done = false;
  while (!done) {
    const result: { patched: number; cursor: string; isDone: boolean } = await t.mutation(
      internal.migrations.backfillTitles,
      { board, cursor, limit: 1 },
    );
    patched += result.patched;
    cursor = result.cursor;
    done = result.isDone;
  }
  expect(patched).toBe(1);
  const after = await t.run(async (ctx) => await ctx.db.query("messages").take(100));
  expect(after.find((m) => m.n === Number(empty.id))?.title).toBe("Title to backfill");
  expect(after.find((m) => m.n === Number(reply.id))?.title).toBeUndefined();
  expect(after.find((m) => m.n === Number(b.id))?.title).toBe(`#${b.id}`);
});

test("migrated private tasks are public while their original thread and move stories stay private", async () => {
  const t = newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada", "owner"),
    bo = await addPerson(t, "bo");
  await bo.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const old = await legacyTask(t, "user:bo", "vault", "Migrated work");
  await t.mutation(internal.migrations.tasksOutOfChannels, { board });
  const tasks = await ada.query(api.board.tasks, { board });
  expect(tasks.tasks).toHaveLength(1);
  const root = tasks.tasks[0]!.root;
  expect(root.channel).toBeNull();
  expect((await ada.query(api.board.thread, { board, id: root.id }))?.links).toEqual([
    { kind: "thread", private: true },
  ]);
  expect(await ada.query(api.board.thread, { board, id: old.id })).toBeNull();
  expect(
    (await ada.query(api.board.events, { board, after: "main:0", all: true })).events.filter((e) =>
      ["link.added", "task.moved"].includes(e.type),
    ),
  ).toEqual([]);
  expect(
    (await ada.query(api.board.activity, { board })).rows.filter((r) =>
      ["link.added", "task.moved"].includes(r.event.type),
    ),
  ).toEqual([]);
  expect(
    (await bo.query(api.board.events, { board, after: "main:0", all: true })).events.filter((e) =>
      ["link.added", "task.moved"].includes(e.type),
    ),
  ).toHaveLength(2);
});

test("migration re-points needs between two legacy tasks moved in one call", async () => {
  const t = newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada", "owner");
  const need = await legacyTask(t, "user:ada", "eng", "Need first");
  const dependent = await legacyTask(t, "user:ada", "eng", "Needs the first");
  await t.run(async (ctx) => {
    const b = (await ctx.db.query("boards").first())!;
    const row = (await ctx.db
      .query("tasks")
      .withIndex("by_board_n", (q) => q.eq("boardId", b._id).eq("n", Number(dependent.id)))
      .unique())!;
    await ctx.db.patch(row._id, { needs: [Number(need.id)], state: "waiting" });
    await ctx.db.insert("taskNeeds", {
      boardId: b._id,
      task: Number(dependent.id),
      need: Number(need.id),
    });
  });
  expect(await t.mutation(internal.migrations.tasksOutOfChannels, { board })).toEqual({
    moved: 2,
    remaining: 0,
  });
  const after = await t.run(async (ctx) => ({
    tasks: await ctx.db.query("tasks").take(10),
    edges: await ctx.db.query("taskNeeds").take(10),
  }));
  const newNeed = after.tasks.find((x) => x.needs.length === 0)!;
  const newDependent = after.tasks.find((x) => x.needs.length === 1)!;
  expect(after.tasks.every((x) => x.channel === TASK_SCOPE)).toBe(true);
  expect(newDependent.needs).toEqual([newNeed.n]);
  expect(after.edges.map((e) => [e.task, e.need])).toEqual([[newDependent.n, newNeed.n]]);
  const view = await ada.query(api.board.thread, { board, id: String(newDependent.n) });
  expect(view?.root.task?.needs).toEqual([String(newNeed.n)]);
});
