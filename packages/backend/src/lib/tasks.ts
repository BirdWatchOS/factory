// Tasks: Linear's statuses, at most one assignee (always a person), a priority, and blockers, as
// in docs/plans/board/04-tasks.md (D149, D157). Any status may move to any other; a blocker never
// stops a move. Every change appends task.* events in the same transaction and raises the root's
// version. updateTasks changes many tasks at once (D158), each through updateTask.
import type { RowPatch, Task, TaskPriorityNumber, TaskStatus } from "../db/rows";
import { sql } from "../db/sql";
import { TASK_SCOPE } from "./scope";
import { titleOf } from "./text";
import { linkRoots } from "./links";
import {
  type BoardWrite,
  findMessage,
  findTask,
  messageView,
  type MessageView,
  withRelations,
} from "./board";
import { readRoot } from "./access";
import { can, need } from "./caller";
import { changeLabels, postMessage } from "./content";
import { fail, failWith, isBoardError } from "./errors";
import { messageFiles } from "./files";
import { listedOn } from "./people";
import { refuseRun } from "./runScope";
import { stopOpenRun } from "./taskRuns";
import {
  isTaskPriority,
  isTaskStatus,
  PRIORITY_IDS,
  priorityId,
  priorityNumber,
  STARTED_STATUSES,
  STATUS_IDS,
} from "./taskStatus";
import * as check from "./validate";

const NEEDS_ERROR =
  "A blocker is missing, deleted, unreadable, not a task, canceled, the task itself, or makes a cycle.";

async function rootView(w: BoardWrite, task: Task): Promise<MessageView> {
  const root = await findMessage(w.db, w.board, task.n);
  const files = root.deleted ? [] : await messageFiles(w.db, w.board.id, task.n);
  const fresh = (await w.db.get("tasks", task.id))!;
  const view = messageView(w.board, root, fresh, w.now, files);
  return await withRelations(w.db, w.board, w.caller, view, fresh);
}

/** Task #n's view as it is now, or null when #n is not a task. */
export async function currentView(w: BoardWrite, n: number): Promise<MessageView | null> {
  const task = await findTask(w.db, w.board, n);
  return task ? await rootView(w, task) : null;
}

/** Appends a task event and raises the root's version to it. Returns the event's seq. */
async function taskEvent(
  w: BoardWrite,
  task: Task,
  type: string,
  payload: Record<string, unknown> = {},
  opts: { cause?: string; system?: boolean } = {},
): Promise<number> {
  const seq = w.peekSeq();
  await w.event(type, {
    subject: task.n,
    channel: task.channel,
    payload,
    cause: opts.cause ?? null,
    system: opts.system ?? false,
  });
  const root = await findMessage(w.db, w.board, task.n);
  await w.db.patch("messages", root.id, { version: seq });
  return seq;
}

async function patchTask(w: BoardWrite, task: Task, patch: RowPatch<"tasks">) {
  await w.db.patch("tasks", task.id, { ...patch, updatedAt: w.now });
  return (await w.db.get("tasks", task.id))!;
}

/** When a task moves to this status: the move's time, and Done's or Canceled's. */
function statusTimes(status: TaskStatus, now: number) {
  return {
    statusChangedAt: now,
    completedAt: status === "done" ? now : null,
    canceledAt: status === "canceled" ? now : null,
  };
}

/** A readable task. Its channel is loaded (BoardWrite.see). */
async function loadTask(w: BoardWrite, n: number): Promise<Task> {
  if (!(await readRoot(w.db, w.board, w.caller, n))) fail("message_not_found", `No message #${n}.`);
  const task = await findTask(w.db, w.board, n);
  if (!task) fail("not_a_task", `#${n} is not a task.`);
  await w.see(task.channel);
  return task;
}

/** A readable task the caller may change: post in the task scope, on a live root. */
async function changeableTask(w: BoardWrite, n: number): Promise<Task> {
  const task = await loadTask(w, n);
  need(w.caller, task.channel, "post");
  const root = await findMessage(w.db, w.board, n);
  if (root.deleted) fail("message_deleted", `#${n} was deleted.`);
  return task;
}

export function parseStatus(value: unknown, field = "status"): TaskStatus {
  if (!isTaskStatus(value)) {
    fail("invalid_status", `${field} must be one of ${STATUS_IDS.join(", ")}.`);
  }
  return value;
}

export function parsePriority(value: unknown, field = "priority"): TaskPriorityNumber {
  if (!isTaskPriority(value)) {
    fail("invalid_priority", `${field} must be one of ${PRIORITY_IDS.join(", ")}.`);
  }
  return priorityNumber(value);
}

/** A person's principal from user:<handle>, @handle, a bare handle, or "me". */
function personPrincipal(w: BoardWrite, value: string): string | null {
  const raw = value.trim();
  if (raw === "me") return w.caller.principal.startsWith("user:") ? w.caller.principal : null;
  const handle = raw.startsWith("user:") ? raw.slice(5) : raw.replace(/^@/, "");
  return /^[a-z0-9][a-z0-9._-]*$/i.test(handle) ? `user:${handle.toLowerCase()}` : null;
}

/**
 * The assignee a write may set: a person listed on this board and not disabled, as their
 * principal, or null to clear. Never an agent profile or a service (400 not_assignable).
 */
export async function assignableCheck(w: BoardWrite, value: unknown): Promise<string | null> {
  if (value === null || value === "") return null;
  if (typeof value !== "string")
    fail("not_assignable", "assignee must be a person, such as user:maya.");
  const principal = personPrincipal(w, value);
  if (!principal) {
    fail(
      "not_assignable",
      "The assignee is a person, such as user:maya, never an agent or a service.",
    );
  }
  const person = await w.db.maybe<{ disabledAt: number | null }>(
    sql`select p.disabled_at from people p
        where p.handle = ${principal.slice(5)} and ${listedOn(w.board.id)}`,
  );
  if (!person) fail("not_assignable", `${principal} is not a person on this board.`);
  if (person.disabledAt !== null) fail("not_assignable", `${principal} is deactivated.`);
  return principal;
}

/** An expectAssignee value, normalized like an assignee but never looked up. */
function expectedAssignee(w: BoardWrite, value: string | null): string | null {
  if (value === null || value === "") return null;
  return personPrincipal(w, value) ?? value;
}

/** Checks a list of existing tasks as blockers. One error message for every failure. */
async function validateBlockers(
  w: BoardWrite,
  raw: unknown,
  self: number | null,
): Promise<number[]> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail("invalid_request", "blockedBy must be a list of task IDs.");
  const blockers = [...new Set(raw.map((x) => check.messageNumber(x)))];
  if (blockers.length > check.LIMITS.needs)
    fail("invalid_needs", "A task has at most 20 blockers.");
  for (const n of blockers) {
    if (n === self) fail("invalid_needs", NEEDS_ERROR);
    const t = await findTask(w.db, w.board, n);
    const root = await w.db.maybe<{ channel: string; deleted: boolean }>(
      sql`select channel, deleted from messages where board_id = ${w.board.id} and n = ${n}`,
    );
    if (root) await w.see(root.channel);
    if (
      !t ||
      !root ||
      root.deleted ||
      t.status === "canceled" ||
      !can(w.caller, root.channel, "read")
    ) {
      fail("invalid_needs", NEEDS_ERROR);
    }
  }
  return blockers;
}

/**
 * Refuses a blockers change that would make a cycle. Walks from each added blocker through every
 * task, whatever its status: any status may move to any other, so a Done task's blockers count.
 */
async function checkCycles(w: BoardWrite, task: number, added: number[]): Promise<void> {
  const seen = new Set<number>();
  // Each task reached, with the added blocker the walk started from, for the error.
  const queue = added.map((n) => ({ n, from: n }));
  while (queue.length > 0) {
    const { n, from } = queue.shift()!;
    if (n === task) {
      fail(
        "invalid_needs",
        `Would make a loop: #${task} already blocks #${from}, directly or through other tasks.`,
      );
    }
    if (seen.has(n)) continue;
    seen.add(n);
    if (seen.size > check.LIMITS.cycleWalk)
      fail("invalid_needs", "The blockers graph is too large to check.");
    const t = await findTask(w.db, w.board, n);
    if (!t) continue;
    queue.push(...t.needs.map((need) => ({ n: need, from })));
  }
}

async function writeNeedEdges(w: BoardWrite, task: number, needs: number[]) {
  await w.db.exec(sql`delete from task_needs where board_id = ${w.board.id} and task = ${task}`);
  for (const need of needs) await w.db.insert("task_needs", { boardId: w.board.id, task, need });
}

// ---------- status, assignee and priority ----------

export interface UpdateTaskInput {
  status?: unknown;
  assignee?: unknown;
  priority?: unknown;
  title?: unknown;
  titleRevision?: number;
  expectStatus?: unknown;
  expectAssignee?: string | null;
  expectPriority?: unknown;
}

/** Renames a task root, checked against the revision the edit started from. */
async function renameTask(w: BoardWrite, n: number, title: unknown, revision?: number) {
  const root = await findMessage(w.db, w.board, n);
  const next = check.title(title);
  if (revision !== undefined && revision !== root.revision) {
    fail("revision_conflict", `#${n} is at revision ${root.revision}, not ${revision}.`);
  }
  if (next === root.title) return;
  const seq = w.peekSeq();
  await w.db.patch("messages", root.id, {
    title: next,
    editedAt: w.now,
    revision: root.revision + 1,
    version: seq,
  });
  await w.event("message.edited", {
    subject: n,
    channel: root.channel,
    payload: { revision: root.revision + 1, title: true },
  });
}

/**
 * One write to a task (docs/plans/board/04-tasks.md#every-move): its status, assignee and
 * priority, and its title. Moving to the status it has appends nothing. A move into In Progress
 * or In Review with nobody assigned assigns the mover (Linear's "assign to self when started").
 */
export async function updateTask(
  w: BoardWrite,
  n: number,
  input: UpdateTaskInput,
  opts: { bulk?: string } = {},
): Promise<MessageView> {
  // Events written by changing many tasks at once carry the call's id (updateTasks).
  const tag = opts.bulk ? { bulk: opts.bulk } : {};
  checkRunUpdate(w, n, input);
  const task = await changeableTask(w, n);
  if (w.caller.onlyTask && (task.status === "done" || task.status === "canceled")) {
    refuseRun(w.caller.onlyTask);
  }
  const status = input.status === undefined ? undefined : parseStatus(input.status);
  const priority = input.priority === undefined ? undefined : parsePriority(input.priority);
  const assignee =
    input.assignee === undefined ? undefined : await assignableCheck(w, input.assignee);
  const changed =
    (input.expectStatus !== undefined &&
      parseStatus(input.expectStatus, "expectStatus") !== task.status) ||
    (input.expectAssignee !== undefined &&
      expectedAssignee(w, input.expectAssignee) !== task.assignee) ||
    (input.expectPriority !== undefined &&
      parsePriority(input.expectPriority, "expectPriority") !== task.priority);
  if (changed) failWith("task_changed", `#${n} changed since.`, await rootView(w, task));

  if (input.title !== undefined) await renameTask(w, n, input.title, input.titleRevision);
  let fresh = task;
  if (status !== undefined && status !== task.status) {
    fresh = await patchTask(w, fresh, { status, ...statusTimes(status, w.now) });
    await taskEvent(w, fresh, "task.status_changed", { from: task.status, to: status, ...tag });
    // A person who moves the task to Done or Canceled stops its open run (D150).
    if (status === "done" || status === "canceled") {
      await stopOpenRun(w, n, `#${n} was moved to ${status === "done" ? "Done" : "Canceled"}.`);
    }
  }
  if (assignee !== undefined) {
    if (assignee !== fresh.assignee) {
      const from = fresh.assignee;
      fresh = await patchTask(w, fresh, { assignee });
      await taskEvent(w, fresh, "task.assigned", { from, to: assignee, ...tag });
    }
  } else if (
    status !== undefined &&
    status !== task.status &&
    STARTED_STATUSES.includes(status) &&
    fresh.assignee === null &&
    w.caller.principal.startsWith("user:") &&
    !w.caller.onlyTask
  ) {
    fresh = await patchTask(w, fresh, { assignee: w.caller.principal });
    await taskEvent(
      w,
      fresh,
      "task.assigned",
      { from: null, to: w.caller.principal, ...tag },
      { cause: "started", system: true },
    );
  }
  if (priority !== undefined && priority !== fresh.priority) {
    const from = priorityId(fresh.priority);
    fresh = await patchTask(w, fresh, { priority });
    await taskEvent(w, fresh, "task.priority_changed", {
      from,
      to: priorityId(priority),
      ...tag,
    });
  }
  return await rootView(w, fresh);
}

/** The statuses a task run may set: it never sets Done or Canceled (a person does). */
const RUN_STATUSES: readonly TaskStatus[] = ["in_progress", "in_review"];

/**
 * The run scope on a task write (lib/runScope.ts): a task run changes only its own task's status,
 * only to In Progress or In Review, and nothing else about it.
 */
function checkRunUpdate(w: BoardWrite, n: number, input: UpdateTaskInput): void {
  const scope = w.caller.onlyTask;
  if (!scope) return;
  const { status, ...rest } = input;
  if (
    scope.n !== n ||
    Object.values(rest).some((value) => value !== undefined) ||
    !RUN_STATUSES.includes(status as TaskStatus)
  ) {
    refuseRun(scope);
  }
}

/**
 * A move the server makes (docs/plans/board/04-tasks.md#moves-the-server-makes): the status, with
 * by: null and the cause. Returns the event's seq, or null when the task already had it.
 */
export async function serverStatusMove(
  w: BoardWrite,
  task: Task,
  to: TaskStatus,
  cause: string,
): Promise<number | null> {
  if (task.status === to) return null;
  const fresh = await patchTask(w, task, { status: to, ...statusTimes(to, w.now) });
  return await taskEvent(
    w,
    fresh,
    "task.status_changed",
    { from: task.status, to },
    { cause, system: true },
  );
}

/** The server assigns a person to a task that has nobody (by: null, with the cause). */
export async function serverAssign(
  w: BoardWrite,
  task: Task,
  to: string,
  cause: string,
): Promise<void> {
  if (task.assignee !== null) return;
  const fresh = await patchTask(w, task, { assignee: to });
  await taskEvent(w, fresh, "task.assigned", { from: null, to }, { cause, system: true });
}

/** Appends a task event to task #n as the write's caller, raising its root's version. */
export async function appendTaskEvent(
  w: BoardWrite,
  n: number,
  type: string,
  payload: Record<string, unknown>,
): Promise<number> {
  const task = await findTask(w.db, w.board, n);
  if (!task) throw new Error(`#${n} is not a task.`);
  return await taskEvent(w, task, type, payload);
}

// ---------- many tasks at once ----------

/** One change in updateTasks: updateTask's fields, and labels to add and remove. */
export interface BulkUpdateInput {
  id: string | number;
  status?: unknown;
  assignee?: unknown;
  priority?: unknown;
  /** `if`: what each label must still be (null: unset), as on POST messages/<id>/labels. */
  labels?: {
    add?: Record<string, string>;
    remove?: string[];
    if?: Record<string, string | null>;
  };
  expectStatus?: unknown;
  expectAssignee?: string | null;
  expectPriority?: unknown;
}

export type BulkResult =
  | { id: string; ok: true; task: MessageView }
  | {
      id: string;
      ok: false;
      /** `task`: the task as it is now, on task_changed. */
      error: { code: string; message: string; task?: MessageView };
    };

/**
 * Changes many tasks at once (docs/plans/board/04-tasks.md#changing-many-tasks-at-once): each
 * change runs updateTask's checks and moves for its own task, in a savepoint inside the one
 * board write, so a task that fails (deleted, not changeable, an expect value or a label `if`
 * that no longer holds) is left as it was while the others change. A missing, unreadable or
 * deleted task answers not_found. A change of labels alone
 * needs what a label change on one task needs (changeLabels: read and label), not post. The
 * answer has one result per change, in input order. Only a bad request (no changes, more than
 * 100, the same task twice, a bad label) fails the whole call, with nothing changed. Every
 * event it writes carries the call's `bulk` id; the board publishes once, when the write commits.
 */
export async function updateTasks(
  w: BoardWrite,
  updates: readonly BulkUpdateInput[],
): Promise<{ results: BulkResult[] }> {
  if (updates.length < 1 || updates.length > check.LIMITS.batch) {
    fail("invalid_request", "updates has 1 to 100 changes.");
  }
  const items = updates.map((update, i) => {
    const n = check.messageNumber(update.id);
    const add = check.labelMap(update.labels?.add);
    const remove = (update.labels?.remove ?? []).map((key) => check.labelKey(key));
    for (const key of remove) {
      if (key in add)
        fail("invalid_request", `updates[${i}]: label "${key}" is both added and removed.`);
    }
    const conditions = update.labels?.if ?? {};
    if (Object.keys(conditions).length > check.LIMITS.labelConditions) {
      fail("invalid_request", `updates[${i}]: at most 16 label conditions.`);
    }
    for (const key of Object.keys(conditions)) check.labelKey(key, { allowReserved: true });
    return { n, update, add, remove, conditions };
  });
  const seen = new Set<number>();
  for (const { n } of items) {
    if (seen.has(n)) fail("invalid_request", `#${n} is listed twice in updates.`);
    seen.add(n);
  }
  const bulk = crypto.randomUUID();
  const results: BulkResult[] = [];
  for (const { n, update, add, remove, conditions } of items) {
    const id = String(n);
    try {
      const task = await w.savepoint(async () => {
        const { id: _id, labels: _labels, ...fields } = update;
        const labelled =
          Object.keys(add).length > 0 || remove.length > 0 || Object.keys(conditions).length > 0;
        const moved = Object.values(fields).some((value) => value !== undefined);
        let view: MessageView | null = null;
        if (moved || !labelled) view = await updateTask(w, n, fields, { bulk });
        else await loadTask(w, n);
        // A refused label after a move throws, and the savepoint undoes the move too.
        if (labelled) {
          view = await changeLabels(w, n, { set: add, unset: remove, if: conditions }, { bulk });
        }
        return view!;
      });
      results.push({ id, ok: true, task });
    } catch (error) {
      if (!isBoardError(error)) throw error;
      const { code, message, current } = error.data;
      const now = code === "task_changed" && current ? { task: current as MessageView } : {};
      // A missing, unreadable or deleted task is not_found here, whatever the message lookup said.
      const gone = code === "message_not_found" || code === "message_deleted";
      results.push({
        id,
        ok: false,
        error: gone
          ? { code: "not_found", message: code === "message_deleted" ? message : `No task #${n}.` }
          : { code, message, ...now },
      });
    }
  }
  return { results };
}

/** Adds and removes blockers ("blocked by"). A full list is not taken: only add and remove. */
export async function setBlockers(
  w: BoardWrite,
  n: number,
  input: { add?: unknown; remove?: unknown },
): Promise<MessageView> {
  const task = await changeableTask(w, n);
  const add = await validateBlockers(w, input.add, n);
  if (input.remove !== undefined && !Array.isArray(input.remove)) {
    fail("invalid_request", "remove must be a list of task IDs.");
  }
  const remove = new Set(((input.remove as unknown[] | undefined) ?? []).map(check.messageNumber));
  const kept = task.needs.filter((x) => !remove.has(x));
  const next = [...kept, ...add.filter((x) => !kept.includes(x) && !remove.has(x))];
  if (next.length > check.LIMITS.needs) fail("invalid_needs", "A task has at most 20 blockers.");
  const added = next.filter((x) => !task.needs.includes(x));
  const removed = task.needs.filter((x) => !next.includes(x));
  if (added.length === 0 && removed.length === 0) return await rootView(w, task);
  await checkCycles(w, n, added);
  await writeNeedEdges(w, n, next);
  const fresh = await patchTask(w, task, { needs: next });
  await taskEvent(w, fresh, "task.blockers_changed", {
    added: added.map(String),
    removed: removed.map(String),
  });
  return await rootView(w, fresh);
}

// ---------- create ----------

export interface CreateTaskInput {
  channel?: string;
  re?: number;
  title?: string;
  links?: string[];
  /** The description: the root's Markdown text. */
  text?: string;
  labels?: Record<string, string>;
  status?: unknown;
  assignee?: unknown;
  priority?: unknown;
  blockedBy?: unknown;
  /** The request's idempotency key, kept on the new root as its clientKey. */
  clientKey?: string | null;
  /** IDs of ready files the description carries, in order (lib/files.ts checkAttachments). */
  attachments?: string[];
}

export async function createTask(
  w: BoardWrite,
  input: CreateTaskInput,
): Promise<{ task: MessageView; warnings: unknown[]; notInChannel: string[] }> {
  if (input.channel !== undefined || input.re !== undefined)
    fail("invalid_request", TASK_CHANNEL_ERROR);
  const labels = check.labelMap(input.labels);
  const channel = TASK_SCOPE;
  const description = check.text(input.text ?? "", {
    allowEmpty: true,
    max: check.LIMITS.taskDescription,
  });
  const attachments = input.attachments ?? [];
  // With no title and no description, the first file's name is the title (postMessage).
  const derived = input.title ?? titleOf(description);
  const title =
    input.title === undefined && derived === "" && attachments.length > 0
      ? undefined
      : check.title(derived);
  const status = input.status === undefined ? "todo" : parseStatus(input.status);
  const priority = input.priority === undefined ? 0 : parsePriority(input.priority);
  need(w.caller, channel, "post");
  if (Object.keys(labels).length > 0) need(w.caller, channel, "label");
  const assignee = input.assignee === undefined ? null : await assignableCheck(w, input.assignee);
  const links = createLinks(input.links);
  const posted = await postMessage(w, {
    channel,
    ...(title !== undefined ? { title } : {}),
    text: description,
    labels,
    asTask: true,
    clientKey: input.clientKey ?? null,
    ...(attachments.length > 0 ? { attachments } : {}),
  });
  const n = posted.message.n;
  const blockedBy = await validateBlockers(w, input.blockedBy, n);
  const task = await insertTask(w, { n, status, priority, assignee, blockedBy });
  for (const to of links) await linkRoots(w, n, to, w.caller.actor);
  return {
    task: await rootView(w, task),
    warnings: posted.warnings,
    notInChannel: posted.notInChannel,
  };
}

/** Inserts a task row and its blockers, and appends task.created. */
async function insertTask(
  w: BoardWrite,
  t: {
    n: number;
    status: TaskStatus;
    priority: TaskPriorityNumber;
    assignee: string | null;
    blockedBy: number[];
  },
): Promise<Task> {
  const { id } = await w.db.insert("tasks", {
    boardId: w.board.id,
    n: t.n,
    channel: TASK_SCOPE,
    status: t.status,
    priority: t.priority,
    owner: w.caller.principal,
    createdBy: w.caller.actor,
    assignee: t.assignee,
    needs: t.blockedBy,
    ...statusTimes(t.status, w.now),
    createdAt: w.now,
    updatedAt: w.now,
  });
  await writeNeedEdges(w, t.n, t.blockedBy);
  const task = (await w.db.get("tasks", id))!;
  await taskEvent(w, task, "task.created", {
    status: t.status,
    assignee: t.assignee,
    priority: priorityId(t.priority),
    blockedBy: t.blockedBy.map(String),
  });
  return task;
}

const BATCH_FIELDS = [
  "key",
  "title",
  "description",
  "text",
  "brief",
  "labels",
  "status",
  "assignee",
  "priority",
  "blockedBy",
  "links",
];

export async function createBatch(
  w: BoardWrite,
  input: { channel?: unknown; tasks: unknown },
): Promise<{ tasks: MessageView[] }> {
  if (input.channel !== undefined) fail("invalid_request", TASK_CHANNEL_ERROR);
  const channel = TASK_SCOPE;
  if (
    !Array.isArray(input.tasks) ||
    input.tasks.length < 1 ||
    input.tasks.length > check.LIMITS.batch
  ) {
    fail("invalid_request", "A batch has 1 to 100 tasks.");
  }
  need(w.caller, channel, "post");
  const items = [];
  for (const [i, raw] of input.tasks.entries()) {
    const t = check.onlyKeys(raw, BATCH_FIELDS, `tasks[${i}]`);
    const text = check.text(t.description ?? t.text ?? t.brief ?? "", {
      allowEmpty: true,
      max: check.LIMITS.taskDescription,
    });
    items.push({
      key: t.key === undefined ? null : String(t.key),
      text,
      title: check.title(t.title ?? titleOf(text)),
      links: createLinks(t.links),
      labels: check.labelMap(t.labels),
      status:
        t.status === undefined ? ("todo" as const) : parseStatus(t.status, `tasks[${i}].status`),
      priority: t.priority === undefined ? 0 : parsePriority(t.priority, `tasks[${i}].priority`),
      assignee: t.assignee === undefined ? null : await assignableCheck(w, t.assignee),
      blockedBy: Array.isArray(t.blockedBy)
        ? (t.blockedBy as unknown[])
        : t.blockedBy === undefined
          ? []
          : fail("invalid_request", "blockedBy must be a list."),
    });
  }
  if (items.some((t) => Object.keys(t.labels).length > 0)) need(w.caller, channel, "label");
  const keys = new Map<string, number>();
  items.forEach((t, i) => {
    if (t.key === null) return;
    if (keys.has(t.key)) fail("invalid_needs", `Duplicate key "${t.key}".`);
    keys.set(t.key, i);
  });
  // Split blockers into batch keys and existing tasks; check the batch graph for cycles.
  const local: number[][] = items.map(() => []);
  const existing: unknown[][] = items.map(() => []);
  items.forEach((t, i) => {
    for (const ref of t.blockedBy) {
      if (ref && typeof ref === "object" && "key" in ref) {
        const j = keys.get(String((ref as { key: unknown }).key));
        if (j === undefined || j === i) fail("invalid_needs", NEEDS_ERROR);
        local[i]!.push(j);
      } else {
        existing[i]!.push(ref);
      }
    }
  });
  const visiting = new Set<number>();
  const done = new Set<number>();
  const visit = (i: number) => {
    if (done.has(i)) return;
    if (visiting.has(i)) fail("invalid_needs", NEEDS_ERROR);
    visiting.add(i);
    for (const j of local[i]!) visit(j);
    visiting.delete(i);
    done.add(i);
  };
  items.forEach((_, i) => visit(i));

  const numbers: number[] = [];
  for (const t of items) {
    const posted = await postMessage(w, {
      channel,
      title: t.title,
      text: t.text,
      labels: t.labels,
      asTask: true,
    });
    numbers.push(posted.message.n);
  }
  const created: Task[] = [];
  for (const [i, t] of items.entries()) {
    const n = numbers[i]!;
    const outside = await validateBlockers(w, existing[i], n);
    const blockedBy = [...new Set([...outside, ...local[i]!.map((j) => numbers[j]!)])];
    if (blockedBy.length > check.LIMITS.needs)
      fail("invalid_needs", "A task has at most 20 blockers.");
    const task = await insertTask(w, {
      n,
      status: t.status,
      priority: t.priority,
      assignee: t.assignee,
      blockedBy,
    });
    for (const to of t.links) await linkRoots(w, n, to, w.caller.actor);
    created.push(task);
  }
  return { tasks: await Promise.all(created.map((t) => rootView(w, t))) };
}

// ---------- deleting a task root ----------

/**
 * A deleted task root cancels the task and removes its relations both ways: its blockers, and
 * its place as a blocker of other tasks. Moves the server makes carry by: null and a cause.
 */
export async function onRootDeleted(w: BoardWrite, n: number): Promise<void> {
  const task = await findTask(w.db, w.board, n);
  if (!task) return;
  const dependents = await w.db.many<{ task: number }>(
    sql`select distinct task from task_needs where board_id = ${w.board.id} and need = ${n}
        order by task`,
  );
  await w.db.exec(
    sql`delete from task_needs where board_id = ${w.board.id} and (task = ${n} or need = ${n})`,
  );
  for (const { task: d } of dependents) {
    const dependent = await findTask(w.db, w.board, d);
    if (!dependent) continue;
    const fresh = await patchTask(w, dependent, { needs: dependent.needs.filter((x) => x !== n) });
    await taskEvent(
      w,
      fresh,
      "task.blockers_changed",
      { added: [], removed: [String(n)] },
      { cause: "deleted", system: true },
    );
  }
  let fresh = task.needs.length > 0 ? await patchTask(w, task, { needs: [] }) : task;
  if (fresh.status !== "canceled") {
    const from = fresh.status;
    fresh = await patchTask(w, fresh, { status: "canceled", ...statusTimes("canceled", w.now) });
    await taskEvent(w, fresh, "task.canceled", { from }, { cause: "deleted", system: true });
  }
  await stopOpenRun(w, n, `#${n} was deleted.`);
}

export const TASK_CHANNEL_ERROR =
  "Tasks no longer live in channels. Create the task, then link it to a thread.";

function createLinks(raw: unknown): number[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) fail("invalid_request", "links must be a list of root IDs.");
  if (raw.length > check.LIMITS.linksPerCreate) fail("too_large", "A create has at most 10 links.");
  return [...new Set(raw.map(check.messageNumber))];
}
