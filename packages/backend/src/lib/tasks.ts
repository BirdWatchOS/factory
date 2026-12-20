// Tasks: states, claims and leases, needs and holds, as in docs/plans/board/04-tasks.md.
// Every change appends task.* events in the same transaction.
import type { RowPatch, Task } from "../db/rows";
import { sql } from "../db/sql";
import { TASK_SCOPE } from "./scope";
import { titleOf } from "./text";
import { linkRoots, taskInScope } from "./links";
import {
  type BoardWrite,
  findMessage,
  findTask,
  liveClaim,
  messageView,
  type MessageView,
  redactNeeds,
  SystemWrite,
  type TaskState,
} from "./board";
import { privateOnPath, readRoot } from "./access";
import { can, need } from "./caller";
import { postMessage } from "./content";
import { fail } from "./errors";
import { messageFiles } from "./files";
import { sha256Hex } from "./hash";
import * as check from "./validate";

const FINISHED: ReadonlySet<TaskState> = new Set(["completed", "failed", "canceled"]);
const NEEDS_ERROR =
  "A need is missing, deleted, unreadable, not a task, canceled, the task itself, or makes a cycle.";

export interface ClaimResult {
  task: MessageView;
  claim: { epoch: number; token?: string; until: number };
  replayed?: boolean;
}

async function rootView(w: BoardWrite, task: Task): Promise<MessageView> {
  const root = await findMessage(w.db, w.board, task.n);
  const files = root.deleted ? [] : await messageFiles(w.db, w.board.id, task.n);
  const view = messageView(w.board, root, (await w.db.get("tasks", task.id))!, w.now, files);
  return await redactNeeds(w.db, w.board, w.caller, view);
}

async function taskEvent(
  w: BoardWrite,
  task: Task,
  type: string,
  payload: Record<string, unknown> = {},
  opts: { cause?: string; system?: boolean } = {},
): Promise<void> {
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
}

async function patchTask(w: BoardWrite, task: Task, patch: RowPatch<"tasks">) {
  await w.db.patch("tasks", task.id, { ...patch, updatedAt: w.now });
  return (await w.db.get("tasks", task.id))!;
}

/**
 * If the lease ran out, record the expiry before anything else touches the task. The minute
 * sweep (src/timers.ts) records it for tasks nobody touches.
 */
async function settleExpiry(w: BoardWrite, task: Task): Promise<Task> {
  if (task.state !== "claimed" || liveClaim(task, w.now)) return task;
  const fresh = await patchTask(w, task, { state: "ready", claim: null });
  await taskEvent(
    w,
    fresh,
    "task.expired",
    { epoch: task.epoch },
    { cause: "lease_ended", system: true },
  );
  return fresh;
}

/** Expires the claim at this epoch if its lease has ended (the sweep in src/timers.ts). */
export async function expireIfLapsed(w: SystemWrite, n: number, epoch: number): Promise<void> {
  const task = await findTask(w.db, w.board, n);
  if (!task || task.state !== "claimed" || task.epoch !== epoch) return;
  if (task.claim && task.claim.until > w.now) return;
  const fresh = await patchTask(w, task, { state: "ready", claim: null });
  await taskEvent(w, fresh, "task.expired", { epoch }, { cause: "lease_ended", system: true });
}

/** A readable task, with any lapsed claim settled first. Its channel is loaded (BoardWrite.see). */
async function loadTask(w: BoardWrite, n: number): Promise<Task> {
  if (!(await readRoot(w.db, w.board, w.caller, n))) fail("message_not_found", `No message #${n}.`);
  const task = await findTask(w.db, w.board, n);
  if (!task) fail("not_a_task", `#${n} is not a task.`);
  await w.see(task.channel);
  return await settleExpiry(w, task);
}

async function needsComplete(w: BoardWrite, needs: number[]): Promise<boolean> {
  for (const n of needs) {
    const t = await findTask(w.db, w.board, n);
    if (!t || t.state !== "completed") return false;
  }
  return true;
}

/** Checks a list of existing tasks as needs. One error message for every failure. */
async function validateNeeds(w: BoardWrite, raw: unknown, self: number | null): Promise<number[]> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail("invalid_request", "needs must be a list of task IDs.");
  const needs = [...new Set(raw.map((x) => check.messageNumber(x)))];
  if (needs.length > check.LIMITS.needs) fail("invalid_needs", "A task has at most 20 needs.");
  for (const n of needs) {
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
      t.state === "canceled" ||
      !can(w.caller, root.channel, "read")
    ) {
      fail("invalid_needs", NEEDS_ERROR);
    }
  }
  return needs;
}

/** Refuses a needs change that would make a cycle. Walks from each added need. */
async function checkCycles(w: BoardWrite, task: number, added: number[]): Promise<void> {
  const seen = new Set<number>();
  const queue = [...added];
  while (queue.length > 0) {
    const n = queue.shift()!;
    if (n === task) fail("invalid_needs", NEEDS_ERROR);
    if (seen.has(n)) continue;
    seen.add(n);
    if (seen.size > check.LIMITS.cycleWalk)
      fail("invalid_needs", "The needs graph is too large to check.");
    const t = await findTask(w.db, w.board, n);
    if (!t) continue;
    if (t.state === "completed") await w.see(t.channel);
    if (t.state === "completed" && can(w.caller, t.channel, "read")) continue;
    queue.push(...t.needs);
  }
}

async function writeNeedEdges(w: BoardWrite, task: number, needs: number[]) {
  await w.db.exec(sql`delete from task_needs where board_id = ${w.board.id} and task = ${task}`);
  for (const need of needs) await w.db.insert("task_needs", { boardId: w.board.id, task, need });
}

/**
 * Readies the waiting tasks whose last need just completed. The cause names the completed
 * task, unless that task is in a private channel and the dependent is elsewhere: then it is
 * "need_completed", so the dependent's readers never learn the private task's number.
 */
async function readyDependents(w: BoardWrite, completed: Task): Promise<void> {
  const edges = await w.db.many<{ task: number }>(
    sql`select task from task_needs where board_id = ${w.board.id} and need = ${completed.n}
        order by task, id limit 1000`,
  );
  await w.see(completed.channel);
  const completedIsPrivate = privateOnPath(w.caller.access!, completed.channel).length > 0;
  for (const edge of edges) {
    const dep = await findTask(w.db, w.board, edge.task);
    if (!dep || dep.state !== "waiting") continue;
    if (!(await needsComplete(w, dep.needs))) continue;
    const fresh = await patchTask(w, dep, { state: "ready" });
    const cause =
      completedIsPrivate && dep.channel !== completed.channel
        ? "need_completed"
        : String(completed.n);
    await taskEvent(w, fresh, "task.ready", {}, { cause, system: true });
  }
}

function assignee(w: BoardWrite, value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") fail("invalid_request", "for must be an actor ID.");
  const p = w.caller.principal;
  if (value !== p && !value.startsWith(`${p}+`)) {
    fail(
      "invalid_request",
      "for must be one of your own actors, such as your principal or principal+profile.",
    );
  }
  if (value.includes("+")) check.profileName(value.slice(value.indexOf("+") + 1));
  return value;
}

// ---------- claims ----------

async function doClaim(
  w: BoardWrite,
  task: Task,
  leaseSeconds: number,
  token: string,
): Promise<ClaimResult> {
  const hash = sha256Hex(token);
  if (liveClaim(task, w.now) && task.claim && task.claim.tokenSha256 === hash) {
    return {
      task: await rootView(w, task),
      claim: { epoch: task.epoch, until: task.claim.until },
      replayed: true,
    };
  }
  if (task.state === "waiting") fail("task_waiting", `#${task.n} waits for its needs.`);
  if (task.state === "blocked") fail("task_blocked", `#${task.n} is blocked.`);
  if (FINISHED.has(task.state)) fail("task_finished", `#${task.n} is ${task.state}.`);
  if (task.assignee !== null && task.assignee !== w.caller.actor) {
    fail("task_assigned", `#${task.n} is assigned to ${task.assignee}.`);
  }
  if (liveClaim(task, w.now)) fail("task_claimed", `#${task.n} is claimed.`);

  const epoch = task.epoch + 1;
  const until = w.now + leaseSeconds * 1000;
  const fresh = await patchTask(w, task, {
    state: "claimed",
    epoch,
    claim: { actor: w.caller.actor, principal: w.caller.principal, until, tokenSha256: hash },
  });
  await taskEvent(w, fresh, "task.claimed", {
    epoch,
    until,
    actor: w.caller.actor,
    tokenSha256: hash,
  });
  return { task: await rootView(w, fresh), claim: { epoch, token, until } };
}

export async function claimTask(
  w: BoardWrite,
  n: number,
  input: { lease?: number; token: string },
): Promise<ClaimResult> {
  const task = await loadTask(w, n);
  need(w.caller, task.channel, "label");
  return await doClaim(w, task, check.lease(input.lease), check.claimToken(input.token));
}

/** Claims the oldest matching ready task: first one assigned to the caller, then an
 *  unassigned one owned by the caller's principal or an owner in from. */
export async function claimNext(
  w: BoardWrite,
  input: {
    channel?: string;
    labels?: Record<string, string>;
    from?: string[];
    lease?: number;
    token: string;
  },
): Promise<ClaimResult | null> {
  const scope = check.channelScope(input.channel);
  const token = check.claimToken(input.token);
  const hash = sha256Hex(token);
  const leaseSeconds = check.lease(input.lease);
  const owners = new Set([w.caller.principal, ...(input.from ?? []).slice(0, 32)]);
  const labels = check.labelMap(input.labels);

  const claimed = await w.db.many<Task>(
    sql`select * from tasks where board_id = ${w.board.id} and state = 'claimed'
        order by n limit 1000`,
  );
  // Each candidate's channel loads in one query per list (wave 5 moves claim-next into SQL).
  await w.see(...claimed.map((t) => t.channel));
  for (const t of claimed) {
    if (
      liveClaim(t, w.now) &&
      t.claim &&
      t.claim.tokenSha256 === hash &&
      (await taskInScope(w.db, w.board, w.caller, t.n, scope)) &&
      can(w.caller, t.channel, "read")
    ) {
      return {
        task: await rootView(w, t),
        claim: { epoch: t.epoch, until: t.claim.until },
        replayed: true,
      };
    }
  }

  const ready = await w.db.many<Task>(
    sql`select * from tasks where board_id = ${w.board.id} and state = 'ready'
        order by n limit 1000`,
  );
  await w.see(...ready.map((t) => t.channel));
  const candidates = [...ready, ...claimed.filter((t) => !liveClaim(t, w.now))]
    .filter((t) => can(w.caller, t.channel, "label"))
    .sort((a, b) => a.n - b.n);

  const matches = async (t: Task) => {
    if (!(await taskInScope(w.db, w.board, w.caller, t.n, scope))) return false;
    if (Object.keys(labels).length === 0) return true;
    const root = await findMessage(w.db, w.board, t.n);
    const own = new Map(root.labels.map((l) => [l.key, l.value]));
    return Object.entries(labels).every(([k, v]) => own.get(k) === v);
  };

  let pick: Task | null = null;
  for (const t of candidates) {
    if (t.assignee === w.caller.actor && (await matches(t))) {
      pick = t;
      break;
    }
  }
  if (!pick) {
    for (const t of candidates) {
      if (t.assignee === null && owners.has(t.owner) && (await matches(t))) {
        pick = t;
        break;
      }
    }
  }
  if (!pick) return null;
  const settled = await settleExpiry(w, pick);
  return await doClaim(w, settled, leaseSeconds, token);
}

async function claimantTask(
  w: BoardWrite,
  n: number,
  proof: { epoch: unknown; token: unknown },
): Promise<Task> {
  const task = await loadTask(w, n);
  need(w.caller, task.channel, "label");
  const token = typeof proof.token === "string" ? proof.token : "";
  if (
    !liveClaim(task, w.now) ||
    !task.claim ||
    task.epoch !== proof.epoch ||
    task.claim.tokenSha256 !== sha256Hex(token)
  ) {
    fail("claim_lost", `The claim on #${n} is no longer yours.`);
  }
  return task;
}

export async function renewTask(
  w: BoardWrite,
  n: number,
  input: { epoch: number; token: string; lease?: number },
) {
  const task = await claimantTask(w, n, input);
  const until = w.now + check.lease(input.lease) * 1000;
  const fresh = await patchTask(w, task, { claim: { ...task.claim!, until } });
  await taskEvent(w, fresh, "task.renewed", { epoch: task.epoch, until });
  return { task: await rootView(w, fresh), claim: { epoch: task.epoch, until } };
}

export async function releaseTask(
  w: BoardWrite,
  n: number,
  input: { epoch: number; token: string },
) {
  const task = await claimantTask(w, n, input);
  const fresh = await patchTask(w, task, { state: "ready", claim: null });
  await taskEvent(w, fresh, "task.released", { epoch: task.epoch });
  return await rootView(w, fresh);
}

export async function completeTask(
  w: BoardWrite,
  n: number,
  input: { epoch: number; token: string; result?: string },
) {
  const task = await claimantTask(w, n, input);
  const result = check.shortText(input.result, "result", false);
  const fresh = await patchTask(w, task, { state: "completed", claim: null, result });
  await taskEvent(w, fresh, "task.completed", { epoch: task.epoch, result });
  await readyDependents(w, fresh);
  return await rootView(w, fresh);
}

export async function failTask(
  w: BoardWrite,
  n: number,
  input: { epoch: number; token: string; reason: string },
) {
  const task = await claimantTask(w, n, input);
  const reason = check.shortText(input.reason, "reason", true);
  const fresh = await patchTask(w, task, { state: "failed", claim: null, reason });
  await taskEvent(w, fresh, "task.failed", { epoch: task.epoch, reason });
  return await rootView(w, fresh);
}

/** Block: with a claim proof it is the claimant's; without one it is the owner's. */
export async function blockTask(
  w: BoardWrite,
  n: number,
  input: { epoch?: number; token?: string; reason: string; kind?: string },
) {
  const reason = check.shortText(input.reason, "reason", true)!;
  const kind = check.holdKind(input.kind);
  if (input.token !== undefined) {
    const task = await claimantTask(w, n, { epoch: input.epoch, token: input.token });
    const hold = { kind, reason, by: w.caller.actor, at: w.now };
    const fresh = await patchTask(w, task, { state: "blocked", claim: null, hold });
    await taskEvent(w, fresh, "task.blocked", { kind, reason });
    return await rootView(w, fresh);
  }
  const task = await ownerTask(w, n);
  if (FINISHED.has(task.state)) fail("task_finished", `#${n} is ${task.state}.`);
  if (liveClaim(task, w.now)) fail("task_claimed", `#${n} is claimed. Cancel it or wait.`);
  if (task.state === "blocked") return await rootView(w, task);
  const hold = { kind, reason, by: w.caller.actor, at: w.now };
  const fresh = await patchTask(w, task, { state: "blocked", hold });
  await taskEvent(w, fresh, "task.blocked", { kind, reason });
  return await rootView(w, fresh);
}

// ---------- owner actions ----------

function isOwner(w: BoardWrite, task: Task): boolean {
  if (can(w.caller, task.channel, "manage")) return true;
  if (task.owner !== w.caller.principal) return false;
  if (w.caller.profile !== null && w.caller.actor !== task.createdBy) return false;
  return can(w.caller, task.channel, "post") || can(w.caller, task.channel, "label");
}

async function ownerTask(w: BoardWrite, n: number): Promise<Task> {
  const task = await loadTask(w, n);
  if (!isOwner(w, task))
    fail("task_not_owned", `Only #${n}'s owner, or someone with manage, may do that.`);
  return task;
}

async function openStateFor(w: BoardWrite, needs: number[]): Promise<"ready" | "waiting"> {
  return (await needsComplete(w, needs)) ? "ready" : "waiting";
}

export async function unblockTask(w: BoardWrite, n: number) {
  const task = await ownerTask(w, n);
  if (FINISHED.has(task.state)) fail("task_finished", `#${n} is ${task.state}.`);
  if (task.state !== "blocked") return await rootView(w, task);
  const state = await openStateFor(w, task.needs);
  const fresh = await patchTask(w, task, { state, hold: null });
  await taskEvent(w, fresh, "task.unblocked");
  if (state === "ready")
    await taskEvent(w, fresh, "task.ready", {}, { cause: "unblocked", system: true });
  return await rootView(w, fresh);
}

export async function reopenTask(w: BoardWrite, n: number) {
  const task = await ownerTask(w, n);
  if (task.state === "completed" || task.state === "canceled") {
    fail("task_finished", `#${n} is ${task.state} and cannot reopen.`);
  }
  if (task.state !== "failed") return await rootView(w, task);
  const state = await openStateFor(w, task.needs);
  const fresh = await patchTask(w, task, { state, reason: null });
  await taskEvent(w, fresh, "task.reopened");
  return await rootView(w, fresh);
}

export async function assignTask(w: BoardWrite, n: number, input: { for: string | null }) {
  const task = await ownerTask(w, n);
  if (FINISHED.has(task.state)) fail("task_finished", `#${n} is ${task.state}.`);
  const value = assignee(w, input.for);
  if (value === task.assignee) return await rootView(w, task);
  const fresh = await patchTask(w, task, {
    assignee: value,
    assigneePrincipal: value ? value.split("+", 1)[0]! : null,
  });
  await taskEvent(w, fresh, "task.assigned", { for: value });
  return await rootView(w, fresh);
}

export async function setNeeds(w: BoardWrite, n: number, input: { needs: unknown }) {
  const task = await ownerTask(w, n);
  if (FINISHED.has(task.state)) fail("task_finished", `#${n} is ${task.state}.`);
  if (liveClaim(task, w.now)) fail("task_claimed", `#${n} is claimed.`);
  const needs = await validateNeeds(w, input.needs, n);
  const added = needs.filter((x) => !task.needs.includes(x));
  await checkCycles(w, n, added);
  await writeNeedEdges(w, n, needs);
  const state = task.state === "blocked" ? "blocked" : await openStateFor(w, needs);
  const fresh = await patchTask(w, task, { needs, state });
  await taskEvent(w, fresh, "task.needs_changed", { needs: needs.map(String) });
  if (state === "ready" && task.state !== "ready") {
    await taskEvent(w, fresh, "task.ready", {}, { cause: "needs_changed", system: true });
  }
  return await rootView(w, fresh);
}

export async function cancelTask(w: BoardWrite, n: number, input: { reason: string }) {
  const task = await ownerTask(w, n);
  const reason = check.shortText(input.reason, "reason", true);
  if (task.state === "completed" || task.state === "canceled") {
    fail("task_finished", `#${n} is ${task.state}.`);
  }
  const fresh = await patchTask(w, task, { state: "canceled", claim: null, hold: null, reason });
  await taskEvent(w, fresh, "task.canceled", { reason });
  return await rootView(w, fresh);
}

// ---------- create ----------

export interface CreateTaskInput {
  channel?: string;
  re?: number;
  title?: string;
  links?: string[];
  text?: string;
  labels?: Record<string, string>;
  needs?: unknown;
  for?: string | null;
  claim?: boolean;
  lease?: number;
  token?: string;
  /** The request's idempotency key, kept on the new root as its clientKey. */
  clientKey?: string | null;
  /** IDs of ready files the brief carries, in order (lib/files.ts checkAttachments). */
  attachments?: string[];
}

export async function createTask(
  w: BoardWrite,
  input: CreateTaskInput,
): Promise<{
  task: MessageView;
  claim?: ClaimResult["claim"];
  warnings: unknown[];
  notInChannel: string[];
}> {
  if (input.channel !== undefined || input.re !== undefined)
    fail("invalid_request", TASK_CHANNEL_ERROR);
  const labels = check.labelMap(input.labels);
  const channel = TASK_SCOPE;
  const brief = check.text(input.text ?? "", { allowEmpty: true });
  const attachments = input.attachments ?? [];
  // With no title and no brief text, the first file's name is the title (postMessage).
  const derived = input.title ?? titleOf(brief);
  const title =
    input.title === undefined && derived === "" && attachments.length > 0
      ? undefined
      : check.title(derived);
  need(w.caller, channel, "post");
  if (input.claim || Object.keys(labels).length > 0) need(w.caller, channel, "label");
  const links = createLinks(input.links);
  const posted = await postMessage(w, {
    channel,
    ...(title !== undefined ? { title } : {}),
    text: brief,
    labels,
    asTask: true,
    clientKey: input.clientKey ?? null,
    ...(attachments.length > 0 ? { attachments } : {}),
  });
  const n = posted.message.n;
  const warnings = posted.warnings;
  const notInChannel = posted.notInChannel;
  const needs = await validateNeeds(w, input.needs, n);
  const forActor = assignee(w, input.for);
  const state = await openStateFor(w, needs);
  const { id } = await w.db.insert("tasks", {
    boardId: w.board.id,
    n,
    channel,
    state,
    owner: w.caller.principal,
    createdBy: w.caller.actor,
    assignee: forActor,
    assigneePrincipal: forActor ? forActor.split("+", 1)[0]! : null,
    needs,
    epoch: 0,
    claim: null,
    hold: null,
    result: null,
    reason: null,
    createdAt: w.now,
    updatedAt: w.now,
  });
  await writeNeedEdges(w, n, needs);
  for (const to of links) await linkRoots(w, n, to, w.caller.actor);
  const task = (await w.db.get("tasks", id))!;
  await taskEvent(w, task, "task.created", { needs: needs.map(String), for: forActor });
  if (state === "ready")
    await taskEvent(w, task, "task.ready", {}, { cause: "created", system: true });
  if (input.claim) {
    if (!input.token) fail("invalid_request", "A claiming create needs a token.");
    const claimed = await doClaim(w, task, check.lease(input.lease), check.claimToken(input.token));
    return { task: claimed.task, claim: claimed.claim, warnings, notInChannel };
  }
  return { task: await rootView(w, task), warnings, notInChannel };
}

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
  const items = input.tasks.map((raw, i) => {
    const t = check.onlyKeys(
      raw,
      ["key", "title", "text", "labels", "needs", "for", "links"],
      `tasks[${i}]`,
    );
    return {
      key: t.key === undefined ? null : String(t.key),
      text: check.text(t.text, { allowEmpty: true }),
      title: check.title(t.title ?? titleOf(check.text(t.text, { allowEmpty: true }))),
      links: createLinks(t.links),
      labels: check.labelMap(t.labels),
      needs: Array.isArray(t.needs)
        ? (t.needs as unknown[])
        : t.needs === undefined
          ? []
          : fail("invalid_request", "needs must be a list."),
      for: assignee(w, t.for),
    };
  });
  if (items.some((t) => Object.keys(t.labels).length > 0)) need(w.caller, channel, "label");
  const keys = new Map<string, number>();
  items.forEach((t, i) => {
    if (t.key === null) return;
    if (keys.has(t.key)) fail("invalid_needs", `Duplicate key "${t.key}".`);
    keys.set(t.key, i);
  });
  // Split needs into batch keys and existing tasks; check the batch graph for cycles.
  const local: number[][] = items.map(() => []);
  const existing: unknown[][] = items.map(() => []);
  items.forEach((t, i) => {
    for (const ref of t.needs) {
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
    const outside = await validateNeeds(w, existing[i], n);
    const needs = [...new Set([...outside, ...local[i]!.map((j) => numbers[j]!)])];
    if (needs.length > check.LIMITS.needs) fail("invalid_needs", "A task has at most 20 needs.");
    const state = local[i]!.length > 0 ? "waiting" : await openStateFor(w, outside);
    const { id } = await w.db.insert("tasks", {
      boardId: w.board.id,
      n,
      channel,
      state,
      owner: w.caller.principal,
      createdBy: w.caller.actor,
      assignee: t.for,
      assigneePrincipal: t.for ? t.for.split("+", 1)[0]! : null,
      needs,
      epoch: 0,
      claim: null,
      hold: null,
      result: null,
      reason: null,
      createdAt: w.now,
      updatedAt: w.now,
    });
    await writeNeedEdges(w, n, needs);
    const task = (await w.db.get("tasks", id))!;
    await taskEvent(w, task, "task.created", { needs: needs.map(String), for: t.for });
    if (state === "ready")
      await taskEvent(w, task, "task.ready", {}, { cause: "created", system: true });
    for (const to of t.links) await linkRoots(w, n, to, w.caller.actor);
    created.push(task);
  }
  return { tasks: await Promise.all(created.map((t) => rootView(w, t))) };
}

// ---------- effects of editing and deleting a task root ----------

export async function onRootEdited(w: BoardWrite, n: number): Promise<void> {
  const found = await findTask(w.db, w.board, n);
  if (!found) return;
  const task = await settleExpiry(w, found);
  if (!["waiting", "ready", "claimed"].includes(task.state)) return;
  if (w.caller.actor === task.createdBy) return;
  const reason = `The brief was edited by ${w.caller.actor}.`;
  const hold = { kind: "edited", reason, by: w.caller.actor, at: w.now };
  const fresh = await patchTask(w, task, { state: "blocked", claim: null, hold });
  await taskEvent(w, fresh, "task.blocked", { kind: "edited", reason });
}

export async function onRootDeleted(w: BoardWrite, n: number): Promise<void> {
  const task = await findTask(w.db, w.board, n);
  if (!task || task.state === "canceled") return;
  if (task.state === "completed") {
    const dependent = await w.db.maybe<{ id: string }>(
      sql`select id from task_needs where board_id = ${w.board.id} and need = ${n} limit 1`,
    );
    if (dependent) fail("task_needed", `#${n} is completed and other tasks need it.`);
    return;
  }
  const fresh = await patchTask(w, task, {
    state: "canceled",
    claim: null,
    hold: null,
    reason: "deleted",
  });
  await taskEvent(w, fresh, "task.canceled", { reason: "deleted" });
}

export const TASK_CHANNEL_ERROR =
  "Tasks no longer live in channels. Create the task, then link it to a thread.";

function createLinks(raw: unknown): number[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) fail("invalid_request", "links must be a list of root IDs.");
  if (raw.length > check.LIMITS.linksPerCreate) fail("too_large", "A create has at most 10 links.");
  return [...new Set(raw.map(check.messageNumber))];
}
