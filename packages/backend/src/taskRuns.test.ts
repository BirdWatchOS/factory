// Task runs on the server (D150, D155, D156; docs/plans/board/04-tasks.md, "Send to agent"): who
// may send, the run's record and its states, the server's status moves, the outcome table of a
// chat turn's end, replies, Stop and the stops from task changes, the backstop, and the run
// token's scope on every route. Machines only: no sandbox, no API key (O80).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import type { TaskRun } from "./db/rows";
import { sql } from "./db/sql";
import { handleBoardApi } from "./http";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { setTaskRunHooks } from "./lib/taskRuns";
import { boardTopic } from "./realtime";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

const board = "main";
const MACHINE = "6f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c11";
const OTHER_MACHINE = "7f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c12";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + 24 * 60 * 60 * 1000);
  vi.stubEnv("TASK_RUNS_ENABLED", "1");
  return () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  };
});

const stopped: string[] = [];
const replies: Array<{ board: string; task: number; n: number }> = [];
beforeEach(() => {
  stopped.length = 0;
  replies.length = 0;
  setTaskRunHooks({
    stopSession: async (sessionId) => {
      stopped.push(sessionId);
    },
    replied: async (reply) => {
      replies.push(reply);
    },
  });
});
afterEach(() => setTaskRunHooks({}));

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (error) {
    if (error instanceof BoardError) return error.data.code;
    throw error;
  }
}

async function addMachine(t: Test, owner: string, machineId = MACHINE, name = "Maya's box") {
  await t.run(async (db) => {
    await db.insert("machines", {
      machineId,
      owner,
      name,
      machineProvider: "google-cloud",
      instance: `factory-${machineId}`,
      zone: "us-east1-b",
      secretVersion: 1,
      enrolledAt: Date.now(),
      createdBy: "user:toan",
      createdAt: Date.now(),
      deletedAt: null,
    });
  });
}

async function addToken(t: Test, principal: string, secret: string) {
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: secret,
      principal,
      hash: sha256Hex(secret),
      hint: "test",
      can: null,
      createdBy: principal,
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return secret;
}

interface Setup {
  t: Test;
  maya: TestClient;
  toan: TestClient;
  task: { id: string };
}

async function setup(): Promise<Setup> {
  const t = await newTest();
  await addBoard(t);
  const maya = await addPerson(t, "maya", "member", "Maya Chen");
  const toan = await addPerson(t, "toan", "owner", "Toan Nguyen");
  await addMachine(t, "user:maya");
  const task = (await maya.mutation(api.board.createTask, { board, title: "Pricing copy" })).task;
  return { t, maya, toan, task };
}

async function send(s: Setup, extra: Record<string, unknown> = {}) {
  return await s.maya.mutation(api.taskRuns.start, {
    board,
    task: s.task.id,
    machineId: MACHINE,
    ...extra,
  } as never);
}

async function runRow(t: Test, id: string): Promise<TaskRun> {
  return await t.run(
    async (db) => (await db.maybe<TaskRun>(sql`select * from task_runs where id = ${id}::uuid`))!,
  );
}

async function taskOf(s: Setup, id = s.task.id) {
  const thread = await s.maya.query(api.board.thread, { board, id } as never);
  return thread!.root.task!;
}

async function eventTypes(t: Test, n: string): Promise<string[]> {
  return await t.run(async (db) =>
    (
      await db.many<{ type: string }>(
        sql`select type from events where subject = ${Number(n)} order by seq`,
      )
    ).map((e) => e.type),
  );
}

const fetchApi = (path: string, token: string, init: RequestInit = {}) =>
  handleBoardApi(
    new Request(`https://factory.test/api/v1/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers as Record<string, string> | undefined),
      },
    }),
  );

async function body(
  response: Response,
): Promise<{ error?: { code: string } } & Record<string, unknown>> {
  return (await response.json()) as never;
}

/** A started run and a token for it, as the workflow's start step makes one. */
async function startedRun(s: Setup, extra: Record<string, unknown> = {}) {
  const started = await send(s, extra);
  const minted = await s.t.mutation(api.taskRuns.mintToken, {
    run: started.turn.run,
    turnId: started.turn.turnId,
  });
  return { ...started, token: minted.token };
}

describe("who may send", () => {
  test("a member with no machine is refused, and the options call says so", async () => {
    const s = await setup();
    const options = await s.toan.query(api.taskRuns.options, { board, task: s.task.id });
    expect(options.machines).toEqual([]);
    expect(options.enabled).toBe(true);
    expect(
      await codeOf(s.toan.mutation(api.taskRuns.start, { board, task: s.task.id } as never)),
    ).toBe("no_machine");
  });

  test("a member with a machine sends: In Progress, assigned, task.run_started", async () => {
    const s = await setup();
    const { run, turn } = await send(s, { note: "Keep it short." });
    expect(run.state).toBe("starting");
    expect(run.sender).toBe("user:maya");
    expect(run.actor).toBe("user:maya+task-run");
    expect(run.host).toBe("machine");
    expect(run.authMethod).toBe("subscription");
    expect(run.machineId).toBe(MACHINE);
    expect(turn.text).toContain(`task #${s.task.id}`);
    expect(turn.text).toContain("Maya Chen (@[user:maya])");
    expect(turn.text.length).toBeLessThan(4000);
    const task = await taskOf(s);
    expect(task.status).toBe("in_progress");
    expect(task.assignee).toBe("user:maya");
    expect(task.run?.id).toBe(run.id);
    expect(await eventTypes(s.t, s.task.id)).toEqual(
      expect.arrayContaining(["task.run_started", "task.status_changed", "task.assigned"]),
    );
    const thread = await s.maya.query(api.board.thread, { board, id: s.task.id } as never);
    expect(thread!.replies.map((r) => r.text)).toContain("Note for Claude: Keep it short.");
    const session = await s.t.run(
      async (db) =>
        (await db.maybe<{ kind: string; continueLimit: number; authMethod: string }>(
          sql`select kind, continue_limit, auth_method from harness_sessions
              where session_id = ${turn.sessionId}`,
        ))!,
    );
    expect(session).toEqual({ kind: "task", continueLimit: 1, authMethod: "subscription" });
    await s.t.finishAfterWork();
    expect(s.t.hints.map((h) => h.hint)).toContainEqual({
      kind: "run",
      task: s.task.id,
      run: run.id,
      state: "starting",
      tool: null,
    });
  });

  test("the sandbox and the API key are refused (machines only, O80)", async () => {
    const s = await setup();
    expect(await codeOf(send(s, { host: "sandbox" }))).toBe("invalid_request");
    expect(await codeOf(send(s, { authMethod: "api_key" }))).toBe("invalid_request");
  });

  test("the kill switch is off unless TASK_RUNS_ENABLED=1", async () => {
    const s = await setup();
    vi.stubEnv("TASK_RUNS_ENABLED", "");
    expect(await codeOf(send(s))).toBe("runs_disabled");
    expect((await s.maya.query(api.taskRuns.options, { board, task: s.task.id })).enabled).toBe(
      false,
    );
  });

  test("availability says whether the switch is on, and lists only your own machines", async () => {
    const s = await setup();
    expect(await s.maya.query(api.taskRuns.availability, {})).toEqual({
      enabled: true,
      machines: [{ machineId: MACHINE, name: "Maya's box" }],
    });
    expect(await s.toan.query(api.taskRuns.availability, {})).toEqual({
      enabled: true,
      machines: [],
    });
    vi.stubEnv("TASK_RUNS_ENABLED", "");
    expect((await s.maya.query(api.taskRuns.availability, {})).enabled).toBe(false);
  });

  test("one open run per task, and none on a finished task", async () => {
    const s = await setup();
    await send(s);
    expect(await codeOf(send(s))).toBe("run_active");
    const done = (await s.maya.mutation(api.board.createTask, { board, title: "Old" })).task;
    await s.maya.mutation(api.board.updateTask, { board, id: done.id, status: "done" } as never);
    expect(
      await codeOf(
        s.maya.mutation(api.taskRuns.start, { board, task: done.id, machineId: MACHINE } as never),
      ),
    ).toBe("task_finished");
  });

  test("another person's machine cannot be picked", async () => {
    const s = await setup();
    await addMachine(s.t, "user:toan", OTHER_MACHINE, "Toan's box");
    expect(await codeOf(send(s, { machineId: OTHER_MACHINE }))).toBe("machine_deleted");
  });

  test("no spend check exists (D156): there is no spend_limit", async () => {
    const s = await setup();
    const started = await send(s);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: started.turn.run,
      turnId: started.turn.turnId,
      turn: { outcome: "completed", costUsd: 999 },
    });
    expect(await codeOf(send(s))).toBe(null);
  });
});

describe("ending a run", () => {
  async function postAsRun(s: Setup, token: string) {
    const response = await fetchApi(`boards/${board}/messages`, token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: "Starting on the copy." }),
    });
    expect(response.status).toBe(201);
  }

  test("completed after board activity: In Review, task.run_ended, no reply", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    await postAsRun(s, token);
    const replyCount = (await s.maya.query(api.board.thread, { board, id: s.task.id } as never))!
      .replies.length;
    const { next } = await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed", costUsd: 0.5 },
    });
    expect(next).toBe(null);
    const row = await runRow(s.t, run.id);
    expect(row.outcome).toBe("completed");
    expect(Number(row.costUsd)).toBe(0.5);
    expect((await taskOf(s)).status).toBe("in_review");
    const thread = (await s.maya.query(api.board.thread, { board, id: s.task.id } as never))!;
    expect(thread.replies.length).toBe(replyCount);
    expect(await eventTypes(s.t, s.task.id)).toContain("task.run_ended");
    // Its token stops working.
    expect((await fetchApi("me", token)).status).toBe(401);
  });

  test("completed with no board activity ends failed and moves the status back", async () => {
    const s = await setup();
    const { run, turn } = await startedRun(s);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    const row = await runRow(s.t, run.id);
    expect(row.outcome).toBe("failed");
    expect(row.error).toBe("The agent could not reach the board.");
    expect((await taskOf(s)).status).toBe("todo");
    const thread = (await s.maya.query(api.board.thread, { board, id: s.task.id } as never))!;
    expect(thread.replies.at(-1)!.text).toBe(
      "Run failed: The agent could not reach the board. Status is back to Todo.",
    );
    expect(thread.replies.at(-1)!.author.actor).toBe("user:maya+task-run");
  });

  test("a person's move wins: a failed run leaves a status someone changed", async () => {
    const s = await setup();
    const { turn } = await startedRun(s);
    await s.toan.mutation(api.board.updateTask, {
      board,
      id: s.task.id,
      status: "in_review",
    } as never);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "failed", message: "boom" },
    });
    expect((await taskOf(s)).status).toBe("in_review");
  });

  test("completed leaves a status a person moved since", async () => {
    const s = await setup();
    const { turn, token } = await startedRun(s);
    await postAsRun(s, token);
    await s.toan.mutation(api.board.updateTask, {
      board,
      id: s.task.id,
      status: "backlog",
    } as never);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    expect((await taskOf(s)).status).toBe("backlog");
  });

  test("every other row of the outcome table", async () => {
    const cases: Array<[Record<string, unknown>, string, string | null]> = [
      [
        { outcome: "failed", message: "Claude Code could not start." },
        "failed",
        "Claude Code could not start.",
      ],
      [{ outcome: "failed", timeLimit: true, continued: false }, "limit", "time"],
      [
        { outcome: "lost", message: "The runner stopped 3 times." },
        "lost",
        "The runner stopped 3 times.",
      ],
      [{ outcome: "interrupted" }, "stopped", null],
      [{ outcome: "none" }, "lost", "The chat turn ended with no result."],
    ];
    for (const [turn, outcome, error] of cases) {
      const s = await setup();
      const { run, turn: t0 } = await startedRun(s);
      await s.t.mutation(api.taskRuns.turnEnded, {
        run: t0.run,
        turnId: t0.turnId,
        turn: turn as never,
      });
      const row = await runRow(s.t, run.id);
      expect([row.outcome, row.error]).toEqual([outcome, error]);
    }
  });

  test("an auto-continued time limit leaves the run open", async () => {
    const s = await setup();
    const { run, turn } = await startedRun(s);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "failed", timeLimit: true, continued: true },
    });
    expect((await runRow(s.t, run.id)).endedAt).toBe(null);
  });

  test("finish is idempotent", async () => {
    const s = await setup();
    const { run } = await startedRun(s);
    expect(
      (await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "failed" }))?.outcome,
    ).toBe("failed");
    expect(await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "lost" })).toBe(null);
    expect((await runRow(s.t, run.id)).outcome).toBe("failed");
  });

  test("mintToken refuses an ended run", async () => {
    const s = await setup();
    const { run, turn } = await startedRun(s);
    await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "failed" });
    expect(
      await codeOf(
        s.t.mutation(api.taskRuns.mintToken, {
          run: turn.run,
          turnId: turn.turnId,
        }),
      ),
    ).toBe("run_ended");
  });

  test("a new mint revokes the run's earlier token", async () => {
    const s = await setup();
    const { turn, token } = await startedRun(s);
    const second = await s.t.mutation(api.taskRuns.mintToken, {
      run: turn.run,
      turnId: turn.turnId,
    });
    expect((await fetchApi("me", token)).status).toBe(401);
    expect((await fetchApi("me", second.token)).status).toBe(200);
  });

  test("an older run's chat turn never touches the run sent since in the same session", async () => {
    const s = await setup();
    const a = await startedRun(s);
    // Stop ends run A at once; its workflow run only notices later.
    await s.maya.mutation(api.taskRuns.stop, { run: a.run.id });
    await s.t.mutation(api.taskRuns.finish, { run: a.run.id, outcome: "stopped" });
    const b = await send(s);
    expect(b.turn.sessionId).toBe(a.turn.sessionId);
    // A's end step, and a heartbeat restart of A's runner.
    const late = await s.t.mutation(api.taskRuns.turnEnded, {
      run: a.turn.run,
      turnId: a.turn.turnId,
      turn: { outcome: "interrupted" },
    });
    expect(late.next).toBe(null);
    expect(
      await codeOf(
        s.t.mutation(api.taskRuns.mintToken, { run: a.turn.run, turnId: a.turn.turnId }),
      ),
    ).toBe("run_ended");
    // B's own run, with A's chat turn: refused too.
    expect(
      await codeOf(
        s.t.mutation(api.taskRuns.mintToken, { run: b.turn.run, turnId: a.turn.turnId }),
      ),
    ).toBe("run_ended");
    const row = await runRow(s.t, b.run.id);
    expect([row.endedAt, row.state, row.turnId]).toEqual([null, "starting", b.turn.turnId]);
    expect(
      (await s.t.mutation(api.taskRuns.mintToken, { run: b.turn.run, turnId: b.turn.turnId }))
        .runId,
    ).toBe(b.run.id);
  });

  test("Send reports the session a Send would carry on, for the turn lock check", async () => {
    const s = await setup();
    const first = await startedRun(s);
    await s.t.mutation(api.taskRuns.finish, { run: first.run.id, outcome: "failed" });
    const options = await s.maya.query(api.taskRuns.options, { board, task: s.task.id });
    expect(options.reuse).toEqual({ machineId: MACHINE, sessionId: first.turn.sessionId });
  });

  test("a chat turn's end revokes the run's token, also when the run waits", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    await fetchApi(`boards/${board}/tasks/${s.task.id}/ask`, token, {
      method: "POST",
      body: JSON.stringify({ question: "Which tone?" }),
    });
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    const row = await runRow(s.t, run.id);
    expect([row.state, row.turnId]).toEqual(["waiting", null]);
    expect((await fetchApi("me", token)).status).toBe(401);
    // The same end applied again (a step that ran twice) changes nothing.
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    expect((await runRow(s.t, run.id)).state).toBe("waiting");
  });

  test("the run is working once its runner started", async () => {
    const s = await setup();
    const { run, turn } = await startedRun(s);
    await s.t.mutation(api.taskRuns.turnRunning, { run: turn.run, turnId: "another-turn" });
    expect((await runRow(s.t, run.id)).state).toBe("starting");
    await s.t.mutation(api.taskRuns.turnRunning, { run: turn.run, turnId: turn.turnId });
    expect((await runRow(s.t, run.id)).state).toBe("working");
  });

  test("an automatic continue takes the run over: only its end counts", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    await postAsRun(s, token);
    const next = "5d0f9a2e-7c1b-4f3a-9e8d-2b6c4a1f0e99";
    expect(
      await s.t.mutation(api.taskRuns.turnContinued, {
        run: turn.run,
        from: turn.turnId,
        to: next,
      }),
    ).toBe(true);
    // Again, as a step that ran twice.
    expect(
      await s.t.mutation(api.taskRuns.turnContinued, {
        run: turn.run,
        from: turn.turnId,
        to: next,
      }),
    ).toBe(true);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "failed", timeLimit: true, continued: false },
    });
    expect((await runRow(s.t, run.id)).endedAt).toBe(null);
    // The continued turn's runner gets a token; the board activity of the turn it continues counts.
    expect(
      (await s.t.mutation(api.taskRuns.mintToken, { run: turn.run, turnId: next })).runId,
    ).toBe(run.id);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: next,
      turn: { outcome: "completed" },
    });
    expect((await runRow(s.t, run.id)).outcome).toBe("completed");
  });

  test("board activity counts only in the run's own task and its current turn", async () => {
    const s = await setup();
    const other = (await s.maya.mutation(api.board.createTask, { board, title: "Other" })).task;
    const mine = await startedRun(s);
    const theirs = await s.maya.mutation(api.taskRuns.start, {
      board,
      task: other.id,
      machineId: MACHINE,
    } as never);
    const otherToken = (
      await s.t.mutation(api.taskRuns.mintToken, {
        run: theirs.turn.run,
        turnId: theirs.turn.turnId,
      })
    ).token;
    // The sender's other run posts in its own task: not this run's activity.
    const posted = await fetchApi(`boards/${board}/messages`, otherToken, {
      method: "POST",
      body: JSON.stringify({ re: other.id, text: "Working on the other one." }),
    });
    expect(posted.status).toBe(201);
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: mine.turn.run,
      turnId: mine.turn.turnId,
      turn: { outcome: "completed" },
    });
    const row = await runRow(s.t, mine.run.id);
    expect([row.outcome, row.error]).toEqual(["failed", "The agent could not reach the board."]);
  });
});

describe("stopping", () => {
  test("Stop records stopped_by first, keeps the status and offers moving it back", async () => {
    const s = await setup();
    const { run } = await startedRun(s);
    vi.setSystemTime(Date.now() + 12 * 60_000);
    const stop = await s.toan.mutation(api.taskRuns.stop, { run: run.id });
    expect(stop.moveBack).toBe("todo");
    expect((await runRow(s.t, run.id)).stoppedBy).toBe("user:toan");
    // Whichever writer ends it, it ends stopped.
    await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "failed", error: "x" });
    const row = await runRow(s.t, run.id);
    expect(row.outcome).toBe("stopped");
    expect((await taskOf(s)).status).toBe("in_progress");
    const thread = (await s.maya.query(api.board.thread, { board, id: s.task.id } as never))!;
    expect(thread.replies.at(-1)!.text).toBe("Stopped by @[user:toan] after 12 min.");
  });

  test("Done, Canceled and deleting the root stop the open run and ask the host to stop", async () => {
    for (const how of ["done", "canceled", "delete"] as const) {
      const s = await setup();
      const { run, turn } = await startedRun(s);
      if (how === "delete") {
        await s.maya.mutation(api.board.remove, { board, id: s.task.id } as never);
      } else {
        await s.maya.mutation(api.board.updateTask, { board, id: s.task.id, status: how } as never);
      }
      const row = await runRow(s.t, run.id);
      expect(row.outcome).toBe("stopped");
      await s.t.finishAfterWork();
      expect(stopped).toContain(turn.sessionId);
    }
  });

  test("disabling the sender stops their runs", async () => {
    const s = await setup();
    const { run } = await startedRun(s);
    await s.toan.mutation(api.people.setDisabled, { handle: "maya", disabled: true });
    expect((await runRow(s.t, run.id)).outcome).toBe("stopped");
  });
});

describe("asking and replies", () => {
  test("ask_for_input mentions the sender, and the turn's end makes the run wait", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    const asked = await fetchApi(`boards/${board}/tasks/${s.task.id}/ask`, token, {
      method: "POST",
      body: JSON.stringify({ question: "Which tone?" }),
    });
    expect(asked.status).toBe(200);
    const message = (await body(asked)).message as { text: string; author: { actor: string } };
    expect(message.text).toBe("@[user:maya] Which tone?");
    expect(message.author.actor).toBe("user:maya+task-run");
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    expect((await runRow(s.t, run.id)).state).toBe("waiting");
    expect((await taskOf(s)).status).toBe("in_progress");
    const inbox = await s.maya.query(api.board.inbox, { board } as never);
    expect(inbox.runs.map((r) => r.reason)).toEqual(["waiting"]);
    const sidebar = await s.maya.query(api.board.sidebar, { board } as never);
    expect(sidebar.unreadRuns).toBe(1);
  });

  test("a person token cannot ask", async () => {
    const s = await setup();
    await startedRun(s);
    const token = await addToken(s.t, "user:maya", "fpt_maya");
    const response = await fetchApi(`boards/${board}/tasks/${s.task.id}/ask`, token, {
      method: "POST",
      body: JSON.stringify({ question: "?" }),
    });
    expect(response.status).toBe(403);
  });

  async function replyMentioning(s: Setup, client: TestClient, mention = true) {
    const posted = await client.mutation(api.board.post, {
      board,
      re: s.task.id,
      text: mention ? "@[user:maya+task-run] Friendly." : "Friendly.",
    } as never);
    return Number(posted.message.id);
  }

  test("the reply table of 2.6", async () => {
    // Waiting: the next turn starts at once, quoting the replies.
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    await fetchApi(`boards/${board}/tasks/${s.task.id}/ask`, token, {
      method: "POST",
      body: JSON.stringify({ question: "Which tone?" }),
    });
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    const n = await replyMentioning(s, s.maya);
    await s.t.finishAfterWork();
    expect(replies).toEqual([{ board, task: Number(s.task.id), n }]);
    const waiting = await s.t.mutation(api.taskRuns.afterReply, replies[0]!);
    expect(waiting.action).toBe("turn");
    if (waiting.action === "turn") {
      expect(waiting.turn.text).toContain("New replies in task");
      expect(waiting.turn.text).toContain("Maya Chen: @[user:maya+task-run] Friendly.");
    }
    expect((await runRow(s.t, run.id)).turns).toBe(2);

    // Working: noted, and the end step starts the next turn instead of ending the run.
    const n2 = await replyMentioning(s, s.toan);
    expect(
      (await s.t.mutation(api.taskRuns.afterReply, { board, task: Number(s.task.id), n: n2 }))
        .action,
    ).toBe("noted");
    expect((await runRow(s.t, run.id)).pendingFrom).toBe(n2);
    if (waiting.action !== "turn") throw new Error("Expected a turn.");
    // The first turn's end, applied again (a step that ran twice), changes nothing.
    expect(
      (
        await s.t.mutation(api.taskRuns.turnEnded, {
          run: turn.run,
          turnId: turn.turnId,
          turn: { outcome: "completed" },
        })
      ).next,
    ).toBe(null);
    expect((await runRow(s.t, run.id)).pendingFrom).toBe(n2);
    const { next } = await s.t.mutation(api.taskRuns.turnEnded, {
      run: waiting.turn.run,
      turnId: waiting.turn.turnId,
      turn: { outcome: "completed" },
    });
    expect(next?.text).toContain("Toan Nguyen");
    expect(next?.turnId).not.toBe(waiting.turn.turnId);

    // A reply without the mention starts nothing.
    const n3 = await replyMentioning(s, s.toan, false);
    expect(
      (await s.t.mutation(api.taskRuns.afterReply, { board, task: Number(s.task.id), n: n3 }))
        .action,
    ).toBe("none");
  });

  test("each state change sends the board a changed event; the current tool only its hint", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    const topic = boardTopic(board);
    const changedSince = async (mark: number) => {
      await s.t.finishAfterWork();
      return s.t.published.slice(mark).some((p) => p.channels.includes(topic));
    };
    // Starting → working (the runner started).
    let mark = s.t.published.length;
    await s.t.mutation(api.taskRuns.turnRunning, { run: turn.run, turnId: turn.turnId });
    expect(await changedSince(mark)).toBe(true);
    // The current tool: a hint with the tool, no changed event; another turn's tool is ignored.
    await s.t.finishAfterWork();
    mark = s.t.published.length;
    const hints = s.t.hints.length;
    await s.t.mutation(api.taskRuns.runTool, { run: turn.run, turnId: turn.turnId, tool: "Bash" });
    await s.t.mutation(api.taskRuns.runTool, { run: turn.run, turnId: "other", tool: "Edit" });
    expect(await changedSince(mark)).toBe(false);
    expect(s.t.hints.slice(hints).map((h) => h.hint)).toEqual([
      { kind: "run", task: s.task.id, run: run.id, state: "working", tool: "Bash" },
    ]);
    // Working → waiting (the turn that asked ended).
    await fetchApi(`boards/${board}/tasks/${s.task.id}/ask`, token, {
      method: "POST",
      body: JSON.stringify({ question: "Which tone?" }),
    });
    await s.t.finishAfterWork();
    mark = s.t.published.length;
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    expect(await changedSince(mark)).toBe(true);
    expect((await taskOf(s)).run?.state).toBe("waiting");
    // Waiting → working (a reply started the next turn).
    const n = await replyMentioning(s, s.maya);
    await s.t.finishAfterWork();
    mark = s.t.published.length;
    const next = await s.t.mutation(api.taskRuns.afterReply, { board, task: Number(s.task.id), n });
    expect(next.action).toBe("turn");
    expect(await changedSince(mark)).toBe(true);
    expect((await taskOf(s)).run?.state).toBe("working");
  });

  test("after a completed run: the machine's owner starts a new run in the same session", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    await fetchApi(`boards/${board}/messages`, token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: "Done." }),
    });
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    const fromToan = await replyMentioning(s, s.toan);
    const refused = await s.t.mutation(api.taskRuns.afterReply, {
      board,
      task: Number(s.task.id),
      n: fromToan,
    });
    expect(refused).toEqual({
      action: "refused",
      message:
        "Only Maya Chen can continue on their machine. Use Send to agent to run it on your own machine.",
    });
    const fromMaya = await replyMentioning(s, s.maya);
    const again = await s.t.mutation(api.taskRuns.afterReply, {
      board,
      task: Number(s.task.id),
      n: fromMaya,
    });
    expect(again.action).toBe("turn");
    if (again.action === "turn") {
      expect(again.turn.sessionId).toBe(turn.sessionId);
      expect(again.turn.run).not.toBe(run.id);
      expect(again.turn.text).toContain("was sent to you again by Maya Chen");
    }
  });

  test("replyRestart names the machine and session a reply would start a new run on", async () => {
    const s = await setup();
    const { turn, token } = await startedRun(s);
    await fetchApi(`boards/${board}/messages`, token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: "Done." }),
    });
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    const fromMaya = await replyMentioning(s, s.maya);
    expect(
      await s.t.query(api.taskRuns.replyRestart, { board, task: Number(s.task.id), n: fromMaya }),
    ).toEqual({ machineId: MACHINE, name: "Maya's box", sessionId: turn.sessionId });
    const fromToan = await replyMentioning(s, s.toan);
    expect(
      await s.t.query(api.taskRuns.replyRestart, { board, task: Number(s.task.id), n: fromToan }),
    ).toBe(null);
    const plain = await replyMentioning(s, s.maya, false);
    expect(
      await s.t.query(api.taskRuns.replyRestart, { board, task: Number(s.task.id), n: plain }),
    ).toBe(null);
  });

  test("after a failed run a reply starts nothing", async () => {
    const s = await setup();
    const { run } = await startedRun(s);
    await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "failed" });
    const n = await replyMentioning(s, s.maya);
    expect(
      (await s.t.mutation(api.taskRuns.afterReply, { board, task: Number(s.task.id), n })).action,
    ).toBe("none");
  });

  test("30 turns at most", async () => {
    const s = await setup();
    const { run, turn } = await startedRun(s);
    await s.t.run(async (db) => {
      await db.exec(sql`update task_runs set turns = 30 where id = ${run.id}::uuid`);
    });
    const n = await replyMentioning(s, s.maya);
    await s.t.mutation(api.taskRuns.afterReply, { board, task: Number(s.task.id), n });
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    const row = await runRow(s.t, run.id);
    expect([row.outcome, row.error]).toEqual(["limit", "turns"]);
  });

  test("the sender's latest run is sent again in the same session", async () => {
    const s = await setup();
    const first = await startedRun(s);
    await s.t.mutation(api.taskRuns.finish, { run: first.run.id, outcome: "failed" });
    const second = await send(s);
    expect(second.turn.sessionId).toBe(first.turn.sessionId);
    expect(second.turn.text).toContain("was sent to you again by Maya Chen");
  });
});

describe("the backstop and the Inbox", () => {
  test("a run waiting 7 days expires; expired task tokens are revoked", async () => {
    const s = await setup();
    const { run, turn, token } = await startedRun(s);
    await fetchApi(`boards/${board}/tasks/${s.task.id}/ask`, token, {
      method: "POST",
      body: JSON.stringify({ question: "?" }),
    });
    await s.t.mutation(api.taskRuns.turnEnded, {
      run: turn.run,
      turnId: turn.turnId,
      turn: { outcome: "completed" },
    });
    vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60_000);
    const result = await s.t.mutation(api.taskRuns.backstop, {});
    expect(result.expired).toBe(1);
    const row = await runRow(s.t, run.id);
    expect(row.outcome).toBe("expired");
    expect((await taskOf(s)).status).toBe("todo");
  });

  test("quiet working runs are listed for the web app's check", async () => {
    const s = await setup();
    const { run, turn } = await startedRun(s);
    vi.setSystemTime(Date.now() + 20 * 60_000);
    const result = await s.t.mutation(api.taskRuns.backstop, {});
    expect(result.quiet).toEqual([{ run: run.id, sessionId: turn.sessionId, turnId: turn.turnId }]);
  });

  test("Run ended reaches the sender and the assignee until one opens the task", async () => {
    const s = await setup();
    const { run } = await startedRun(s);
    await s.maya.mutation(api.board.updateTask, {
      board,
      id: s.task.id,
      assignee: "user:toan",
    } as never);
    await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "failed", error: "boom" });
    for (const client of [s.maya, s.toan]) {
      const inbox = await client.query(api.board.inbox, { board } as never);
      expect(inbox.runs.map((r) => [r.reason, r.run.id])).toEqual([["run_ended", run.id]]);
    }
    const failed = await s.toan.query(api.board.tasks, { board, run: "failed" } as never);
    expect(failed.tasks.map((x) => x.root.id)).toEqual([s.task.id]);
    const last = (await s.toan.query(api.board.thread, { board, id: s.task.id } as never))!;
    await s.toan.mutation(api.board.markThreadRead, {
      board,
      root: s.task.id,
      through: last.replies.at(-1)!.id,
    } as never);
    expect((await s.maya.query(api.board.inbox, { board } as never)).runs).toEqual([]);
    expect((await runRow(s.t, run.id)).seenAt).not.toBe(null);
  });

  test("Run ended counts only a task's latest run", async () => {
    const s = await setup();
    const first = await startedRun(s);
    await s.t.mutation(api.taskRuns.finish, { run: first.run.id, outcome: "failed" });
    expect((await s.maya.query(api.board.sidebar, { board } as never)).unreadRuns).toBe(1);
    vi.setSystemTime(Date.now() + 60_000);
    await send(s);
    expect((await s.maya.query(api.board.inbox, { board } as never)).runs).toEqual([]);
    expect((await s.maya.query(api.board.sidebar, { board } as never)).unreadRuns).toBe(0);
  });

  test("Agent running filters open runs", async () => {
    const s = await setup();
    await startedRun(s);
    const active = await s.maya.query(api.board.tasks, { board, run: "active" } as never);
    expect(active.tasks.map((x) => x.root.id)).toEqual([s.task.id]);
  });
});

describe("the run token's scope", () => {
  async function scoped() {
    const s = await setup();
    const other = (await s.maya.mutation(api.board.createTask, { board, title: "Other" })).task;
    await s.maya.mutation(api.board.createChannel, {
      board,
      path: "secret",
      visibility: "private",
    } as never);
    const hidden = await s.maya.mutation(api.board.post, {
      board,
      channel: "secret",
      title: "Salaries",
      text: "private",
    } as never);
    const open = await s.maya.mutation(api.board.post, {
      board,
      channel: "general",
      title: "Copy notes",
      text: "public",
    } as never);
    await s.maya.mutation(api.board.link, {
      board,
      from: s.task.id,
      to: hidden.message.id,
    } as never);
    await s.maya.mutation(api.board.link, { board, from: s.task.id, to: open.message.id } as never);
    const run = await startedRun(s);
    return { ...s, ...run, other, hidden: hidden.message.id, open: open.message.id };
  }

  test("GET me names the task and acts as the task-run profile", async () => {
    const s = await scoped();
    const me = await body(
      await fetchApi("me", s.token, { headers: { "X-Board-Profile": "claude" } }),
    );
    expect(me).toMatchObject({
      actor: "user:maya+task-run",
      profile: "task-run",
      kind: "person",
      task: { board: "main", id: s.task.id, run: s.run.id },
    });
  });

  test("reads: its task and the public linked thread; never another task or a private root", async () => {
    const s = await scoped();
    const own = await fetchApi(`boards/${board}/threads/${s.task.id}`, s.token);
    expect(own.status).toBe(200);
    const thread = (await body(own)) as {
      links: Array<{ id?: string }>;
      hiddenLinks: Array<{ id: string; kind: string }>;
    };
    expect(thread.links.map((l) => l.id)).toEqual([s.open]);
    expect(thread.hiddenLinks).toEqual([{ id: s.hidden, kind: "thread" }]);
    expect((await fetchApi(`boards/${board}/threads/${s.open}`, s.token)).status).toBe(200);
    expect((await fetchApi(`boards/${board}/threads/${s.other.id}`, s.token)).status).toBe(403);
    expect((await fetchApi(`boards/${board}/threads/${s.hidden}`, s.token)).status).not.toBe(200);
    for (const path of [
      `boards/${board}/tasks`,
      `boards/${board}/threads`,
      "boards",
      `boards/${board}/search?q=x`,
    ]) {
      const response = await fetchApi(path, s.token);
      expect(response.status).toBe(403);
      expect((await body(response)).error?.code).toBe("run_scope");
    }
  });

  test("writes: a reply in its own task only, and no secret", async () => {
    const s = await scoped();
    const post = (target: Record<string, unknown>) =>
      fetchApi(`boards/${board}/messages`, s.token, {
        method: "POST",
        body: JSON.stringify(target),
      });
    expect((await post({ re: s.task.id, text: "hi" })).status).toBe(201);
    expect((await post({ re: s.other.id, text: "hi" })).status).toBe(403);
    expect((await post({ re: s.open, text: "hi" })).status).toBe(403);
    expect((await post({ channel: "general", title: "x", text: "hi" })).status).toBe(403);
    const secret = await post({ re: s.task.id, text: "key sk-ant-api03-abcdefghijklmnop" });
    expect(secret.status).toBe(400);
    expect((await body(secret)).error?.code).toBe("secret_in_text");
  });

  test("edit and delete: its own replies in its task, never the root or the sender's", async () => {
    const s = await scoped();
    const mine = await body(
      await fetchApi(`boards/${board}/messages`, s.token, {
        method: "POST",
        body: JSON.stringify({ re: s.task.id, text: "draft" }),
      }),
    );
    const mineId = (mine.message as { id: string }).id;
    const sender = await s.maya.mutation(api.board.post, {
      board,
      re: s.task.id,
      text: "from Maya",
    } as never);
    const edit = (id: string) =>
      fetchApi(`boards/${board}/messages/${id}/edit`, s.token, {
        method: "POST",
        body: JSON.stringify({ text: "changed" }),
      });
    expect((await edit(mineId)).status).toBe(200);
    expect((await edit(sender.message.id)).status).toBe(403);
    // The task root: refused before the description routing.
    expect((await edit(s.task.id)).status).toBe(403);
    const remove = (id: string) =>
      fetchApi(`boards/${board}/messages/${id}/delete`, s.token, { method: "POST", body: "{}" });
    expect((await remove(s.task.id)).status).toBe(403);
    expect((await remove(mineId)).status).toBe(200);
  });

  test("a message the sender's own plugin wrote is not the run's", async () => {
    const s = await scoped();
    const plugin = await addToken(s.t, "user:maya", "fpt_maya_plugin");
    const posted = await body(
      await fetchApi(`boards/${board}/messages`, plugin, {
        method: "POST",
        headers: { "X-Board-Profile": "claude" },
        body: JSON.stringify({ re: s.task.id, text: "from the plugin" }),
      }),
    );
    const id = (posted.message as { id: string }).id;
    const response = await fetchApi(`boards/${board}/messages/${id}/edit`, s.token, {
      method: "POST",
      body: JSON.stringify({ text: "x" }),
    });
    expect(response.status).toBe(403);
  });

  test("update_task: In Progress or In Review on its own task only", async () => {
    const s = await scoped();
    const update = (id: string, fields: Record<string, unknown>) =>
      fetchApi(`boards/${board}/tasks/${id}/update`, s.token, {
        method: "POST",
        body: JSON.stringify(fields),
      });
    expect((await update(s.task.id, { status: "in_review" })).status).toBe(200);
    expect((await update(s.task.id, { status: "done" })).status).toBe(403);
    expect((await update(s.task.id, { status: "canceled" })).status).toBe(403);
    expect((await update(s.task.id, { assignee: "user:toan" })).status).toBe(403);
    expect((await update(s.task.id, { priority: "high" })).status).toBe(403);
    expect((await update(s.task.id, { title: "x" })).status).toBe(403);
    expect((await update(s.other.id, { status: "in_progress" })).status).toBe(403);
  });

  test("bulk, the description, reactions, labels, links and blockers are refused", async () => {
    const s = await scoped();
    const calls: Array<[string, Record<string, unknown>]> = [
      [`boards/${board}/tasks/bulk`, { ids: [s.task.id], status: "in_review" }],
      [`boards/${board}/tasks/${s.task.id}/description`, { text: "x", revision: 1 }],
      [`boards/${board}/messages/${s.task.id}/reactions`, { emoji: "+1" }],
      [`boards/${board}/messages/${s.task.id}/labels`, { set: { a: "b" } }],
      [`boards/${board}/links`, { from: s.task.id, to: s.other.id }],
      [`boards/${board}/tasks/${s.task.id}/blockers`, { add: [s.other.id] }],
      [`boards/${board}/tasks`, { title: "new" }],
    ];
    for (const [path, fields] of calls) {
      const response = await fetchApi(path, s.token, {
        method: "POST",
        body: JSON.stringify(fields),
      });
      expect([path, response.status]).toEqual([path, 403]);
      expect((await body(response)).error?.code).toBe("run_scope");
    }
  });

  test("the rpc functions refuse a run caller (the function allowlist)", async () => {
    const s = await scoped();
    const auth = { token: s.token, profile: null };
    const boardApi = await import("./boardApi");
    expect(
      await codeOf(
        s.t.mutation(boardApi.updateTasks, {
          auth,
          board,
          updates: [{ id: s.task.id, status: "in_review" }],
        } as never),
      ),
    ).toBe("run_scope");
    expect(await codeOf(s.t.query(boardApi.boards, { auth } as never))).toBe("run_scope");
  });

  test("the reserved task-run profile is refused for person tokens", async () => {
    const s = await scoped();
    const token = await addToken(s.t, "user:maya", "fpt_maya_reserved");
    const response = await fetchApi("me", token, { headers: { "X-Board-Profile": "task-run" } });
    expect(response.status).toBe(400);
  });

  test("expired and revoked tokens answer 401 run_ended", async () => {
    const s = await scoped();
    vi.setSystemTime(Date.now() + 13 * 60 * 60_000);
    const expired = await fetchApi("me", s.token);
    expect(expired.status).toBe(401);
    expect((await body(expired)).error?.code).toBe("run_ended");
  });

  test("the run's rate-limit bucket is its own", async () => {
    const s = await scoped();
    await fetchApi("me", s.token);
    expect(s.t.limiter.keys("principalRead")).toContain(`task:${s.run.id}`);
  });

  test("Settings → Tokens never lists task tokens", async () => {
    const s = await scoped();
    expect(await s.maya.query(api.people.tokens, {})).toEqual([]);
  });

  test("files: its own uploads and files carried in its task only", async () => {
    const s = await scoped();
    // The sender's own file, uploaded elsewhere: not the run's, and carried in no root of its.
    const elsewhere = await s.t.run(async (db) => {
      const boardRow = await db.one<{ id: string }>(sql`select id from boards where key = 'main'`);
      return await db.insert("files", {
        id: "att_abcdefghijklmnop",
        boardId: boardRow.id,
        purpose: "attachment",
        key: "attachment/x/att_abcdefghijklmnop",
        name: "notes.txt",
        declaredType: "text/plain",
        type: "text/plain",
        size: 4,
        state: "ready",
        scan: "clean",
        uploadedBy: "user:maya",
        principal: "user:maya",
        createdAt: Date.now(),
        readyAt: Date.now(),
      } as never);
    });
    const attach = await fetchApi(`boards/${board}/messages`, s.token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: "see", attachments: [elsewhere.id] }),
    });
    expect(attach.status).toBe(404);
    expect((await fetchApi(`boards/${board}/files/${elsewhere.id}`, s.token)).status).toBe(404);
    // Carried in the task, it is the run's to read and attach.
    await s.maya.mutation(api.board.post, {
      board,
      re: s.task.id,
      text: "the notes",
      attachments: [elsewhere.id],
    } as never);
    const again = await fetchApi(`boards/${board}/messages`, s.token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: "see", attachments: [elsewhere.id] }),
    });
    expect(again.status).toBe(201);
    const list = await fetchApi(`boards/${board}/files`, s.token);
    expect(list.status).toBe(403);
    expect((await fetchApi(`boards/${board}/files?root=${s.task.id}`, s.token)).status).toBe(200);
    expect((await fetchApi(`boards/${board}/files?root=${s.other.id}`, s.token)).status).toBe(403);
  });
});

describe("a task run's files and secrets", () => {
  async function twoRuns() {
    const s = await setup();
    const other = (await s.maya.mutation(api.board.createTask, { board, title: "Other" })).task;
    const a = await startedRun(s);
    const b = await s.maya.mutation(api.taskRuns.start, {
      board,
      task: other.id,
      machineId: MACHINE,
    } as never);
    const bToken = (
      await s.t.mutation(api.taskRuns.mintToken, { run: b.turn.run, turnId: b.turn.turnId })
    ).token;
    return { ...s, a, other, bToken };
  }

  async function tokenUpload(s: Setup, token: string, name: string, text: string) {
    const data = new TextEncoder().encode(text);
    const start = await fetchApi(`boards/${board}/files`, token, {
      method: "POST",
      body: JSON.stringify({ name, type: "text/plain", size: data.length }),
    });
    if (start.status !== 201) return { start, finish: null, id: null };
    const started = (await start.json()) as { id: string; fields: Record<string, string> };
    await s.t.files.upload(started.fields, data);
    const finish = await fetchApi(`boards/${board}/files/${started.id}/finish`, token, {
      method: "POST",
      body: "{}",
    });
    return { start, finish, id: started.id };
  }

  test("a run never attaches or reads an upload of the sender's other run", async () => {
    const s = await twoRuns();
    const up = await tokenUpload(s, s.bToken, "notes.txt", "plain notes");
    expect(up.finish?.status).toBe(200);
    const fromA = await fetchApi(`boards/${board}/messages`, s.a.token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: "see", attachments: [up.id] }),
    });
    expect(fromA.status).toBe(404);
    expect((await fetchApi(`boards/${board}/files/${up.id}`, s.a.token)).status).toBe(404);
    const fromB = await fetchApi(`boards/${board}/messages`, s.bToken, {
      method: "POST",
      body: JSON.stringify({ re: s.other.id, text: "see", attachments: [up.id] }),
    });
    expect(fromB.status).toBe(201);
  });

  test("a run's upload whose name or bytes hold a secret is refused, as is Base64", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "AXk1ExampleRedisTokenValue0123456789abcdef");
    const s = await twoRuns();
    const named = await tokenUpload(s, s.a.token, "sk-ant-api03-abcdefghijklmnop.txt", "x");
    expect(named.start.status).toBe(400);
    expect((await body(named.start)).error?.code).toBe("secret_in_text");
    const raw = await tokenUpload(
      s,
      s.a.token,
      "environ.txt",
      `${"padding ".repeat(10_000)}UPSTASH_REDIS_REST_TOKEN=AXk1ExampleRedisTokenValue0123456789abcdef`,
    );
    expect(raw.finish?.status).toBe(400);
    expect((await body(raw.finish!)).error?.code).toBe("secret_in_text");
    const encoded = Buffer.from(
      "env: UPSTASH_REDIS_REST_TOKEN=AXk1ExampleRedisTokenValue0123456789abcdef",
    ).toString("base64");
    const b64 = await tokenUpload(s, s.a.token, "environ.b64", encoded);
    expect(b64.finish?.status).toBe(400);
    const post = await fetchApi(`boards/${board}/messages`, s.a.token, {
      method: "POST",
      body: JSON.stringify({ re: s.task.id, text: `here: ${encoded}` }),
    });
    expect(post.status).toBe(400);
    expect((await body(post)).error?.code).toBe("secret_in_text");
    // A plain file of the run is fine.
    const fine = await tokenUpload(s, s.a.token, "notes.txt", "nothing secret here");
    expect(fine.finish?.status).toBe(200);
  });
});

describe("task sessions stay out of /chat", () => {
  test("harnessSessions.get, list, touch and setContinueLimit refuse task sessions", async () => {
    const s = await setup();
    const { turn } = await send(s);
    expect(await s.maya.query(api.harnessSessions.get, { sessionId: turn.sessionId })).toBe(null);
    expect(await s.maya.query(api.harnessSessions.list, {})).toEqual([]);
    expect(
      await codeOf(
        s.maya.mutation(api.harnessSessions.setContinueLimit, {
          sessionId: turn.sessionId,
          limit: 5,
        }),
      ),
    ).toBe("not_found");
    expect(
      await codeOf(s.maya.mutation(api.harnessSessions.touch, { sessionId: turn.sessionId })),
    ).toBe("not_found");
  });
});

describe("prompt injection (2.9)", () => {
  test("a run's chat turn uses the sender's subscription: no API key is asked for", async () => {
    const s = await setup();
    const { turn } = await send(s);
    expect(turn.authMethod).toBe("subscription");
    const session = await s.t.run(
      async (db) =>
        (await db.maybe<{ authMethod: string; host: string }>(
          sql`select auth_method, host from harness_sessions where session_id = ${turn.sessionId}`,
        ))!,
    );
    expect(session).toEqual({ authMethod: "subscription", host: "machine" });
  });

  test("the run token's text never holds the run's own token", async () => {
    const s = await setup();
    const { token } = await startedRun(s);
    const stored = await s.t.run(async (db) =>
      db.many<{ hash: string; kind: string; expiresAt: number }>(
        sql`select hash, kind, expires_at from tokens where kind = 'task'`,
      ),
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]!.hash).toBe(sha256Hex(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });
});

test("the run summary in every task view", async () => {
  const s = await setup();
  const { run } = await send(s);
  const list = await s.maya.query(api.board.tasks, { board } as never);
  const row = list.tasks.find((x) => x.root.id === s.task.id)!;
  expect(row.root.task?.run).toMatchObject({ id: run.id, state: "starting" });
});

test("keyUse: a machine's API key chats, its task run sessions and the run open there", async () => {
  const s = await setup();
  await addMachine(s.t, "user:toan", OTHER_MACHINE, "Toan's box");
  const empty = await s.t.query(api.taskRuns.keyUse, { machineId: MACHINE });
  expect(empty).toEqual({ apiKeyChats: [], taskSessions: [], openRun: null });
  const { run, turn } = await send(s);
  const chat = async (
    sessionId: string,
    owner: string,
    machineId: string,
    auth: string,
    lastTurnAt = Date.now(),
  ) =>
    await s.t.run(async (db) => {
      await db.exec(sql`
        insert into harness_sessions (session_id, owner, title, sandbox_name, conversation_id,
          created_at, last_turn_at, continue_limit, host, machine_id, harness, model_provider,
          auth_method)
        values (${sessionId}, ${owner}, 'Chat', null, ${sessionId}, 1, ${lastTurnAt}, 3, 'machine',
          ${machineId}, 'claude-code', 'anthropic', ${auth})`);
    });
  await chat("9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c13", "user:maya", MACHINE, "api_key");
  await chat("9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c14", "user:maya", MACHINE, "subscription");
  await chat("9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c15", "user:toan", OTHER_MACHINE, "api_key");
  // No chat turn in the last 12 hours: no turn lock of it can still be held.
  await chat("9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c16", "user:maya", MACHINE, "api_key", 1);
  expect(await s.t.query(api.taskRuns.keyUse, { machineId: MACHINE })).toEqual({
    apiKeyChats: ["9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c13"],
    taskSessions: [turn.sessionId],
    openRun: { board, task: Number(s.task.id), waiting: false },
  });
  expect(await s.t.query(api.taskRuns.keyUse, { machineId: OTHER_MACHINE })).toEqual({
    apiKeyChats: ["9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c15"],
    taskSessions: [],
    openRun: null,
  });
  // A run waiting for a reply is still open: it can resume at any time.
  await s.t.run(async (db) => {
    await db.exec(sql`update task_runs set state = 'waiting' where id = ${run.id}::uuid`);
  });
  expect((await s.t.query(api.taskRuns.keyUse, { machineId: MACHINE })).openRun).toEqual({
    board,
    task: Number(s.task.id),
    waiting: true,
  });
  // Many newer API key chats never push out an older one that may still be mid-turn.
  for (let i = 0; i < 120; i++) {
    const id = `9f1b8d3e-58a1-4a8e-9a63-${String(i).padStart(12, "0")}`;
    await chat(id, "user:maya", MACHINE, "api_key", Date.now() + 1000 + i);
  }
  const many = await s.t.query(api.taskRuns.keyUse, { machineId: MACHINE });
  expect(many.apiKeyChats).toHaveLength(121);
  expect(many.apiKeyChats).toContain("9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c13");
  // Once the run ends, an API key chat may start there again; its session stays listed, so the
  // web app's server still sees a chat turn of it that is only now stopping.
  await s.t.mutation(api.taskRuns.finish, { run: run.id, outcome: "completed" });
  expect(await s.t.query(api.taskRuns.keyUse, { machineId: MACHINE })).toMatchObject({
    taskSessions: [turn.sessionId],
    openRun: null,
  });
});
