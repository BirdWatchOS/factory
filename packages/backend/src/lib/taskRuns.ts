// Task runs inside a board write (D150; docs/plans/board/04-tasks.md, "Send to agent"): ending a
// run once, with the status moves the server makes, the run's own reply and its event; stopping
// the open run when a person moves the task to Done or Canceled or deletes it; and the views the
// run card, the lists and the Inbox read. src/taskRuns.ts holds the functions the web app's
// server calls; the web app's server does what needs the host (starting and stopping chat turns)
// and registers its part as hooks (setTaskRunHooks), which run once, after the write commits.
import type { Board, Person, Task, TaskRun, TaskRunOutcome, TaskStatus } from "../db/rows";
import { type Db, sql } from "../db/sql";
import type { MutationCtx } from "../functions";
import { boardTopic } from "../realtime";
import type { LiveHint } from "../realtime-channels";
import { getRuntime } from "../runtime";
import { systemAccess } from "./access";
import { type BoardWrite, findMessage, findTask, lockBoardById, SystemWrite } from "./board";
import { type Caller, personCaller } from "./caller";
import { postMessage } from "./content";
import { runActor, TASK_RUN_PROFILE } from "./runScope";
import { appendTaskEvent, serverStatusMove } from "./tasks";
import { statusName } from "./taskStatus";

/** Most turns one run may take: its first, and each that a reply or a pending reply started. */
export const MAX_TURNS = 30;
/** How long a run waits for a reply before it ends expired. */
export const WAIT_MAX_MS = 7 * 24 * 60 * 60_000;
/** How long a task token works from each mint. */
export const TOKEN_LIFE_MS = 12 * 60 * 60_000;
/** The minute job ends a starting or working run whose session showed no life this long. */
export const QUIET_MAX_MS = 15 * 60_000;

/** The kill switch (P160): Send to agent is off unless TASK_RUNS_ENABLED=1. */
export function runsEnabled(): boolean {
  return process.env.TASK_RUNS_ENABLED === "1";
}

/** What the web app's server does for task runs once a write commits (apps/factory server). */
export interface TaskRunHooks {
  /**
   * A run ended while its chat turn may still be running (Stop from a task change): ask the host
   * to stop that session's chat turn. Never throws.
   */
  stopSession?(sessionId: string): Promise<void>;
  /** A person replied in a task that has a run: continue, note or restart it (taskRuns.afterReply). */
  replied?(reply: { board: string; task: number; n: number }): Promise<void>;
}

let hooks: TaskRunHooks = {};

/** Sets the hooks (the web app's server, once per process; tests set fakes). */
export function setTaskRunHooks(next: TaskRunHooks): void {
  hooks = next;
}

export function taskRunHooks(): TaskRunHooks {
  return hooks;
}

/** A run's numeric cost: Postgres numeric reads as a string. */
export function costOf(run: Pick<TaskRun, "costUsd">): number {
  const n = Number(run.costUsd);
  return Number.isFinite(n) ? n : 0;
}

/** A task's latest run as task views carry it (validators.ts runSummaryV). */
export function runSummary(run: TaskRun) {
  return {
    id: run.id,
    state: run.state,
    outcome: run.outcome,
    sender: run.sentBy,
    actor: run.actor,
    host: run.host,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    seenAt: run.seenAt,
  };
}

/** A run as the run card and the Agent runs lists show it (validators.ts taskRunV). */
export function runView(run: TaskRun, board: Pick<Board, "name">, machineId: string | null) {
  return {
    ...runSummary(run),
    board: board.name,
    task: String(run.taskN),
    sessionId: run.sessionId,
    machineId,
    model: run.model,
    authMethod: run.authMethod,
    note: run.note,
    prompt: run.prompt,
    turns: run.turns,
    stoppedBy: run.stoppedBy,
    error: run.error,
    costUsd: costOf(run),
  };
}

/** These runs' views, with their sessions' machines read in one query. */
export async function runViews(db: Db, board: Pick<Board, "name">, runs: readonly TaskRun[]) {
  const sessions = [...new Set(runs.map((r) => r.sessionId))];
  const rows =
    sessions.length === 0
      ? []
      : await db.many<{ sessionId: string; machineId: string | null }>(
          sql`select session_id, machine_id from harness_sessions
              where session_id = any(${sessions}::text[])`,
        );
  const machines = new Map(rows.map((r) => [r.sessionId, r.machineId]));
  return runs.map((run) => runView(run, board, machines.get(run.sessionId) ?? null));
}

/** The open run of task #n, or null. */
export async function openRunOf(db: Db, boardId: string, n: number): Promise<TaskRun | null> {
  return await db.maybe<TaskRun>(
    sql`select * from task_runs where board_id = ${boardId}::uuid and task_n = ${n}::bigint
          and ended_at is null`,
  );
}

/** The latest run of task #n, or null. */
export async function latestRunOf(db: Db, boardId: string, n: number): Promise<TaskRun | null> {
  return await db.maybe<TaskRun>(
    sql`select * from task_runs where board_id = ${boardId}::uuid and task_n = ${n}::bigint
        order by started_at desc nulls last, id desc limit 1`,
  );
}

/**
 * A run's state changed: publishes its light hint (realtime-channels.ts LiveHint) and a board
 * changed event after the commit. The task views carry the run's summary (task.run: the run chip,
 * the run card and its Reply box, the Inbox's "Waiting for you"), and a changed event is what
 * makes the browsers load those again; the hint alone reaches only the run card's own reads.
 */
export function hintRun(
  ctx: Pick<BoardWrite["ctx"], "after" | "changed">,
  board: Pick<Board, "key">,
  run: Pick<TaskRun, "id" | "taskN" | "state">,
): void {
  ctx.changed(boardTopic(board.key));
  publishRunHint(ctx, board, run, null);
}

/**
 * The run's current tool changed (the chat turn's heartbeat check, at most once a check): the
 * light hint alone, no changed event, so the board's lists are not loaded again.
 */
export function hintRunTool(
  ctx: Pick<BoardWrite["ctx"], "after">,
  board: Pick<Board, "key">,
  run: Pick<TaskRun, "id" | "taskN" | "state">,
  tool: string | null,
): void {
  publishRunHint(ctx, board, run, tool);
}

function publishRunHint(
  ctx: Pick<BoardWrite["ctx"], "after">,
  board: Pick<Board, "key">,
  run: Pick<TaskRun, "id" | "taskN" | "state">,
  tool: string | null,
): void {
  const hint: LiveHint = {
    kind: "run",
    task: String(run.taskN),
    run: run.id,
    state: run.state,
    tool,
  };
  const channel = boardTopic(board.key);
  ctx.after(async () => await getRuntime().publishHint?.(channel, hint));
}

/**
 * The run's actor as a caller, for what the server writes as the run (its end reply and events):
 * the sender's task-run profile, with the system's access, since the server checked the rights.
 */
export async function runCaller(db: Db, sender: string): Promise<Caller> {
  const person = await db.maybe<Person>(
    sql`select * from people where handle = ${sender.slice("user:".length)}`,
  );
  if (!person) throw new Error(`The sender ${sender} has no person row.`);
  return { ...personCaller(person, TASK_RUN_PROFILE), access: systemAccess() };
}

/**
 * Makes the run's actor (user:<sender>+task-run) known, so it can be mentioned and shows as
 * "Claude via <sender>". It is made here, never by touchActor, so the profile limit and the
 * handle check of a person's own agents never refuse a run.
 */
export async function ensureRunActor(db: Db, sender: string, now: number): Promise<void> {
  await db.exec(
    sql`insert into actors (actor, principal, profile, handle, kind, first_seen_at, last_seen_at)
        values (${runActor(sender)}, ${sender}, ${TASK_RUN_PROFILE}, ${TASK_RUN_PROFILE}, 'agent',
                ${now}, ${now})
        on conflict (actor) do nothing`,
  );
}

/** The task's latest task.status_changed: its seq and who wrote it (null: the server). */
export async function latestStatusChange(
  db: Db,
  boardId: string,
  n: number,
): Promise<{ seq: number; actor: string | null } | null> {
  const row = await db.maybe<{ seq: number; by: { actor: string } | null }>(
    sql`select seq, by from events
        where board_id = ${boardId}::uuid and subject = ${n}::bigint
          and type = 'task.status_changed'
        order by seq desc limit 1`,
  );
  return row ? { seq: row.seq, actor: row.by?.actor ?? null } : null;
}

const FAILED_OUTCOMES: readonly TaskRunOutcome[] = ["failed", "lost", "limit", "expired"];

/** "12 min", "1 h 5 min": how long a run worked. */
export function runLength(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** The reply the run posts in its task when it ends any way but completed. */
function endReply(
  run: TaskRun,
  outcome: TaskRunOutcome,
  facts: { error: string | null; stopper: string | null; length: string; back: TaskStatus | null },
): string {
  const back = facts.back ? ` Status is back to ${statusName(facts.back)}.` : "";
  switch (outcome) {
    case "stopped":
      if (facts.stopper) return `Stopped by @[${facts.stopper}] after ${facts.length}.`;
      return `Stopped after ${facts.length}${facts.error ? `: ${facts.error}` : "."}`;
    case "limit":
      return facts.error === "turns"
        ? `Run stopped after ${MAX_TURNS} turns.${back}`
        : `Run stopped at the time limit.${back}`;
    case "expired":
      return `No reply in 7 days. Use Send to agent to start again.${back}`;
    case "lost":
      return `Run lost: ${facts.error ?? "the runner stopped."}${back}`;
    case "failed":
      return `Run failed: ${facts.error ?? "something went wrong."}${back}`;
    default:
      return `Run ended (${run.id}).`;
  }
}

export interface EndOptions {
  error?: string | null;
  costUsd?: number;
  /** Who pressed Stop (an actor), when this end is a stop. */
  stoppedBy?: string | null;
  /** Ask the host to stop the session's chat turn after the commit (TaskRunHooks.stopSession). */
  stopHost?: boolean;
}

/**
 * Ends a run once (by ended_at is null; a second end does nothing and returns null): revokes its
 * tokens, records the outcome, makes the status moves of 04-tasks.md ("Moves the server makes"),
 * posts the run's reply when it did not complete, appends task.run_ended, and publishes the run
 * hint. A run someone stopped ends stopped, whatever ended it. The person's move wins: a status
 * changed by anyone else since the run's own move is left alone.
 */
export async function endRun(
  w: BoardWrite,
  runId: string,
  outcome: TaskRunOutcome,
  opts: EndOptions = {},
): Promise<TaskRun | null> {
  const run = await w.db.maybe<TaskRun>(
    sql`select * from task_runs where id = ${runId}::uuid for update`,
  );
  if (!run || run.endedAt !== null) return null;
  const stoppedBy = run.stoppedBy ?? opts.stoppedBy ?? null;
  const final: TaskRunOutcome = stoppedBy ? "stopped" : outcome;
  const error = opts.error ?? null;
  await w.db.exec(
    sql`update tokens set revoked_at = ${w.now} where run_id = ${run.id}::uuid and revoked_at is null`,
  );
  await w.db.exec(
    sql`update task_runs set state = 'ended', ended_at = ${w.now}, outcome = ${final},
          error = ${error}, stopped_by = ${stoppedBy}, asking = false, pending_from = null,
          cost_usd = cost_usd + ${opts.costUsd ?? 0}
        where id = ${run.id}::uuid`,
  );
  const ended = (await w.db.maybe<TaskRun>(
    sql`select * from task_runs where id = ${run.id}::uuid`,
  ))!;

  const task = await findTask(w.db, w.board, run.taskN);
  const root = task ? await findMessage(w.db, w.board, run.taskN) : null;
  let back: TaskStatus | null = null;
  if (task && root && !root.deleted && task.status !== "done" && task.status !== "canceled") {
    const latest = await latestStatusChange(w.db, w.board.id, run.taskN);
    const runMoved = run.movedSeq !== null && latest?.seq === run.movedSeq;
    if (final === "completed" && (runMoved || latest?.actor === run.actor)) {
      await serverStatusMove(w, task, "in_review", "agent_run_ended");
    } else if (FAILED_OUTCOMES.includes(final) && runMoved && run.statusBefore) {
      back = run.statusBefore as TaskStatus;
      await serverStatusMove(w, task, back, "agent_run_failed");
    }
  }

  const as = w.fork(await runCaller(w.db, run.sentBy));
  if (final !== "completed" && task && root && !root.deleted) {
    const length = runLength(w.now - (run.startedAt ?? w.now));
    const text = endReply(run, final, { error, stopper: stoppedBy, length, back });
    await postMessage(as, { re: run.taskN, text });
  }
  if (task) {
    await appendTaskEvent(as, run.taskN, "task.run_ended", {
      run: run.id,
      outcome: final,
      ...(costOf(ended) > 0 ? { costUsd: costOf(ended) } : {}),
      ...(error ? { error } : {}),
      ...(stoppedBy ? { stoppedBy } : {}),
    });
  }
  w.join(as);
  hintRun(w.ctx, w.board, ended);
  if (opts.stopHost) {
    const sessionId = run.sessionId;
    w.ctx.after(async () => await hooks.stopSession?.(sessionId));
  }
  return ended;
}

/**
 * Stops task #n's open run, if it has one, because of a change to the task (moved to Done or
 * Canceled, or deleted): the reason goes in its reply, and the host is asked to stop the chat
 * turn after the commit.
 */
export async function stopOpenRun(w: BoardWrite, n: number, reason: string): Promise<void> {
  const run = await openRunOf(w.db, w.board.id, n);
  if (!run) return;
  await endRun(w, run.id, "stopped", { error: reason, stopHost: true });
}

/** The latest run of each of these tasks, in one query. */
export async function latestRuns(
  db: Db,
  boardId: string,
  ns: readonly number[],
): Promise<Map<number, TaskRun>> {
  if (ns.length === 0) return new Map();
  const rows = await db.many<TaskRun>(
    sql`select distinct on (task_n) * from task_runs
        where board_id = ${boardId}::uuid and task_n = any(${[...new Set(ns)]}::bigint[])
        order by task_n, started_at desc nulls last, id desc`,
  );
  return new Map(rows.map((r) => [r.taskN, r]));
}

/** Is this task's status one a run can no longer change (Done or Canceled)? */
export function finished(task: Pick<Task, "status">): boolean {
  return task.status === "done" || task.status === "canceled";
}

/**
 * Runs `fn` as a system write on the board with this ID (locked), then commits it: for run writes
 * that come from outside a board write (the workflow's end step, the minute job, disabling a
 * person). Returns null when the board is gone.
 */
export async function onRunBoard<T>(
  ctx: MutationCtx,
  boardId: string,
  fn: (w: BoardWrite) => Promise<T>,
): Promise<T | null> {
  const board = await lockBoardById(ctx.db, boardId);
  if (!board) return null;
  const w = new SystemWrite(ctx, board);
  const out = await fn(w);
  await w.commit();
  return out;
}

/** Stops every open run this person sent (an owner disabled them, D150). */
export async function stopRunsOf(ctx: MutationCtx, sender: string): Promise<number> {
  const runs = await ctx.db.many<Pick<TaskRun, "id" | "boardId">>(
    sql`select id, board_id from task_runs where sent_by = ${sender} and ended_at is null`,
  );
  for (const run of runs) {
    await onRunBoard(ctx, run.boardId, (w) =>
      endRun(w, run.id, "stopped", {
        error: "The sender's access was taken away.",
        stopHost: true,
      }),
    );
  }
  return runs.length;
}

/** Records that the agent asked (ask_for_input): the turn's end then makes the run wait. */
export async function markAsking(w: BoardWrite, runId: string): Promise<void> {
  await w.db.exec(sql`update task_runs set asking = true where id = ${runId}::uuid`);
}
