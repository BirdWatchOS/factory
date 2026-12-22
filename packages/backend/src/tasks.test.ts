// Task statuses, assignees, priority and blockers (docs/plans/board/04-tasks.md): every move and
// who may make it, the server's moves, the list's filters, paging and counts, and what the
// removed claim protocol answers now.
import { beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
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

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (error) {
    if (error instanceof BoardError) return error.data.code;
    throw error;
  }
}

async function errorOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (error) {
    if (error instanceof BoardError) return error.data;
    throw error;
  }
  throw new Error("Expected an error.");
}

async function addToken(t: Test, principal: string, secret: string) {
  const service = principal.startsWith("service:");
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: service ? "service" : "person",
      name: secret,
      principal,
      hash: sha256Hex(secret),
      hint: "test",
      can: service ? [{ channel: "*", can: ["read", "post"] }] : null,
      createdBy: "user:ana",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return secret;
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const ana = await addPerson(t, "ana", "owner");
  const bo = await addPerson(t, "bo");
  const anaToken = await addToken(t, "user:ana", "fpt_tasks-ana");
  const ciToken = await addToken(t, "service:ci", "fsk_tasks-ci");
  const make = async (client: TestClient, title: string, extra: Record<string, unknown> = {}) =>
    (await client.mutation(api.board.createTask, { board, title, ...extra } as never)).task;
  return { t, ana, bo, anaToken, ciToken, make };
}

const fetchApi = (token: string, path: string, init: RequestInit = {}) =>
  handleBoardApi(
    new Request(`https://factory.test/api/v1/boards/main/${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers as Record<string, string> | undefined),
      },
    }),
  );
const postApi = (token: string, path: string, body: unknown, profile?: string) =>
  fetchApi(token, path, {
    method: "POST",
    body: JSON.stringify(body),
    ...(profile ? { headers: { "x-board-profile": profile } } : {}),
  });

async function taskEvents(t: Test, n: string) {
  return await t.run((db) =>
    db.many<{ type: string; payload: Record<string, unknown>; cause: string | null; by: unknown }>(
      sql`select type, payload, cause, by from events
          where subject = ${Number(n)} and type like 'task.%' order by seq`,
    ),
  );
}

describe("moves", () => {
  test("a person moves any status to any other, with the times and one event each", async () => {
    const { t, ana, make } = await setup();
    const task = await make(ana, "Fix the build");
    expect(task.task).toMatchObject({ status: "todo", priority: "none", assignee: null });
    for (const status of ["done", "backlog", "canceled", "in_review", "todo"] as const) {
      const moved = await ana.mutation(api.board.updateTask, { board, id: task.id, status });
      expect(moved.task?.status).toBe(status);
      expect(moved.task?.completedAt).toBe(status === "done" ? Date.now() : null);
      expect(moved.task?.canceledAt).toBe(status === "canceled" ? Date.now() : null);
    }
    const events = await taskEvents(t, task.id);
    expect(events.map((e) => e.type)).toEqual([
      "task.created",
      "task.status_changed",
      "task.status_changed",
      "task.status_changed",
      "task.status_changed",
      "task.assigned",
      "task.status_changed",
    ]);
    expect(events[1]!.payload).toEqual({ from: "todo", to: "done" });
  });

  test("moving to the status it has appends nothing", async () => {
    const { t, ana, make } = await setup();
    const task = await make(ana, "Same");
    const before = (await taskEvents(t, task.id)).length;
    await ana.mutation(api.board.updateTask, { board, id: task.id, status: "todo" });
    expect(await taskEvents(t, task.id)).toHaveLength(before);
  });

  test("starting an unassigned task assigns the mover's person, never a service", async () => {
    const { t, ana, anaToken, ciToken, make } = await setup();
    const task = await make(ana, "Start me");
    const started = await postApi(
      anaToken,
      `tasks/${task.id}/update`,
      { status: "in_progress" },
      "claude",
    );
    expect(started.status).toBe(200);
    expect(
      ((await started.json()) as { task: { task: { assignee: string } } }).task.task.assignee,
    ).toBe("user:ana");
    const assigned = (await taskEvents(t, task.id)).find((e) => e.type === "task.assigned")!;
    expect(assigned).toMatchObject({
      cause: "started",
      by: null,
      payload: { from: null, to: "user:ana" },
    });

    const other = await make(ana, "Service starts");
    const byService = await postApi(ciToken, `tasks/${other.id}/update`, { status: "in_review" });
    expect(byService.status).toBe(200);
    expect(
      ((await byService.json()) as { task: { task: { assignee: string | null } } }).task.task
        .assignee,
    ).toBeNull();
  });

  test("a move with an assignee given keeps that assignee", async () => {
    const { ana, make } = await setup();
    const task = await make(ana, "For bo");
    const moved = await ana.mutation(api.board.updateTask, {
      board,
      id: task.id,
      status: "in_progress",
      assignee: "user:bo",
    });
    expect(moved.task?.assignee).toBe("user:bo");
  });

  test("expect values that no longer hold answer 409 task_changed with the current task", async () => {
    const { ana, bo, make } = await setup();
    const task = await make(ana, "Contested");
    await bo.mutation(api.board.updateTask, { board, id: task.id, status: "in_progress" });
    for (const expectation of [
      { expectStatus: "todo" },
      { expectAssignee: null },
      { expectPriority: "high" },
    ]) {
      const error = await errorOf(
        ana.mutation(api.board.updateTask, {
          board,
          id: task.id,
          status: "done",
          ...expectation,
        } as never),
      );
      expect(error.code).toBe("task_changed");
      expect(error.status).toBe(409);
      expect(error.current).toMatchObject({
        id: task.id,
        task: { status: "in_progress", assignee: "user:bo" },
      });
    }
    const moved = await ana.mutation(api.board.updateTask, {
      board,
      id: task.id,
      status: "done",
      expectStatus: "in_progress",
      expectAssignee: "user:bo",
      expectPriority: "none",
    });
    expect(moved.task?.status).toBe("done");
  });

  test("a bad status or priority answers 400, and a deleted task refuses moves", async () => {
    const { ana, make } = await setup();
    const task = await make(ana, "Strict");
    expect(
      await codeOf(ana.mutation(api.board.updateTask, { board, id: task.id, status: "ready" })),
    ).toBe("invalid_status");
    expect(
      await codeOf(ana.mutation(api.board.updateTask, { board, id: task.id, priority: "p1" })),
    ).toBe("invalid_priority");
    expect(
      await codeOf(ana.mutation(api.board.createTask, { board, title: "x", status: "failed" })),
    ).toBe("invalid_status");
    await ana.mutation(api.board.remove, { board, id: task.id });
    expect(
      await codeOf(ana.mutation(api.board.updateTask, { board, id: task.id, status: "todo" })),
    ).toBe("message_deleted");
  });

  test("a rename checks the revision it started from", async () => {
    const { ana, bo, make } = await setup();
    const task = await make(ana, "Old title");
    const renamed = await bo.mutation(api.board.updateTask, {
      board,
      id: task.id,
      title: "New title",
      titleRevision: task.revision,
    });
    expect(renamed.title).toBe("New title");
    expect(
      await codeOf(
        ana.mutation(api.board.updateTask, {
          board,
          id: task.id,
          title: "Stale",
          titleRevision: task.revision,
        }),
      ),
    ).toBe("revision_conflict");
  });
});

describe("assignees", () => {
  test("only a person listed on the board, never an agent, a service or a deactivated person", async () => {
    const { t, ana, make } = await setup();
    const task = await make(ana, "Who");
    for (const assignee of ["user:ana+claude", "service:ci", "user:nobody", "ana+claude"]) {
      expect(
        await codeOf(ana.mutation(api.board.updateTask, { board, id: task.id, assignee })),
        assignee,
      ).toBe("not_assignable");
    }
    await t.run((db) => db.exec(sql`update people set disabled_at = 1 where handle = 'bo'`));
    expect(
      await codeOf(ana.mutation(api.board.updateTask, { board, id: task.id, assignee: "user:bo" })),
    ).toBe("not_assignable");
    const set = await ana.mutation(api.board.updateTask, { board, id: task.id, assignee: "@ana" });
    expect(set.task?.assignee).toBe("user:ana");
    const cleared = await ana.mutation(api.board.updateTask, {
      board,
      id: task.id,
      assignee: null,
    });
    expect(cleared.task?.assignee).toBeNull();
    expect(
      (await taskEvents(t, task.id))
        .filter((e) => e.type === "task.assigned")
        .map((e) => e.payload),
    ).toEqual([
      { from: null, to: "user:ana" },
      { from: "user:ana", to: null },
    ]);
  });
});

describe("priority", () => {
  test("set and cleared, with task.priority_changed in the history", async () => {
    const { ana, make } = await setup();
    const task = await make(ana, "Hot", { priority: "urgent" });
    expect(task.task?.priority).toBe("urgent");
    await ana.mutation(api.board.updateTask, { board, id: task.id, priority: "none" });
    const thread = await ana.query(api.board.thread, { board, id: task.id });
    expect(thread?.root.task?.priority).toBe("none");
    expect(thread?.taskEvents?.map((e) => [e.type, e.payload])).toEqual([
      ["task.priority_changed", { from: "urgent", to: "none" }],
      ["task.created", { status: "todo", assignee: null, priority: "urgent", blockedBy: [] }],
    ]);
  });

  test("label changes show in the task's history beside its task events", async () => {
    const { ana, make } = await setup();
    const task = await make(ana, "Labelled");
    await ana.mutation(api.board.labels, { board, id: task.id, set: { e2e: "status" } });
    await ana.mutation(api.board.labels, {
      board,
      id: task.id,
      set: { e2e: "recheck" },
      unset: [],
    });
    const thread = await ana.query(api.board.thread, { board, id: task.id });
    expect(thread?.taskEvents?.map((e) => [e.type, e.payload])).toEqual([
      ["labels.changed", { set: { e2e: "recheck" }, unset: [] }],
      ["labels.changed", { set: { e2e: "status" }, unset: [] }],
      ["task.created", { status: "todo", assignee: null, priority: "none", blockedBy: [] }],
    ]);
  });

  test("sorts Urgent first and No priority last, with counts per priority", async () => {
    const { ana, make } = await setup();
    const none = await make(ana, "None");
    const low = await make(ana, "Low", { priority: "low" });
    const urgent = await make(ana, "Urgent", { priority: "urgent" });
    const high = await make(ana, "High", { priority: "high" });
    const list = await ana.query(api.board.tasks, { board, sort: "priority" });
    expect(list.tasks.map((x) => x.root.id)).toEqual([urgent.id, high.id, low.id, none.id]);
    expect(list.priorityCounts).toEqual({ none: 1, urgent: 1, high: 1, medium: 0, low: 1 });
    const urgentOnly = await ana.query(api.board.tasks, { board, priority: "urgent,high" });
    expect(urgentOnly.tasks.map((x) => x.root.id).sort()).toEqual([urgent.id, high.id].sort());
    // Priority counts leave the priority filter out; status counts follow it.
    expect(urgentOnly.priorityCounts.low).toBe(1);
    expect(urgentOnly.counts.todo).toBe(2);
  });
});

describe("blockers", () => {
  test("add and remove, refuse cycles, the limit and unreadable tasks; Done is still allowed", async () => {
    const { t, ana, make } = await setup();
    const first = await make(ana, "First");
    const second = await make(ana, "Second", { blockedBy: [first.id] });
    expect(second.task?.blockedBy).toEqual([{ id: first.id, status: "todo" }]);
    const firstView = await ana.query(api.board.thread, { board, id: first.id });
    expect(firstView?.root.task?.blocking).toBe(1);
    expect(
      await codeOf(ana.mutation(api.board.setBlockers, { board, id: first.id, add: [second.id] })),
    ).toBe("invalid_needs");
    expect(
      await codeOf(ana.mutation(api.board.setBlockers, { board, id: first.id, add: [first.id] })),
    ).toBe("invalid_needs");
    expect(
      await codeOf(ana.mutation(api.board.setBlockers, { board, id: first.id, add: ["999"] })),
    ).toBe("invalid_needs");
    const many = [];
    for (let i = 0; i < 21; i++) many.push((await make(ana, `Blocker ${i}`)).id);
    expect(
      await codeOf(ana.mutation(api.board.setBlockers, { board, id: first.id, add: many })),
    ).toBe("invalid_needs");
    // A blocker never stops a move.
    const done = await ana.mutation(api.board.updateTask, { board, id: second.id, status: "done" });
    expect(done.task?.status).toBe("done");
    const removed = await ana.mutation(api.board.setBlockers, {
      board,
      id: second.id,
      remove: [first.id],
      add: [many[0]!],
    });
    expect(removed.task?.blockedBy).toEqual([{ id: many[0], status: "todo" }]);
    expect((await taskEvents(t, second.id)).at(-1)).toMatchObject({
      type: "task.blockers_changed",
      payload: { added: [many[0]], removed: [first.id] },
    });
    const rows = await t.run((db) =>
      db.many<{ need: number }>(sql`select need from task_needs where task = ${Number(second.id)}`),
    );
    expect(rows.map((r) => String(r.need))).toEqual([many[0]]);
  });

  test("a cycle through a Done task is refused, since Done may move back", async () => {
    const { ana, make } = await setup();
    const a = await make(ana, "A");
    const b = await make(ana, "B", { blockedBy: [a.id] });
    const c = await make(ana, "C", { blockedBy: [b.id] });
    await ana.mutation(api.board.updateTask, { board, id: b.id, status: "done" });
    expect(
      await codeOf(ana.mutation(api.board.setBlockers, { board, id: a.id, add: [c.id] })),
    ).toBe("invalid_needs");
    // The error says why, so the link picker can show it beside the task.
    await expect(
      ana.mutation(api.board.setBlockers, { board, id: a.id, add: [c.id] }),
    ).rejects.toThrow(`Would make a loop: #${a.id} already blocks #${c.id}`);
  });

  test("the blocked filter lists tasks with an open blocker", async () => {
    const { ana, make } = await setup();
    const first = await make(ana, "First");
    const second = await make(ana, "Second", { blockedBy: [first.id] });
    expect(
      (await ana.query(api.board.tasks, { board, blocked: true })).tasks.map((x) => x.root.id),
    ).toEqual([second.id]);
    await ana.mutation(api.board.updateTask, { board, id: first.id, status: "done" });
    expect((await ana.query(api.board.tasks, { board, blocked: true })).tasks).toEqual([]);
  });

  test("deleting a task cancels it and removes its relations both ways", async () => {
    const { t, ana, make } = await setup();
    const first = await make(ana, "First");
    const middle = await make(ana, "Middle", { blockedBy: [first.id] });
    const last = await make(ana, "Last", { blockedBy: [middle.id] });
    await ana.mutation(api.board.remove, { board, id: middle.id });
    const lastView = await ana.query(api.board.thread, { board, id: last.id });
    expect(lastView?.root.task?.blockedBy).toEqual([]);
    expect((await ana.query(api.board.thread, { board, id: first.id }))?.root.task?.blocking).toBe(
      0,
    );
    expect((await taskEvents(t, middle.id)).at(-1)).toMatchObject({
      type: "task.canceled",
      cause: "deleted",
      by: null,
    });
    const rows = await t.run((db) => db.many(sql`select * from task_needs`));
    expect(rows).toEqual([]);
  });
});

describe("the task list", () => {
  test("defaults to active tasks, with counts per status following the other filters", async () => {
    const { ana, bo, make } = await setup();
    const todo = await make(ana, "Todo");
    const backlog = await make(ana, "Backlog", { status: "backlog" });
    const review = await make(bo, "Review", { status: "in_review", assignee: "user:bo" });
    await make(ana, "Done", { status: "done" });
    const list = await ana.query(api.board.tasks, { board });
    expect(list.tasks.map((x) => x.root.id).sort()).toEqual([todo.id, review.id].sort());
    expect(list.counts).toEqual({
      backlog: 1,
      todo: 1,
      in_progress: 0,
      in_review: 1,
      done: 1,
      canceled: 0,
      active: 2,
      all: 4,
    });
    expect((await ana.query(api.board.tasks, { board, status: "open" })).tasks).toHaveLength(3);
    expect(
      (await ana.query(api.board.tasks, { board, status: "backlog" })).tasks.map((x) => x.root.id),
    ).toEqual([backlog.id]);
    const mine = await bo.query(api.board.tasks, { board, assignee: "me", status: "all" });
    expect(mine.tasks.map((x) => x.root.id)).toEqual([review.id]);
    expect(mine.counts.all).toBe(1);
    expect((await ana.query(api.board.tasks, { board, assignee: "none" })).tasks).toHaveLength(1);
    expect(
      (await ana.query(api.board.tasks, { board, creator: "user:bo", status: "all" })).tasks,
    ).toHaveLength(1);
    expect((await ana.query(api.board.tasks, { board, run: "active" })).tasks).toEqual([]);
  });

  test("each status pages on its own next, and q finds a task past the first page", async () => {
    const { ana, make } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.push((await make(ana, i === 0 ? "Zebra needle" : `Task ${i}`)).id);
      vi.setSystemTime(Date.now() + 1000);
    }
    await make(ana, "Other", { status: "backlog" });
    const seen: string[] = [];
    let next: string | undefined;
    for (;;) {
      const page = await ana.query(api.board.tasks, {
        board,
        status: "todo",
        limit: 3,
        ...(next ? { next } : {}),
      });
      expect(page.counts.todo).toBe(7);
      seen.push(...page.tasks.map((x) => x.root.id));
      if (!page.next) break;
      next = page.next;
    }
    expect(seen).toEqual([...ids].reverse());
    const found = await ana.query(api.board.tasks, { board, q: "zebra", limit: 1 });
    expect(found.tasks.map((x) => x.root.id)).toEqual([ids[0]]);
    expect(found.counts.todo).toBe(1);
    // Find tasks matches word starts as you type, as in Linear.
    await make(ana, "Bulk e2e-p4-a regression");
    for (const typed of [
      "z",
      "b",
      "zeb",
      "zebra nee",
      "bul",
      '"bul',
      '"zebra ne',
      "regress",
      "e2e-p",
      "e2e-p4-a bu",
    ]) {
      const partial = await ana.query(api.board.tasks, { board, q: typed, limit: 5 });
      expect(partial.tasks.length, typed).toBe(1);
    }
    for (const typed of ["ulk", '"zebra ne"', '"bul"']) {
      const none = await ana.query(api.board.tasks, { board, q: typed, limit: 5 });
      expect(none.tasks, typed).toEqual([]);
    }
    expect(await codeOf(ana.query(api.board.tasks, { board, next: "nonsense" }))).toBe(
      "invalid_cursor",
    );
    expect(await codeOf(ana.query(api.board.tasks, { board, status: "ready" }))).toBe(
      "invalid_status",
    );
  });
});

describe("the removed claim protocol", () => {
  test.each([
    ["tasks/claim", "To start work"],
    ["tasks/1/claim", "To start work"],
    ["tasks/1/renew", "nothing to renew or release"],
    ["tasks/1/release", "nothing to renew or release"],
    ["tasks/1/complete", '{"status":"done"}'],
    ["tasks/1/fail", "Post why in the task's chat"],
    ["tasks/1/block", "@mention the person"],
    ["tasks/1/unblock", "@mention the person"],
    ["tasks/1/reopen", '{"status":"todo"}'],
    ["tasks/1/cancel", '{"status":"canceled"}'],
    ["tasks/1/assign", '{"assignee":"user:<handle>"}'],
    ["tasks/1/needs", "tasks/<id>/blockers"],
  ])("POST %s answers 410 removed, naming what to use", async (path, words) => {
    const { anaToken } = await setup();
    const response = await postApi(anaToken, path, {});
    expect(response.status).toBe(410);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("removed");
    expect(body.error.message).toContain(words);
  });

  test.each([
    [{ claim: true }, "Set status"],
    [{ lease: 60 }, "Set status"],
    [{ token: "x".repeat(43) }, "Set status"],
    [{ for: "user:ana" }, "use assignee"],
    [{ needs: ["1"] }, "use blockedBy"],
  ])("POST tasks with %o answers 400 removed", async (field, words) => {
    const { anaToken } = await setup();
    const response = await postApi(anaToken, "tasks", { title: "Old caller", ...field });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error).toMatchObject({ code: "removed" });
    expect(body.error.message).toContain(words);
  });

  test.each([
    ["state=ready", "status"],
    ["claimedBy=user:ana", "assignee"],
    ["for=user:ana", "assignee"],
    ["owner=user:ana", "creator"],
    ["cursor=abc", "next"],
  ])("GET tasks?%s answers 400 naming the new parameter", async (query, word) => {
    const { anaToken } = await setup();
    const response = await fetchApi(anaToken, `tasks?${query}`);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("invalid_request");
    expect(body.error.message).toContain(`use ${word}`);
  });

  test("GET threads?state= answers 400 naming status", async () => {
    const { anaToken } = await setup();
    const response = await fetchApi(anaToken, "threads?state=ready");
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("invalid_request");
    expect(body.error.message).toContain("use status");
  });

  test("a create retried across the release replays the task as it is now, without the claim", async () => {
    const { t, ana } = await setup();
    const first = await ana.mutation(api.board.createTask, {
      board,
      title: "Retried",
      idempotencyKey: "k-old",
    });
    // The answer the old build stored: the old task shape, and a claim with its token.
    await t.run((db) =>
      db.exec(
        sql`update idempotency set response = ${JSON.stringify({
          task: { id: first.task.id, channel: "~tasks", task: { state: "claimed" } },
          claim: { epoch: 1, token: "secret", until: 1 },
          warnings: [],
        })}::jsonb where key = 'k-old'`,
      ),
    );
    const again = await ana.mutation(api.board.createTask, {
      board,
      title: "Retried",
      idempotencyKey: "k-old",
    });
    expect(again).toMatchObject({ replayed: true, task: { id: first.task.id } });
    expect(again.task.task).toMatchObject({ status: "todo" });
    expect("claim" in again).toBe(false);
    const count = await t.run((db) =>
      db.one<{ n: number }>(sql`select count(*)::int as n from tasks`),
    );
    expect(count.n).toBe(1);
  });

  test("a claim the old build wrote never shows its token hash", async () => {
    const { t, ana, anaToken, make } = await setup();
    const task = await make(ana, "Claimed by the old build");
    const cursor = (await ana.query(api.board.tasks, { board })).cursor;
    await t.run(async (db) => {
      const b = await db.one<{ id: string; nextSeq: number }>(sql`select id, next_seq from boards`);
      await db.exec(sql`insert into events (board_id, seq, type, at, by, subject, channel, payload)
        values (${b.id}, ${b.nextSeq}, 'task.claimed', ${Date.now()}, null, ${Number(task.id)},
          '~tasks', ${JSON.stringify({ epoch: 1, actor: "user:ana", tokenSha256: "abc" })}::jsonb)`);
      await db.exec(sql`update boards set next_seq = next_seq + 1`);
    });
    const events = await t.query(boardApi.events, {
      auth: { token: anaToken, profile: null },
      board,
      after: cursor,
    });
    const claimed = events.events.find((e) => e.type === "task.claimed");
    expect(claimed?.payload).toEqual({ epoch: 1, actor: "user:ana" });
    const thread = await ana.query(api.board.thread, { board, id: task.id });
    expect(JSON.stringify(thread?.taskEvents)).not.toContain("tokenSha256");
  });

  test("the HTTP API's update and blockers routes, with the current task on a 409", async () => {
    const { ana, anaToken, make } = await setup();
    const first = await make(ana, "First");
    const second = await make(ana, "Second");
    const blockers = await postApi(anaToken, `tasks/${second.id}/blockers`, { add: [first.id] });
    expect(blockers.status).toBe(200);
    const conflict = await postApi(anaToken, `tasks/${second.id}/update`, {
      status: "done",
      expectStatus: "backlog",
    });
    expect(conflict.status).toBe(409);
    const body = (await conflict.json()) as {
      error: { code: string; current: { task: { status: string; blockedBy: unknown } } };
    };
    expect(body.error.code).toBe("task_changed");
    expect(body.error.current.task).toMatchObject({
      status: "todo",
      blockedBy: [{ id: first.id, status: "todo" }],
    });
  });
});

describe("converted events", () => {
  test("never make the inbox unread, show in Activity only with all, and never wake eventsAfter", async () => {
    const { t, ana, bo, anaToken, make } = await setup();
    const task = await make(bo, "Converted", { assignee: "user:ana" });
    await ana.mutation(api.board.markThreadRead, { board, root: task.id, through: task.id });
    const cursor = (await ana.query(api.board.tasks, { board })).cursor;
    vi.setSystemTime(Date.now() + 1000);
    await t.run(async (db) => {
      const b = await db.one<{ id: string; nextSeq: number }>(sql`select id, next_seq from boards`);
      await db.exec(sql`insert into events (board_id, seq, type, at, by, subject, channel, payload, cause)
        values (${b.id}, ${b.nextSeq}, 'task.status_changed', ${Date.now()}, null, ${Number(task.id)},
          '~tasks', ${JSON.stringify({ from: null, to: "todo" })}::jsonb, 'converted')`);
      await db.exec(sql`update boards set next_seq = next_seq + 1`);
    });
    const inbox = await ana.query(api.board.inbox, { board });
    expect(inbox.assigned.map((x) => [x.root.id, x.unread])).toEqual([[task.id, false]]);
    expect((await ana.query(api.board.sidebar, { board })).unreadAssigned).toBe(0);
    const activity = await ana.query(api.board.activity, { board });
    expect(activity.rows.some((r) => r.event.cause === "converted")).toBe(false);
    const all = await ana.query(api.board.activity, { board, all: true });
    expect(all.rows.some((r) => r.event.cause === "converted")).toBe(true);
    const events = await t.query(boardApi.events, {
      auth: { token: anaToken, profile: null },
      board,
      after: cursor,
    });
    expect(events.events.some((e) => e.cause === "converted")).toBe(false);
  });

  test("a move by someone else makes an assigned task unread until it is read", async () => {
    const { ana, bo, make } = await setup();
    const task = await make(ana, "Mine", { assignee: "user:ana" });
    await ana.mutation(api.board.markThreadRead, { board, root: task.id, through: task.id });
    expect((await ana.query(api.board.inbox, { board })).assigned[0]?.unread).toBe(false);
    vi.setSystemTime(Date.now() + 1000);
    await bo.mutation(api.board.updateTask, { board, id: task.id, status: "in_review" });
    expect((await ana.query(api.board.inbox, { board })).assigned[0]?.unread).toBe(true);
    expect((await ana.query(api.board.sidebar, { board })).unreadAssigned).toBe(1);
    vi.setSystemTime(Date.now() + 1000);
    await ana.mutation(api.board.markThreadRead, { board, root: task.id, through: task.id });
    expect((await ana.query(api.board.inbox, { board })).assigned[0]?.unread).toBe(false);
    // Her own move never makes it unread.
    vi.setSystemTime(Date.now() + 1000);
    await ana.mutation(api.board.updateTask, { board, id: task.id, status: "done" });
    expect((await ana.query(api.board.inbox, { board })).assigned).toEqual([]);
  });
});
