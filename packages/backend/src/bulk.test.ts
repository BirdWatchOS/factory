// Changing many tasks at once (docs/plans/board/04-tasks.md#changing-many-tasks-at-once): one
// call, one result per task in input order, failures that leave their task alone while the
// others change, one bulk id on the events, one publish, and Undo through a second call.
import { beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import type { GrantEntry } from "./db/rows";
import { sql } from "./db/sql";
import { handleBoardApi } from "./http";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

const board = "main";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + 24 * 60 * 60 * 1000);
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

async function addToken(
  t: Test,
  principal: string,
  secret: string,
  can: GrantEntry[] | null = null,
) {
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: principal.startsWith("service:") ? "service" : "person",
      name: secret,
      principal,
      hash: sha256Hex(secret),
      hint: "test",
      can,
      createdBy: "user:ana",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return secret;
}

async function setup(count = 3) {
  const t = await newTest();
  await addBoard(t);
  const ana = await addPerson(t, "ana", "owner");
  const bo = await addPerson(t, "bo");
  const make = async (client: TestClient, title: string) =>
    (await client.mutation(api.board.createTask, { board, title })).task;
  const tasks = [];
  for (let i = 0; i < count; i++) tasks.push(await make(ana, `Task ${i + 1}`));
  return { t, ana, bo, make, tasks, ids: tasks.map((task) => task.id) };
}

async function taskEvents(t: Test, n: string) {
  return await t.run((db) =>
    db.many<{ type: string; payload: Record<string, unknown> }>(
      sql`select type, payload from events
          where subject = ${Number(n)} and type like 'task.%' order by seq`,
    ),
  );
}

const postApi = (token: string, path: string, body: unknown) =>
  handleBoardApi(
    new Request(`https://factory.test/api/v1/boards/main/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    }),
  );

describe("one call", () => {
  test("changes status, assignee, priority and labels on many tasks, with one result each", async () => {
    const { ana, ids } = await setup();
    const { results } = await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({
        id,
        status: "in_review" as const,
        assignee: "user:bo",
        priority: "high" as const,
        labels: { add: { area: "db" } },
      })),
    });
    expect(results.map((r) => [r.id, r.ok])).toEqual(ids.map((id) => [id, true]));
    for (const result of results) {
      if (!result.ok) throw new Error("Expected ok.");
      expect(result.task.task).toMatchObject({
        status: "in_review",
        assignee: "user:bo",
        priority: "high",
      });
      expect(result.task.labels.area).toBe("db");
    }
    const removed = await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({ id, labels: { remove: ["area"] } })),
    });
    for (const result of removed.results) {
      if (!result.ok) throw new Error("Expected ok.");
      expect(result.task.labels.area).toBeUndefined();
    }
  });

  test("some fail and leave their task alone; the others change, in input order", async () => {
    const { t, ana, bo, ids } = await setup(4);
    const [a, b, c, d] = ids as [string, string, string, string];
    // b is deleted; c changed since the expect value was read; d has an assignee nobody can be.
    await ana.mutation(api.board.remove, { board, id: b });
    await bo.mutation(api.board.updateTask, { board, id: c, priority: "low" });
    const { results } = await ana.mutation(api.board.updateTasks, {
      board,
      updates: [
        { id: "999", status: "done" },
        { id: a, status: "done" },
        { id: b, status: "done" },
        { id: c, status: "done", expectPriority: "none" },
        { id: d, status: "done", assignee: "user:nobody" },
      ],
    });
    expect(results.map((r) => (r.ok ? [r.id, "ok"] : [r.id, r.error.code]))).toEqual([
      ["999", "not_found"],
      [a, "ok"],
      [b, "not_found"],
      [c, "task_changed"],
      [d, "not_assignable"],
    ]);
    const deleted = results[2]!;
    expect(!deleted.ok && deleted.error.message).toBe(`#${b} was deleted.`);
    const unknown = results[0]!;
    expect(!unknown.ok && unknown.error.message).toBe("No task #999.");
    const status = async (id: string) =>
      (await ana.query(api.board.thread, { board, id }))?.root.task?.status;
    expect(await status(a)).toBe("done");
    expect(await status(c)).toBe("todo");
    expect(await status(d)).toBe("todo");
    // The failed changes appended nothing.
    expect((await taskEvents(t, d)).map((e) => e.type)).toEqual(["task.created"]);
  });

  test("a refused label leaves the task's status as it was", async () => {
    const { t, ids } = await setup(2);
    const token = await addToken(t, "service:ci", "fsk_bulk-ci", [
      { channel: "*", can: ["read", "post"] },
    ]);
    const response = await postApi(token, "tasks/bulk", {
      updates: [
        { id: ids[0], status: "done" },
        { id: ids[1], status: "done", labels: { add: { area: "db" } } },
      ],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      results: Array<{ id: string; ok: boolean; error?: { code: string } }>;
    };
    expect(body.results.map((r) => [r.id, r.ok, r.error?.code])).toEqual([
      [ids[0], true, undefined],
      [ids[1], false, "forbidden"],
    ]);
    expect((await taskEvents(t, ids[1]!)).map((e) => e.type)).toEqual(["task.created"]);
  });

  test("labels alone need what one label change needs, and their events carry the bulk id", async () => {
    const { t, ids } = await setup(2);
    const token = await addToken(t, "service:labeler", "fsk_bulk-labeler", [
      { channel: "*", can: ["read", "label"] },
    ]);
    const response = await postApi(token, "tasks/bulk", {
      updates: ids.map((id) => ({ id, labels: { add: { area: "db" } } })),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { results: Array<{ ok: boolean }> };
    expect(body.results.map((r) => r.ok)).toEqual([true, true]);
    const events = await t.run((db) =>
      db.many<{ payload: Record<string, unknown> }>(
        sql`select payload from events where type = 'labels.changed' order by seq`,
      ),
    );
    expect(events).toHaveLength(2);
    expect(new Set(events.map((e) => e.payload.bulk)).size).toBe(1);
    expect(events[0]?.payload.bulk).toEqual(expect.any(String));
  });

  test("a label Undo with if leaves alone a task whose label changed since", async () => {
    const { ana, bo, ids } = await setup(2);
    const [a, b] = ids as [string, string];
    await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({ id, labels: { add: { area: "db" } } })),
    });
    await bo.mutation(api.board.updateTasks, {
      board,
      updates: [{ id: b, labels: { add: { area: "api" } } }],
    });
    const undo = await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({ id, labels: { remove: ["area"], if: { area: "db" } } })),
    });
    expect(undo.results.map((r) => (r.ok ? "ok" : r.error.code))).toEqual(["ok", "label_conflict"]);
    const labels = async (id: string) =>
      (await ana.query(api.board.thread, { board, id }))?.root.labels.area;
    expect([await labels(a), await labels(b)]).toEqual([undefined, "api"]);
  });

  test("a task changed since comes back as it is now", async () => {
    const { ana, bo, ids } = await setup(1);
    await bo.mutation(api.board.updateTask, { board, id: ids[0]!, assignee: "user:bo" });
    const { results } = await ana.mutation(api.board.updateTasks, {
      board,
      updates: [{ id: ids[0]!, status: "done", expectAssignee: null }],
    });
    const [result] = results;
    if (!result || result.ok) throw new Error("Expected a failure.");
    expect(result.error.code).toBe("task_changed");
    expect(result.error.task?.task?.assignee).toBe("user:bo");
  });

  test("a bad request fails the whole call with nothing changed", async () => {
    const { t, ana, ids } = await setup(2);
    const seq = async () =>
      (await t.run((db) => db.one<{ nextSeq: number }>(sql`select next_seq from boards`))).nextSeq;
    const before = await seq();
    const tooMany = Array.from({ length: 101 }, (_, i) => ({
      id: String(i + 1),
      status: "done" as const,
    }));
    for (const updates of [
      [],
      tooMany,
      [
        { id: ids[0]!, status: "done" as const },
        { id: `#${ids[0]}`, priority: "high" as const },
      ],
      [
        { id: ids[0]!, status: "done" as const },
        { id: ids[1]!, labels: { add: { "Bad Key": "x" } } },
      ],
    ]) {
      expect((await errorOf(ana.mutation(api.board.updateTasks, { board, updates }))).code).toBe(
        "invalid_request",
      );
    }
    expect(
      (
        await errorOf(
          ana.mutation(api.board.updateTasks, {
            board,
            updates: [{ id: ids[0]!, colour: "red" } as never],
          }),
        )
      ).code,
    ).toBe("invalid_request");
    expect(await seq()).toBe(before);
  });

  test("each task gets its own events with one bulk id, and the board publishes once", async () => {
    const { t, ana, ids } = await setup();
    const published = t.published.length;
    await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({
        id,
        status: "in_progress" as const,
        priority: "urgent" as const,
      })),
    });
    expect(t.published.length).toBe(published + 1);
    const bulkIds = new Set<unknown>();
    for (const id of ids) {
      const events = (await taskEvents(t, id)).slice(1);
      // In Progress with nobody assigned assigns the mover, as one by one would.
      expect(events.map((e) => e.type)).toEqual([
        "task.status_changed",
        "task.assigned",
        "task.priority_changed",
      ]);
      for (const event of events) bulkIds.add(event.payload.bulk);
    }
    expect(bulkIds.size).toBe(1);
    expect([...bulkIds][0]).toEqual(expect.any(String));
    // Each new assignment is its own Assigned item in the Inbox.
    const inbox = await ana.query(api.board.inbox, { board });
    expect(inbox.assigned.map((x) => x.root.id).toSorted()).toEqual(ids.toSorted());
  });

  test("Undo through a second call leaves alone a task changed since", async () => {
    const { ana, bo, ids } = await setup();
    const [a, b, c] = ids as [string, string, string];
    await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({ id, status: "done" as const })),
    });
    await bo.mutation(api.board.updateTask, { board, id: b, status: "in_review" });
    const undo = await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({ id, status: "todo" as const, expectStatus: "done" as const })),
    });
    expect(undo.results.map((r) => (r.ok ? "ok" : r.error.code))).toEqual([
      "ok",
      "task_changed",
      "ok",
    ]);
    const status = async (id: string) =>
      (await ana.query(api.board.thread, { board, id }))?.root.task?.status;
    expect([await status(a), await status(b), await status(c)]).toEqual([
      "todo",
      "in_review",
      "todo",
    ]);
  });

  test("changes 100 tasks in one call", async () => {
    const { ana, ids } = await setup(100);
    const started = performance.now();
    const { results } = await ana.mutation(api.board.updateTasks, {
      board,
      updates: ids.map((id) => ({ id, status: "done" as const, priority: "low" as const })),
    });
    const ms = performance.now() - started;
    expect(results.every((r) => r.ok)).toBe(true);
    // PGlite in memory, not Postgres: a rough upper bound, so a slow change shows here first.
    expect(ms).toBeLessThan(20_000);
  });
});

describe("the HTTP API", () => {
  test("POST tasks/bulk answers 200 with one result per task, even when some fail", async () => {
    const { t, ids } = await setup(2);
    const token = await addToken(t, "user:ana", "fpt_bulk-ana");
    const response = await postApi(token, "tasks/bulk", {
      updates: [
        { id: ids[0], priority: "medium" },
        { id: "404", priority: "medium" },
        { id: ids[1], priority: "medium" },
      ],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      results: Array<{ id: string; ok: boolean; task?: { task: { priority: string } } }>;
    };
    expect(body.results.map((r) => [r.id, r.ok])).toEqual([
      [ids[0], true],
      ["404", false],
      [ids[1], true],
    ]);
    expect(body.results[0]?.task?.task.priority).toBe("medium");
  });

  test("weighs one write per 10 tasks, as a batch does", async () => {
    const { t, ids } = await setup(1);
    const token = await addToken(t, "user:ana", "fpt_bulk-weigh");
    const used = () =>
      t.limiter.keys("tokenWrite").reduce((sum, key) => sum + t.limiter.used("tokenWrite", key), 0);
    const before = used();
    const updates = Array.from({ length: 25 }, (_, i) => ({
      id: String(1000 + i),
      status: "done",
    }));
    updates[0] = { id: ids[0]!, status: "done" };
    expect((await postApi(token, "tasks/bulk", { updates })).status).toBe(200);
    expect(used() - before).toBe(3);
  });
});
