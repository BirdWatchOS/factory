// Task runs (D150, D155; docs/plans/board/04-tasks.md, "Send to agent"): Send to agent starts
// Claude Code on a task, through the chat's Vercel Workflow chat turns on one of the sender's own
// machines (migrations/0011_task_runs.sql). The web app's server calls the internal functions
// (its task run routes in server/task-runs-api.ts, the chat turn's workflow run, the minute job);
// the run card and the lists read the public ones. lib/taskRuns.ts holds what runs inside a
// board write (ending a run, the views), lib/runScope.ts what a run's token may do.
import { base64urlnopad } from "@scure/base";
import { randomBytes } from "@noble/hashes/utils.js";
import * as z from "zod";

import type {
  Board,
  HarnessSession,
  Machine,
  Message,
  Person,
  Task,
  TaskRun,
  Token,
} from "./db/rows";
import { type Db, sql } from "./db/sql";
import { internalMutation, internalQuery, type MutationCtx } from "./functions";
import { boardArg } from "./lib/args";
import { loadPaths, systemAccess } from "./lib/access";
import { BoardWrite, findBoard, findTask, lockBoard, SystemWrite } from "./lib/board";
import { can, type Caller, personCaller, withAccess } from "./lib/caller";
import { postMessage } from "./lib/content";
import { fail, failWith } from "./lib/errors";
import {
  internalViewerMutation,
  internalViewerQuery,
  viewerMutation,
  viewerQuery,
} from "./lib/functions";
import { sha256Hex } from "./lib/hash";
import { returns } from "./lib/returns";
import { boardTopic } from "./realtime";
import { runActor, runRoots, TASK_RUN_PROFILE, TASK_TOKEN_PREFIX } from "./lib/runScope";
import {
  costOf,
  endRun,
  ensureRunActor,
  hintRun,
  hintRunTool,
  latestRunOf,
  MAX_TURNS,
  onRunBoard,
  openRunOf,
  QUIET_MAX_MS,
  runsEnabled,
  runViews,
  TOKEN_LIFE_MS,
  WAIT_MAX_MS,
} from "./lib/taskRuns";
import {
  laterTurnPrompt,
  type PromptLink,
  type QuotedReply,
  sentAgainPrompt,
  taskRunPrompt,
  taskRunRules,
} from "./lib/taskRunText";
import { appendTaskEvent, serverAssign, serverStatusMove } from "./lib/tasks";
import { taskRunOutcomeV, taskRunV } from "./lib/validators";
import * as check from "./lib/validate";

const taskArg = { ...boardArg, task: z.string() };
/** Most characters of the note for the agent. */
export const NOTE_MAX = 2000;
/** The model a run uses when the sender picks none: the harness's default. */
export const DEFAULT_MODEL = "default";
const MODEL = /^[A-Za-z0-9._[\]-]{1,64}$/;
const BOARD_WRITE = "read committed" as const;

/** A machine row's view for the Send menu: the facts in Redis are the web app's to add. */
const sendMachineV = z.strictObject({ machineId: z.string(), name: z.string() });
const promptLinkV = z.strictObject({
  id: z.string(),
  kind: z.union([z.literal("thread"), z.literal("task")]),
  title: z.string().optional(),
  relation: z.union([z.literal("blocks"), z.literal("blocked"), z.literal("related")]),
  readable: z.boolean(),
});

/** What the Send menu shows before Send (design 2.3), less the machines' live facts. */
export const optionsV = z.strictObject({
  enabled: z.boolean(),
  task: z.strictObject({ id: z.string(), title: z.string(), status: z.string() }),
  /** The person may post in the task: who may send (D155). */
  mayPost: z.boolean(),
  /** Done or Canceled: Send is hidden. */
  finished: z.boolean(),
  /** The sender's own live machines, oldest first. None: Send is disabled (no_machine). */
  machines: z.array(sendMachineV),
  /** The open run, if any: Send is replaced by the run chip. */
  open: z.union([taskRunV, z.null()]),
  /** The sender's latest picks on this task, for "Send again". */
  last: z.union([
    z.strictObject({
      machineId: z.union([z.string(), z.null()]),
      model: z.string(),
      authMethod: z.string(),
    }),
    z.null(),
  ]),
  /** Who wrote the task's text (its title, description and replies), less the runs' posts. */
  authors: z.array(z.string()),
  /** The linked roots, and whether the run may read each one (the run scope). */
  links: z.array(promptLinkV),
  /**
   * The session a Send on this machine would carry on (sessionFor), for the web app's server to
   * check its turn lock first. Never sent to the browser.
   */
  reuse: z.union([z.strictObject({ machineId: z.string(), sessionId: z.string() }), z.null()]),
});

/** A chat turn to start: what the web app's server hands to its startTurn. */
const turnV = z.strictObject({
  run: z.string(),
  /** The chat turn's own ID, made with the run's turn (task_runs.turn_id). */
  turnId: z.string(),
  sessionId: z.string(),
  conversationId: z.string(),
  owner: z.string(),
  machineId: z.string(),
  model: z.union([z.string(), z.null()]),
  authMethod: z.union([z.literal("api_key"), z.literal("subscription")]),
  text: z.string(),
  /** The board and task the turn's runner works on, for its turn input. */
  board: z.string(),
  task: z.number(),
});
export type RunTurn = z.output<typeof turnV>;

const startResultV = z.strictObject({ run: taskRunV, turn: turnV });

const replyActionV = z.union([
  z.strictObject({ action: z.literal("none") }),
  z.strictObject({ action: z.literal("noted") }),
  z.strictObject({ action: z.literal("turn"), turn: turnV }),
  z.strictObject({ action: z.literal("refused"), message: z.string() }),
]);

/** A chat turn's end, as the workflow's end step read it from the session's events. */
const turnEndV = z.strictObject({
  outcome: z.union([
    z.literal("completed"),
    z.literal("interrupted"),
    z.literal("failed"),
    z.literal("lost"),
    z.literal("none"),
  ]),
  message: z.string().optional(),
  costUsd: z.number().optional(),
  /** The workflow launched an auto-continue (the chat turn time limit). */
  continued: z.boolean().optional(),
  /** The turn reached the chat turn time limit (TIME_LIMIT_MESSAGE). */
  timeLimit: z.boolean().optional(),
});

// ---------- reading ----------

/** The task #n the caller may read, or task_not_found. */
async function readableTask(
  db: Db,
  board: Board,
  caller: Caller,
  id: string,
): Promise<{ task: Task; root: Message; n: number }> {
  const n = check.messageNumber(id);
  const task = await findTask(db, board, n);
  const root = task
    ? await db.maybe<Message>(sql`select * from messages where board_id = ${board.id} and n = ${n}`)
    : null;
  if (!task || !root || root.deleted || (caller.access && !(await canRead(db, caller, root)))) {
    fail("not_a_task", `No task #${n}.`);
  }
  return { task, root, n };
}

async function canRead(db: Db, caller: Caller, root: Message): Promise<boolean> {
  await loadPaths(db, caller.access!, [root.channel]);
  return can(caller, root.channel, "read");
}

/** The task's linked roots, as the first message and the Send menu name them. */
async function runLinks(db: Db, board: Board, n: number): Promise<PromptLink[]> {
  const rows = await db.many<{ n: number; relation: PromptLink["relation"]; isTask: boolean }>(
    sql`select r.n, r.relation, (t.id is not null) as is_task from (
          select case when l.a = ${n}::bigint then l.b else l.a end as n, 'related' as relation
          from links l
          where l.board_id = ${board.id} and (l.a = ${n}::bigint or l.b = ${n}::bigint)
          union
          select tn.need as n, 'blocks' as relation from task_needs tn
          where tn.board_id = ${board.id} and tn.task = ${n}::bigint
          union
          select tn.task as n, 'blocked' as relation from task_needs tn
          where tn.board_id = ${board.id} and tn.need = ${n}::bigint
        ) r
        left join tasks t on t.board_id = ${board.id} and t.n = r.n
        order by r.n limit 100`,
  );
  if (rows.length === 0) return [];
  const readable = await runRoots(db, board, n);
  const titles = new Map(
    (
      await db.many<{ n: number; title: string | null }>(
        sql`select n, title from messages where board_id = ${board.id}
            and n = any(${rows.map((r) => r.n)}::bigint[])`,
      )
    ).map((m) => [m.n, m.title]),
  );
  const seen = new Set<number>();
  const links: PromptLink[] = [];
  for (const row of rows) {
    if (seen.has(row.n)) continue;
    seen.add(row.n);
    const ok = readable.has(row.n);
    const title = titles.get(row.n);
    links.push({
      id: String(row.n),
      kind: row.isTask ? "task" : "thread",
      relation: row.relation,
      readable: ok,
      ...(ok && title ? { title } : {}),
    });
  }
  return links;
}

/** Who wrote the task's text: the root, its description's versions and replies, less runs. */
async function taskAuthors(db: Db, board: Board, root: Message): Promise<string[]> {
  const rows = await db.many<{ actor: string }>(
    sql`select actor from (
          select m.author->>'actor' as actor, min(m.n) as first from messages m
          where m.board_id = ${board.id} and (m.n = ${root.n} or m.re = ${root.n})
            and not m.deleted
          group by 1
          union all
          select v.author as actor, 0 as first from task_description_versions v
          where v.board_id = ${board.id} and v.task_n = ${root.n}
        ) a
        where actor is not null and actor not like ${`%+${TASK_RUN_PROFILE}`}
        group by actor order by min(first), actor limit 50`,
  );
  return rows.map((r) => r.actor);
}

/** The sender's own live machines, oldest first. */
async function machinesOf(db: Db, principal: string): Promise<Machine[]> {
  return await db.many<Machine>(
    sql`select * from machines where owner = ${principal} and deleted_at is null
        order by created_at, id limit 20`,
  );
}

async function personName(db: Db, principal: string): Promise<string> {
  const row = await db.maybe<{ name: string }>(
    sql`select name from people where handle = ${principal.slice("user:".length)}`,
  );
  return row?.name || principal.slice("user:".length);
}

async function runById(db: Db, id: string): Promise<TaskRun> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) fail("not_found", "No such task run.");
  const run = await db.maybe<TaskRun>(sql`select * from task_runs where id = ${id}::uuid`);
  if (!run) fail("not_found", "No such task run.");
  return run;
}

async function boardById(db: Db, id: string): Promise<Board> {
  return (await db.maybe<Board>(sql`select * from boards where id = ${id}::uuid`))!;
}

async function viewOf(db: Db, board: Board, run: TaskRun) {
  return (await runViews(db, board, [run]))[0]!;
}

// ---------- the Send menu and starting ----------

/** What the Send menu offers the signed-in person on this task. */
export const options = internalViewerQuery({
  args: taskArg,
  returns: optionsV,
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { task, root, n } = await readableTask(ctx.db, board, caller, a.task);
    const open = await openRunOf(ctx.db, board.id, n);
    const last = await ctx.db.maybe<TaskRun>(
      sql`select * from task_runs where board_id = ${board.id} and task_n = ${n}
            and sent_by = ${caller.principal}
          order by started_at desc nulls last, id desc limit 1`,
    );
    const machines = await machinesOf(ctx.db, caller.principal);
    const lastMachine = last?.machineId
      ? (machines.find((m) => m.id === last.machineId)?.machineId ?? null)
      : null;
    return {
      enabled: runsEnabled(),
      task: { id: String(n), title: root.title ?? `#${n}`, status: task.status },
      mayPost: can(caller, root.channel, "post"),
      finished: task.status === "done" || task.status === "canceled",
      machines: machines.map((m) => ({ machineId: m.machineId, name: m.name })),
      open: open ? await viewOf(ctx.db, board, open) : null,
      last: last
        ? { machineId: lastMachine, model: last.model, authMethod: last.authMethod }
        : null,
      authors: await taskAuthors(ctx.db, board, root),
      links: await runLinks(ctx.db, board, n),
      reuse:
        last && last.host === "machine" && lastMachine
          ? { machineId: lastMachine, sessionId: last.sessionId }
          : null,
    };
  },
});

/**
 * Whether the signed-in person may send tasks at all, before any task is open: the kill switch and
 * their own live machines. The task panel's Send to agent button and the Tasks page's row action
 * read it once; the Send menu asks options for the task itself when it opens.
 */
export const availability = internalViewerQuery({
  args: {},
  returns: z.strictObject({ enabled: z.boolean(), machines: z.array(sendMachineV) }),
  handler: async (ctx) => {
    const machines = await machinesOf(ctx.db, ctx.caller.principal);
    return {
      enabled: runsEnabled(),
      machines: machines.map((m) => ({ machineId: m.machineId, name: m.name })),
    };
  },
});

/**
 * The session a new run uses: the same session when the sender's latest run on this task used
 * the same machine and that machine is still live, so the folder and Claude Code's conversation
 * carry on; otherwise a new task session (kind task, continue limit 1). The web app's server
 * refuses a Send first while that session's turn lock is held (options' reuse): the last run is
 * still stopping.
 */
async function sessionFor(
  ctx: MutationCtx,
  input: {
    board: Board;
    n: number;
    title: string;
    sender: string;
    machine: Machine;
    model: string;
  },
): Promise<{ session: HarnessSession; again: boolean }> {
  const last = await ctx.db.maybe<TaskRun>(
    sql`select * from task_runs where board_id = ${input.board.id} and task_n = ${input.n}
          and sent_by = ${input.sender}
        order by started_at desc nulls last, id desc limit 1`,
  );
  if (last && last.host === "machine" && last.machineId === input.machine.id) {
    const session = await ctx.db.maybe<HarnessSession>(
      sql`select * from harness_sessions where session_id = ${last.sessionId}`,
    );
    if (session) return { session, again: true };
  }
  const sessionId = crypto.randomUUID();
  const now = Date.now();
  const title = `#${input.n} ${input.title}`.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 120);
  const session = await ctx.db.insert("harness_sessions", {
    sessionId,
    owner: input.sender,
    title,
    sandboxName: null,
    conversationId: sessionId,
    createdAt: now,
    lastTurnAt: now,
    continueLimit: 1,
    host: "machine",
    machineId: input.machine.machineId,
    harness: "claude-code",
    modelProvider: "anthropic",
    model: input.model === DEFAULT_MODEL ? null : input.model,
    authMethod: "subscription",
    kind: "task",
  });
  return { session, again: false };
}

/** The chat turn a run starts with, for the web app's server. */
function turnOf(
  run: TaskRun,
  session: HarnessSession,
  board: Board,
  text: string,
): z.output<typeof turnV> {
  return {
    run: run.id,
    turnId: run.turnId!,
    sessionId: session.sessionId,
    conversationId: session.conversationId,
    owner: session.owner,
    machineId: session.machineId!,
    model: session.model,
    authMethod: session.authMethod,
    text,
    board: board.key,
    task: run.taskN,
  };
}

/**
 * Inserts a run and makes the start's server moves (1.4): In Progress from Backlog or Todo,
 * the sender assigned when nobody is, and task.run_started. The caller's write is the sender's.
 */
async function insertRun(
  w: BoardWrite,
  input: {
    task: Task;
    session: HarnessSession;
    machine: Machine;
    model: string;
    note: string | null;
    prompt: string;
  },
): Promise<TaskRun> {
  const sender = w.caller.principal;
  await ensureRunActor(w.db, sender, w.now);
  let run: TaskRun;
  try {
    run = await w.savepoint(async () =>
      w.db.insert("task_runs", {
        boardId: w.board.id,
        taskN: input.task.n,
        sessionId: input.session.sessionId,
        sentBy: sender,
        actor: runActor(sender),
        host: "machine",
        machineId: input.machine.id,
        model: input.model,
        authMethod: "subscription",
        note: input.note,
        prompt: input.prompt,
        state: "starting",
        asking: false,
        pendingFrom: null,
        turns: 1,
        turnId: crypto.randomUUID(),
        turnStartedAt: w.now,
        statusBefore: null,
        movedSeq: null,
        queuedAt: null,
        startedAt: w.now,
        endedAt: null,
        outcome: null,
        stoppedBy: null,
        error: null,
        costUsd: 0,
        seenAt: null,
      }),
    );
  } catch (error) {
    const open = await openRunOf(w.db, w.board.id, input.task.n);
    if (open) failWith("run_active", "This task already has a run.", { run: open.id });
    throw error;
  }
  await appendTaskEvent(w, input.task.n, "task.run_started", {
    run: run.id,
    host: "machine",
    machine: input.machine.name,
    model: input.model,
    authMethod: "subscription",
  });
  let task = input.task;
  if (task.status === "backlog" || task.status === "todo") {
    const seq = await serverStatusMove(w, task, "in_progress", "agent_run");
    await w.db.exec(
      sql`update task_runs set status_before = ${task.status}, moved_seq = ${seq}
          where id = ${run.id}::uuid`,
    );
    task = (await findTask(w.db, w.board, task.n))!;
  }
  await serverAssign(w, task, sender, "agent_run");
  if (input.note) await postMessage(w, { re: task.n, text: `Note for Claude: ${input.note}` });
  run = (await w.db.maybe<TaskRun>(sql`select * from task_runs where id = ${run.id}::uuid`))!;
  hintRun(w.ctx, w.board, run);
  return run;
}

/**
 * Starts a run (one transaction): the switch, who may send (D155) and the task, the session, the
 * run row, the server moves and the note. The web app's server checked the machine's live facts
 * (its subscription login and supervisor version) first, and starts the chat turn after.
 */
export const start = internalViewerMutation({
  args: {
    ...taskArg,
    host: z.string().optional(),
    machineId: z.string().optional(),
    model: z.string().optional(),
    authMethod: z.string().optional(),
    note: z.string().optional(),
  },
  returns: startResultV,
  isolation: BOARD_WRITE,
  handler: async (ctx, a) => {
    if (!runsEnabled()) fail("runs_disabled", "Sending tasks to an agent is turned off.");
    if (ctx.caller.kind !== "person" || ctx.caller.viewer !== true) {
      fail("forbidden", "Only a signed-in person sends a task to an agent.");
    }
    // Machines only (O80): no sandbox, and the sender's own subscription.
    if ((a.host ?? "machine") !== "machine") {
      fail("invalid_request", "Task runs run on one of your machines.");
    }
    if ((a.authMethod ?? "subscription") !== "subscription") {
      fail("invalid_request", "Task runs use your Claude subscription.");
    }
    const model = a.model ?? DEFAULT_MODEL;
    if (!MODEL.test(model)) fail("invalid_request", "That is not a model name.");
    const note = a.note?.trim() ? a.note.trim() : null;
    if (note && Array.from(note).length > NOTE_MAX) {
      fail("too_large", `A note is up to ${NOTE_MAX} characters.`);
    }
    const machines = await machinesOf(ctx.db, ctx.caller.principal);
    if (machines.length === 0) {
      fail("no_machine", "Set up a machine in Settings → Machines to send tasks to an agent.");
    }
    const board = await lockBoard(ctx.db, a.board);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { task, root, n } = await readableTask(ctx.db, board, caller, a.task);
    if (!can(caller, root.channel, "post")) fail("forbidden", "You can't post in this task.");
    if (task.status === "done" || task.status === "canceled") {
      fail("task_finished", `#${n} is ${task.status === "done" ? "Done" : "Canceled"}.`);
    }
    const open = await openRunOf(ctx.db, board.id, n);
    if (open) failWith("run_active", "This task already has a run.", { run: open.id });
    const machine = a.machineId ? machines.find((m) => m.machineId === a.machineId) : machines[0];
    if (!machine) fail("machine_deleted", "That machine was deleted or is not yours.");

    const w = new BoardWrite(ctx, board, caller);
    const { session, again } = await sessionFor(ctx, {
      board,
      n,
      title: root.title ?? `#${n}`,
      sender: caller.principal,
      machine,
      model,
    });
    const senderName = await personName(ctx.db, caller.principal);
    const prompt = again
      ? sentAgainPrompt(String(n), senderName, await repliesSince(ctx.db, board, n, null))
      : taskRunPrompt({
          task: String(n),
          board: board.name,
          senderName,
          sender: caller.principal,
          links: await runLinks(ctx.db, board, n),
          hasNote: note !== null,
        });
    const run = await insertRun(w, { task, session, machine, model, note, prompt });
    await w.commit();
    return { run: await viewOf(ctx.db, board, run), turn: turnOf(run, session, board, prompt) };
  },
});

// ---------- stopping and ending ----------

/**
 * Records who pressed Stop (anyone who may post in the task), before the host is asked to stop:
 * whichever writer ends the run then reads stopped_by and ends it stopped. Returns the run and,
 * when the run had moved the task and it still has that status, the status to offer moving it
 * back to ("Stopped. Move #12 back to Todo?").
 */
export const stop = internalViewerMutation({
  args: { run: z.string() },
  returns: z.strictObject({
    run: taskRunV,
    moveBack: z.union([z.string(), z.null()]),
  }),
  handler: async (ctx, a) => {
    const run = await runById(ctx.db, a.run);
    const board = await boardById(ctx.db, run.boardId);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { root } = await readableTask(ctx.db, board, caller, String(run.taskN)).catch(() =>
      fail("not_found", "No such task run."),
    );
    if (!can(caller, root.channel, "post")) fail("forbidden", "You can't stop this run.");
    if (run.endedAt === null && run.stoppedBy === null) {
      await ctx.db.exec(
        sql`update task_runs set stopped_by = ${caller.actor}
            where id = ${run.id}::uuid and ended_at is null and stopped_by is null`,
      );
    }
    const fresh = await runById(ctx.db, run.id);
    let moveBack: string | null = null;
    if (fresh.statusBefore && fresh.movedSeq !== null) {
      const task = await findTask(ctx.db, board, run.taskN);
      if (task && task.status === "in_progress") moveBack = fresh.statusBefore;
    }
    return { run: await viewOf(ctx.db, board, fresh), moveBack };
  },
});

/** Ends a run, once: tokens revoked, the status moves, the reply and the event. */
export const finish = internalMutation({
  args: {
    run: z.string(),
    outcome: taskRunOutcomeV,
    error: z.string().optional(),
    costUsd: z.number().optional(),
  },
  returns: z.union([taskRunV, z.null()]),
  isolation: BOARD_WRITE,
  handler: async (ctx, a) => {
    const run = await runById(ctx.db, a.run);
    const ended = await onRunBoard(ctx, run.boardId, (w) =>
      endRun(w, run.id, a.outcome, {
        ...(a.error !== undefined ? { error: a.error.slice(0, 2000) } : {}),
        ...(a.costUsd !== undefined ? { costUsd: a.costUsd } : {}),
      }),
    );
    return ended ? await viewOf(ctx.db, await boardById(ctx.db, run.boardId), ended) : null;
  },
});

// ---------- the run token ----------

/**
 * A run token for one runner start of the run's current chat turn, made inside the workflow step
 * (never a step argument or return value): the run's earlier tokens are revoked first, and only
 * the hash is stored. Refused for a run that has ended and for any chat turn but its current one,
 * so an older chat turn's runner start never gets a token. Returns the token with what the turn
 * input's board field carries (no secret).
 */
export const mintToken = internalMutation({
  args: { run: z.string(), turnId: z.string() },
  returns: z.strictObject({
    token: z.string(),
    runId: z.string(),
    board: z.string(),
    task: z.number(),
    rules: z.string(),
  }),
  handler: async (ctx, a) => {
    const run = /^[0-9a-f-]{36}$/i.test(a.run)
      ? await ctx.db.maybe<TaskRun>(
          sql`select * from task_runs where id = ${a.run}::uuid and ended_at is null for update`,
        )
      : null;
    if (!run) fail("run_ended", "This task run has ended.");
    if (run.turnId !== a.turnId) fail("run_ended", "This chat turn of the run has ended.");
    const board = await boardById(ctx.db, run.boardId);
    const now = Date.now();
    await ctx.db.exec(
      sql`update tokens set revoked_at = ${now} where run_id = ${run.id}::uuid and revoked_at is null`,
    );
    const token = `${TASK_TOKEN_PREFIX}${base64urlnopad.encode(randomBytes(32))}`;
    await ctx.db.insert("tokens", {
      hash: sha256Hex(token),
      hint: token.slice(-4),
      kind: "task",
      name: `Task run on #${run.taskN}`,
      principal: run.sentBy,
      can: null,
      createdBy: run.sentBy,
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
      boardId: run.boardId,
      taskN: run.taskN,
      runId: run.id,
      expiresAt: now + TOKEN_LIFE_MS,
    } as Omit<Token, "id">);
    return {
      token,
      runId: run.id,
      board: board.key,
      task: run.taskN,
      rules: taskRunRules(String(run.taskN)),
    };
  },
});

/** The kind of a token, for the MCP server's tool set (person, service or task); null if unknown. */
export const tokenKind = internalQuery({
  args: { token: z.string() },
  returns: z.union([z.literal("person"), z.literal("service"), z.literal("task"), z.null()]),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<{ kind: Token["kind"] }>(
      sql`select kind from tokens where hash = ${sha256Hex(a.token)}`,
    );
    return row?.kind ?? null;
  },
});

// ---------- turns ----------

/**
 * The replies a turn's message quotes: every reply in the task from `from` on (or since the
 * run's latest own post), by anyone but a run, oldest first.
 */
async function repliesSince(
  db: Db,
  board: Board,
  n: number,
  run: TaskRun | null,
): Promise<QuotedReply[]> {
  let from = 0;
  if (run) {
    const own = await db.maybe<{ n: number }>(
      sql`select max(n) as n from messages
          where board_id = ${board.id} and re = ${n} and author->>'actor' = ${run.actor}`,
    );
    from = (own?.n ?? 0) + 1;
    if (run.pendingFrom !== null) from = Math.min(from, run.pendingFrom);
  } else {
    // Sent again: the replies since the latest run ended.
    const ended = await db.maybe<{ endedAt: number | null }>(
      sql`select max(ended_at) as ended_at from task_runs
          where board_id = ${board.id} and task_n = ${n}`,
    );
    const after = ended?.endedAt ?? 0;
    const first = await db.maybe<{ n: number | null }>(
      sql`select min(n) as n from messages
          where board_id = ${board.id} and re = ${n} and created_at > ${after}`,
    );
    from = first?.n ?? Number.MAX_SAFE_INTEGER;
  }
  const rows = await db.many<{ text: string; author: { actor: string; principal: string } }>(
    sql`select text, author from messages
        where board_id = ${board.id} and re = ${n} and n >= ${from} and not deleted
          and author->>'actor' not like ${`%+${TASK_RUN_PROFILE}`}
        order by n desc limit 50`,
  );
  const names = new Map<string, string>();
  const out: QuotedReply[] = [];
  for (const row of rows.reverse()) {
    const p = row.author.principal;
    if (!names.has(p)) names.set(p, p.startsWith("user:") ? await personName(db, p) : p);
    out.push({ name: names.get(p)!, text: row.text });
  }
  return out;
}

/** The next turn of an open run: one more turn, the pending reply given to it. */
async function nextTurn(w: BoardWrite, run: TaskRun): Promise<z.output<typeof turnV> | null> {
  if (run.turns >= MAX_TURNS) return null;
  const text = laterTurnPrompt(
    String(run.taskN),
    await repliesSince(w.db, w.board, run.taskN, run),
  );
  await w.db.exec(
    sql`update task_runs set state = 'working', turns = turns + 1, pending_from = null,
          asking = false, turn_id = ${crypto.randomUUID()}, turn_started_at = ${w.now}
        where id = ${run.id}::uuid`,
  );
  const session = (await w.db.maybe<HarnessSession>(
    sql`select * from harness_sessions where session_id = ${run.sessionId}`,
  ))!;
  const fresh = (await w.db.maybe<TaskRun>(
    sql`select * from task_runs where id = ${run.id}::uuid`,
  ))!;
  hintRun(w.ctx, w.board, fresh);
  return turnOf(fresh, session, w.board, text);
}

/**
 * Did the run's actor do anything in its task during the current chat turn (a reply, a status
 * move or a question)? Only this task and this turn: the actor is the same for every run its
 * sender has, on every task.
 */
async function boardActivity(db: Db, run: TaskRun): Promise<boolean> {
  const since = run.turnStartedAt ?? run.startedAt ?? 0;
  const row = await db.maybe<{ any: boolean }>(
    sql`select exists (
          select 1 from events e
          where e.board_id = ${run.boardId} and e.at >= ${since}
            and e.by->>'actor' = ${run.actor}
            and (e.subject = ${run.taskN}::bigint or e.payload->>'re' = ${String(run.taskN)})
        ) as any`,
  );
  return row?.any ?? false;
}

/**
 * Applies a chat turn's end to its run (design 2.12's table), once: only the run's current chat
 * turn (turn_id) counts, and applying its end clears turn_id, so an end step that runs again, an
 * older chat turn's workflow run or the backstop reading an older turn changes nothing. Every
 * applied end revokes the run's tokens: each runner start mints a fresh one. Returns the next
 * turn to start, when a pending reply continues the run, or null.
 */
export const turnEnded = internalMutation({
  args: { run: z.string(), turnId: z.string(), turn: turnEndV },
  returns: z.strictObject({ next: z.union([turnV, z.null()]) }),
  isolation: BOARD_WRITE,
  handler: async (ctx, a) => {
    if (!/^[0-9a-f-]{36}$/i.test(a.run)) return { next: null };
    const open = await ctx.db.maybe<TaskRun>(
      sql`select * from task_runs where id = ${a.run}::uuid and ended_at is null`,
    );
    if (!open || open.turnId !== a.turnId) return { next: null };
    const next = await onRunBoard(ctx, open.boardId, async (w) => {
      const run = (await w.db.maybe<TaskRun>(
        sql`select * from task_runs where id = ${open.id}::uuid for update`,
      ))!;
      if (run.endedAt !== null || run.turnId !== a.turnId) return null;
      const t = a.turn;
      // An automatic continue carries the run on with its own chat turn (turnContinued).
      if (t.outcome === "failed" && t.timeLimit && t.continued) return null;
      await w.db.exec(
        sql`update task_runs set turn_id = null, cost_usd = cost_usd + ${t.costUsd ?? 0}
            where id = ${run.id}::uuid`,
      );
      await w.db.exec(
        sql`update tokens set revoked_at = ${w.now}
            where run_id = ${run.id}::uuid and revoked_at is null`,
      );
      const end = async (outcome: z.output<typeof taskRunOutcomeV>, error?: string) => {
        await endRun(w, run.id, outcome, error ? { error } : {});
        return null;
      };
      if (run.stoppedBy) return await end("stopped");
      switch (t.outcome) {
        case "completed": {
          if (run.pendingFrom !== null) {
            if (run.turns >= MAX_TURNS) return await end("limit", "turns");
            return await nextTurn(w, run);
          }
          if (run.asking) {
            await w.db.exec(
              sql`update task_runs set state = 'waiting', asking = false
                  where id = ${run.id}::uuid`,
            );
            hintRun(w.ctx, w.board, { ...run, state: "waiting" });
            return null;
          }
          if (!(await boardActivity(w.db, run))) {
            return await end("failed", "The agent could not reach the board.");
          }
          return await end("completed");
        }
        case "interrupted":
          return await end("stopped", t.message);
        case "failed":
          if (t.timeLimit) return await end("limit", "time");
          return await end("failed", t.message ?? "The chat turn failed.");
        case "lost":
          return await end("lost", t.message ?? "The runner stopped answering.");
        default:
          return await end("lost", "The chat turn ended with no result.");
      }
    });
    return { next: next ?? null };
  },
});

/**
 * An automatic continue took over the run (the chat turn time limit): the new chat turn becomes
 * the run's current one, so its end is the one turnEnded applies. turn_started_at stays: the
 * board activity of the turn it continues counts for it. A step that runs again finds it done.
 * False when the run has ended or another chat turn is current.
 */
export const turnContinued = internalMutation({
  args: { run: z.string(), from: z.string(), to: z.string() },
  returns: z.boolean(),
  handler: async (ctx, a) => {
    if (!/^[0-9a-f-]{36}$/i.test(a.run)) return false;
    const changed = await ctx.db.exec(
      sql`update task_runs set turn_id = ${a.to}
          where id = ${a.run}::uuid and ended_at is null and turn_id in (${a.from}, ${a.to})`,
    );
    return changed > 0;
  },
});

/**
 * The runner of the run's current chat turn started (the machine's launch report): a starting
 * run is working now, and the run card and the row chip say so.
 */
export const turnRunning = internalMutation({
  args: { run: z.string(), turnId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (!/^[0-9a-f-]{36}$/i.test(a.run)) return null;
    const run = await ctx.db.maybe<TaskRun>(
      sql`update task_runs set state = 'working'
          where id = ${a.run}::uuid and ended_at is null and state = 'starting'
            and turn_id = ${a.turnId}
          returning *`,
    );
    if (run) hintRun(ctx, await boardById(ctx.db, run.boardId), run);
    return null;
  },
});

/**
 * The run's current tool, as the chat turn's heartbeat check read it from the session's events
 * (the newest tool call of the chat turn that has not finished; null when none is running). Only
 * a light hint: the run card shows the name, and nothing is stored. Nothing when the run has
 * ended or this chat turn is not its current one.
 */
export const runTool = internalMutation({
  args: { run: z.string(), turnId: z.string(), tool: z.string().max(200).nullable() },
  returns: z.null(),
  handler: async (ctx, a) => {
    if (!/^[0-9a-f-]{36}$/i.test(a.run)) return null;
    const run = await ctx.db.maybe<TaskRun>(
      sql`select * from task_runs
          where id = ${a.run}::uuid and ended_at is null and turn_id = ${a.turnId}`,
    );
    if (run) hintRunTool(ctx, await boardById(ctx.db, run.boardId), run, a.tool);
    return null;
  },
});

// ---------- replies ----------

/**
 * A person replied in a task that has a run (design 2.6's reply table): a reply that mentions the
 * run's actor continues a waiting run at once, is noted for a working one, and starts a new run in
 * the same session after a completed one (only the machine's owner may). The mentions are the
 * stored message's, never the request's.
 */
export const afterReply = internalMutation({
  args: { board: z.string(), task: z.number(), n: z.number() },
  returns: replyActionV,
  isolation: BOARD_WRITE,
  handler: async (ctx, a) => {
    const board = await lockBoard(ctx.db, a.board);
    const found = await mentionedRun(ctx.db, board, a.task, a.n);
    if (!found) return { action: "none" as const };
    const { message, latest } = found;
    const w = new SystemWrite(ctx, board);
    let out: z.output<typeof replyActionV> = { action: "none" };
    if (latest.endedAt === null) {
      if (latest.state === "waiting") {
        const turn = await nextTurn(w, { ...latest, pendingFrom: latest.pendingFrom ?? a.n });
        out = turn ? { action: "turn", turn } : { action: "none" };
        if (!turn) await endRun(w, latest.id, "limit", { error: "turns" });
      } else if (latest.pendingFrom === null) {
        await w.db.exec(
          sql`update task_runs set pending_from = ${a.n} where id = ${latest.id}::uuid`,
        );
        out = { action: "noted" };
      } else {
        out = { action: "noted" };
      }
    } else if (latest.outcome === "completed") {
      out = await restart(ctx, w, board, latest, message);
    }
    await w.commit();
    return out;
  },
});

/** What a mentioning reply after a completed run would do (restartPlan). */
type RestartPlan =
  | { kind: "none" }
  | { kind: "refused"; message: string }
  | { kind: "go"; task: Task; session: HarnessSession; machine: Machine; person: Person };

/**
 * Whether a mentioning reply after a completed run starts a new run in the same session, by the
 * replier: only on a live machine the replier owns, and on a task that is not finished.
 */
async function restartPlan(
  db: Db,
  board: Board,
  latest: TaskRun,
  message: Message,
): Promise<RestartPlan> {
  const replier = message.author.principal;
  const refuse = (text: string) => ({ kind: "refused" as const, message: text });
  if (!runsEnabled()) return refuse("Sending tasks to an agent is turned off.");
  if (!replier.startsWith("user:")) return { kind: "none" };
  const machine = latest.machineId
    ? await db.maybe<Machine>(sql`select * from machines where id = ${latest.machineId}::uuid`)
    : null;
  if (!machine || machine.deletedAt !== null) {
    return refuse("The run's machine was deleted. Use Send to agent to start again.");
  }
  if (machine.owner !== replier) {
    const senderName = await personName(db, latest.sentBy);
    return refuse(
      `Only ${senderName} can continue on their machine. Use Send to agent to run it on your own machine.`,
    );
  }
  const task = await findTask(db, board, latest.taskN);
  if (!task || task.status === "done" || task.status === "canceled") return { kind: "none" };
  const session = await db.maybe<HarnessSession>(
    sql`select * from harness_sessions where session_id = ${latest.sessionId}`,
  );
  if (!session) return { kind: "none" };
  const person = await db.maybe<Person>(
    sql`select * from people where handle = ${replier.slice("user:".length)}`,
  );
  if (!person || person.disabledAt !== null) return { kind: "none" };
  return { kind: "go", task, session, machine, person };
}

/** The reply and its task's latest run, when the reply mentions that run's actor. */
async function mentionedRun(
  db: Db,
  board: Board,
  task: number,
  n: number,
): Promise<{ message: Message; latest: TaskRun } | null> {
  const message = await db.maybe<Message>(
    sql`select * from messages where board_id = ${board.id} and n = ${n}`,
  );
  if (!message || message.re !== task || message.deleted) return null;
  const latest = await latestRunOf(db, board.id, task);
  if (!latest || !message.mentions.includes(latest.actor)) return null;
  return { message, latest };
}

/**
 * The machine and session a reply would start a new run on (after a completed run), for the web
 * app's server to check the machine's live facts and the session's turn lock before afterReply,
 * as it does for Send. Null when the reply would not start a new run.
 */
export const replyRestart = internalQuery({
  args: { board: z.string(), task: z.number(), n: z.number() },
  returns: z.union([
    z.strictObject({ machineId: z.string(), name: z.string(), sessionId: z.string() }),
    z.null(),
  ]),
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const found = await mentionedRun(ctx.db, board, a.task, a.n);
    if (!found || found.latest.endedAt === null || found.latest.outcome !== "completed") {
      return null;
    }
    const plan = await restartPlan(ctx.db, board, found.latest, found.message);
    if (plan.kind !== "go") return null;
    return {
      machineId: plan.machine.machineId,
      name: plan.machine.name,
      sessionId: plan.session.sessionId,
    };
  },
});

/** A mentioning reply after a completed run: a new run in the same session, by the replier. */
async function restart(
  ctx: MutationCtx,
  system: BoardWrite,
  board: Board,
  latest: TaskRun,
  message: Message,
): Promise<z.output<typeof replyActionV>> {
  const plan = await restartPlan(ctx.db, board, latest, message);
  if (plan.kind === "none") return { action: "none" };
  if (plan.kind === "refused") return { action: "refused", message: plan.message };
  const { task, session, machine, person } = plan;
  const replier = message.author.principal;
  const as = system.fork({ ...personCaller(person, null), access: systemAccess() });
  const prompt = sentAgainPrompt(
    String(latest.taskN),
    await personName(ctx.db, replier),
    await repliesSince(ctx.db, board, latest.taskN, null),
  );
  const run = await insertRun(as, {
    task,
    session,
    machine,
    model: latest.model,
    note: null,
    prompt,
  });
  system.join(as);
  return { action: "turn", turn: turnOf(run, session, board, prompt) };
}

// ---------- the minute job ----------

/**
 * The minute job's backstop, its database half: ends runs that waited 7 days (expired), revokes
 * expired task tokens, and lists the starting and working runs quiet for 15 minutes with their
 * current chat turns, which the web app's server checks in Redis (a turn lock, that chat turn's
 * end).
 */
export const backstop = internalMutation({
  args: {},
  returns: z.strictObject({
    expired: z.number(),
    quiet: z.array(
      z.strictObject({
        run: z.string(),
        sessionId: z.string(),
        turnId: z.union([z.string(), z.null()]),
      }),
    ),
  }),
  isolation: BOARD_WRITE,
  handler: async (ctx) => {
    const now = Date.now();
    await ctx.db.exec(
      sql`update tokens set revoked_at = ${now}
          where kind = 'task' and revoked_at is null and expires_at < ${now}`,
    );
    const waiting = await ctx.db.many<TaskRun>(
      sql`select r.* from task_runs r
          where r.state = 'waiting' and r.ended_at is null
            and coalesce((select max(e.at) from events e
                          where e.board_id = r.board_id and e.subject = r.task_n
                            and e.type = 'task.run_asked'
                            and e.payload->>'run' = r.id::text), r.started_at) < ${now - WAIT_MAX_MS}
          limit 50`,
    );
    for (const run of waiting) {
      await onRunBoard(ctx, run.boardId, (w) => endRun(w, run.id, "expired"));
    }
    const quiet = await ctx.db.many<{ id: string; sessionId: string; turnId: string | null }>(
      sql`select r.id, r.session_id, r.turn_id from task_runs r
          join harness_sessions s on s.session_id = r.session_id
          where r.ended_at is null and r.state in ('starting', 'working')
            and s.last_turn_at < ${now - QUIET_MAX_MS}
          order by r.started_at limit 50`,
    );
    return {
      expired: waiting.length,
      quiet: quiet.map((r) => ({ run: r.id, sessionId: r.sessionId, turnId: r.turnId })),
    };
  },
});

/** Starts the oldest queued run on a board when there is room. The sandbox queue only: O80. */
export const startNext = internalMutation({
  args: boardArg,
  returns: z.null(),
  handler: async () => null,
});

// ---------- the run card and the lists ----------

/** A task's latest run, for the run card. */
export const forTask = viewerQuery({
  args: taskArg,
  returns: z.union([returns.taskRun, z.null()]),
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { n } = await readableTask(ctx.db, board, caller, a.task);
    const run = await latestRunOf(ctx.db, board.id, n);
    return run ? await viewOf(ctx.db, board, run) : null;
  },
});

const PAGE = 50;

function cursorOf(runs: TaskRun[]): string | null {
  const last = runs[PAGE - 1];
  return runs.length > PAGE && last ? `${last.startedAt ?? 0}:${last.id}` : null;
}

function beforeSql(before: string | undefined) {
  if (!before) return sql.empty;
  const m = /^(\d{1,16}):([0-9a-f-]{36})$/i.exec(before);
  if (!m) fail("invalid_cursor", "The cursor is not one we issued.");
  return sql`and (coalesce(started_at, 0), id) < (${Number(m[1])}::bigint, ${m[2]}::uuid)`;
}

/** Every run of a task, newest first (the "..." menu's Agent runs). */
export const listForTask = viewerQuery({
  args: { ...taskArg, before: z.string().optional() },
  returns: returns.taskRuns,
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { n } = await readableTask(ctx.db, board, caller, a.task);
    const rows = await ctx.db.many<TaskRun>(
      sql`select * from task_runs where board_id = ${board.id} and task_n = ${n}
          ${beforeSql(a.before)}
          order by coalesce(started_at, 0) desc, id desc limit ${PAGE + 1}`,
    );
    return { runs: await runViews(ctx.db, board, rows.slice(0, PAGE)), next: cursorOf(rows) };
  },
});

/** Board owners: the board's runs, newest first (Settings, Agent runs). */
export const listForBoard = viewerQuery({
  args: { ...boardArg, person: z.string().optional(), before: z.string().optional() },
  returns: returns.taskRuns,
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    await withAccess(ctx.db, board, ctx.caller);
    if (ctx.caller.role !== "owner") fail("forbidden", "Only owners see the board's agent runs.");
    const person = a.person ? `user:${a.person.replace(/^@/, "").toLowerCase()}` : null;
    const rows = await ctx.db.many<TaskRun>(
      sql`select * from task_runs where board_id = ${board.id}
          ${person ? sql`and sent_by = ${person}` : sql.empty}
          ${beforeSql(a.before)}
          order by coalesce(started_at, 0) desc, id desc limit ${PAGE + 1}`,
    );
    return { runs: await runViews(ctx.db, board, rows.slice(0, PAGE)), next: cursorOf(rows) };
  },
});

/** Marks a run's ending seen by the sender or the assignee (opening the task does it too). */
export const seen = viewerMutation({
  args: { run: z.string() },
  returns: returns.mark,
  handler: async (ctx, a) => {
    const run = await runById(ctx.db, a.run);
    const board = await boardById(ctx.db, run.boardId);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    await readableTask(ctx.db, board, caller, String(run.taskN)).catch(() =>
      fail("not_found", "No such task run."),
    );
    const task = await findTask(ctx.db, board, run.taskN);
    const mine = run.sentBy === caller.principal || task?.assignee === caller.principal;
    if (mine && run.endedAt !== null && run.seenAt === null) {
      await ctx.db.exec(
        sql`update task_runs set seen_at = ${Date.now()} where id = ${run.id}::uuid`,
      );
      ctx.changed(boardTopic(board.key));
    }
    return null;
  },
});

/** The session's open run's id, for the workflow (null for a /chat session or an ended run). */
export const openForSession = internalQuery({
  args: { sessionId: z.string() },
  returns: z.union([
    z.strictObject({ run: z.string(), stoppedBy: z.union([z.string(), z.null()]) }),
    z.null(),
  ]),
  handler: async (ctx, a) => {
    const run = await ctx.db.maybe<TaskRun>(
      sql`select * from task_runs where session_id = ${a.sessionId} and ended_at is null
          order by started_at desc limit 1`,
    );
    return run ? { run: run.id, stoppedBy: run.stoppedBy } : null;
  },
});

/**
 * How far back keyUse looks for a machine's sessions: twice the turn lock's 6 hours
 * (TURN_LOCK_TTL_SECONDS in the harness provider's generic/keys.ts), the longest a chat turn may
 * run. A session whose chat turn runs or starts now had last_turn_at set when that chat turn, or
 * the one it continues, started, so it is always listed, however many sessions the machine has.
 */
const KEY_USE_WINDOW_MS = 2 * 6 * 60 * 60 * 1000;

/**
 * What keeps the company's API key and task runs apart on one machine (design 2.9): its owner's
 * /chat sessions there that use the API key auth method, and its task run sessions, each with a
 * chat turn in the last KEY_USE_WINDOW_MS, and the task run open there, if any. The web app's
 * server checks the sessions' turn locks and the machine's runners in Redis: a task run never
 * starts or continues while an API key chat runs there, and an API key chat never starts while a
 * task run is open there.
 */
export const keyUse = internalQuery({
  args: { machineId: z.string() },
  returns: z.strictObject({
    apiKeyChats: z.array(z.string()),
    taskSessions: z.array(z.string()),
    openRun: z.union([
      z.strictObject({ board: z.string(), task: z.number(), waiting: z.boolean() }),
      z.null(),
    ]),
  }),
  handler: async (ctx, a) => {
    const since = Date.now() - KEY_USE_WINDOW_MS;
    const sessions = await ctx.db.many<{ sessionId: string; kind: string }>(
      sql`select session_id, kind from harness_sessions
          where host = 'machine' and machine_id = ${a.machineId} and last_turn_at >= ${since}
            and (kind = 'task' or (kind = 'chat' and auth_method = 'api_key'))
          order by last_turn_at desc`,
    );
    const open = await ctx.db.maybe<{ board: string; taskN: number; state: string }>(
      sql`select b.key as board, r.task_n, r.state from task_runs r
          join machines m on m.id = r.machine_id join boards b on b.id = r.board_id
          where m.machine_id = ${a.machineId} and r.ended_at is null
          order by r.started_at desc nulls last limit 1`,
    );
    return {
      apiKeyChats: sessions.filter((x) => x.kind === "chat").map((x) => x.sessionId),
      taskSessions: sessions.filter((x) => x.kind === "task").map((x) => x.sessionId),
      openRun: open
        ? { board: open.board, task: Number(open.taskN), waiting: open.state === "waiting" }
        : null,
    };
  },
});

/**
 * A run's session and owner, for the task run routes: the stop route and Show work (only the
 * sender sees a machine run's events). Null when the run is not readable to the caller.
 */
export const forRoute = internalViewerQuery({
  args: { run: z.string() },
  returns: z.union([
    z.strictObject({
      run: taskRunV,
      sessionId: z.string(),
      sender: z.string(),
      mayPost: z.boolean(),
      isSender: z.boolean(),
    }),
    z.null(),
  ]),
  handler: async (ctx, a) => {
    if (!/^[0-9a-f-]{36}$/i.test(a.run)) return null;
    const run = await ctx.db.maybe<TaskRun>(sql`select * from task_runs where id = ${a.run}::uuid`);
    if (!run) return null;
    const board = await boardById(ctx.db, run.boardId);
    let caller: Caller;
    try {
      caller = await withAccess(ctx.db, board, ctx.caller);
      const { root } = await readableTask(ctx.db, board, caller, String(run.taskN));
      return {
        run: await viewOf(ctx.db, board, run),
        sessionId: run.sessionId,
        sender: run.sentBy,
        mayPost: can(caller, root.channel, "post"),
        isSender: run.sentBy === caller.principal,
      };
    } catch {
      return null;
    }
  },
});

export { costOf };
