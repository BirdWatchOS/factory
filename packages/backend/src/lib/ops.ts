// The board's operations, written once. board.ts exposes them to the signed-in person in
// the viewer; boardApi.ts exposes them to API token holders through http.ts.
import type * as z from "zod";

import type { Board } from "../db/rows";
import { type Db, sql } from "../db/sql";
import type { ArgsOut, MutationCtx, QueryCtx } from "../functions";
import { boardTopic, peopleTopic } from "../realtime";
import { linkRoots, unlinkRoots, linkViews } from "./links";
import {
  boardIdFor,
  type BoardReach,
  boardRefFor,
  BoardWrite,
  checkIdempotency,
  findBoard,
  lockBoard,
  storeIdempotency,
  SystemWrite,
} from "./board";
import { emptyAccess, loadPaths } from "./access";
import { can, type Caller, directGate, hidden, onlyOwnBoard, withAccess } from "./caller";
import {
  afterDirectRead,
  checkDirectPost,
  DIRECT_PREFIX,
  directBoardsOf,
  refuseHiddenRoot,
  touchConversation,
} from "./direct";
import * as channelOps from "./channels";
import * as content from "./content";
import { fail, failRemovedField } from "./errors";
import { requestHash } from "./hash";
import * as reads from "./reads";
import { keepsReads, setChannelRead, setThreadRead } from "./readState";
import { searchMessages } from "./search";
import * as tasks from "./tasks";
import { noRuns, ownTaskOnly, refuseRun, refuseSecrets } from "./runScope";
import { markAsking } from "./taskRuns";
import * as check from "./validate";
import type { args } from "./args";
import { audit } from "./audit";
import type { postResultV, taskResultV } from "./validators";

type WCtx = MutationCtx & { caller: Caller; tokenId?: string };
type RCtx = QueryCtx & { caller: Caller };
type A<K extends keyof typeof args> = ArgsOut<(typeof args)[K]>;

/**
 * The board, and the caller with an empty channel access cache for it (lib/access.ts). Reads
 * load the paths they check; lists check access in SQL.
 */
async function boardFor(ctx: RCtx | WCtx, name: string, reach: BoardReach = {}) {
  const board = await findBoard(ctx.db, name, reach);
  return { board, caller: await withAccess(ctx.db, board, ctx.caller) };
}

/**
 * Runs one write on a board, behind its lock. `reach` lets a function on the direct board
 * allowlist (lib/direct.ts DIRECT_FUNCTIONS) reach a direct message conversation.
 */
async function inBoard<T>(
  ctx: WCtx,
  name: string,
  run: (w: BoardWrite) => Promise<T>,
  reach: BoardReach = {},
): Promise<T> {
  const board = await lockBoard(ctx.db, name, reach);
  const caller = await withAccess(ctx.db, board, ctx.caller);
  const w = new BoardWrite(ctx, board, caller);
  const out = await run(w);
  await w.commit();
  return out;
}

/** Runs a create once per idempotency key; a replay returns the stored result. */
async function once<T extends Record<string, unknown>>(
  w: BoardWrite,
  route: string,
  input: Record<string, unknown>,
  run: () => Promise<T>,
): Promise<T & { replayed?: boolean }> {
  const key = check.idempotencyKey(input.idempotencyKey);
  const hash = requestHash(route, input);
  const found = await checkIdempotency(w, key, hash);
  if (found) {
    // A replay never shows what a private channel now hides from the caller.
    const replay = await currentTaskAnswer(w, found.replay as Record<string, unknown>);
    const view = (replay.message ??
      replay.task ??
      (Array.isArray(replay.tasks) ? replay.tasks[0] : undefined)) as
      | { id?: unknown; channel?: unknown }
      | undefined;
    if (view && typeof view.channel === "string") await w.see(view.channel);
    if (view && typeof view.channel === "string" && hidden(w.caller, view.channel)) {
      fail("message_not_found", `No message #${String(view.id)}.`);
    }
    return { ...(replay as T), replayed: true };
  }
  const result = await run();
  await storeIdempotency(w, key, hash, { ...result });
  return result;
}

/**
 * A stored create answer, with any task in the old shape (stored before 0008, or by the old build
 * while the new one deployed) answered as it is now, and never a claim. So a create retried
 * across the release replays, and never makes a second task.
 */
async function currentTaskAnswer(
  w: BoardWrite,
  replay: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { claim: _claim, ...answer } = replay;
  const current = async (view: unknown): Promise<unknown> => {
    const v = view as { id?: unknown; task?: { status?: unknown } | null } | null;
    if (!v || typeof v.id !== "string" || !v.task || v.task.status !== undefined) return view;
    return (await tasks.currentView(w, Number(v.id))) ?? view;
  };
  if (answer.task !== undefined) answer.task = await current(answer.task);
  if (Array.isArray(answer.tasks)) {
    const out: unknown[] = [];
    for (const view of answer.tasks) out.push(await current(view));
    answer.tasks = out;
  }
  return answer;
}

const num = check.messageNumber;
/** The reach of the functions on the direct board allowlist (lib/direct.ts DIRECT_FUNCTIONS). */
const DIRECT: BoardReach = { direct: true };

// ---------- boards ----------

export async function createBoard(ctx: WCtx, a: A<"createBoard">) {
  if (!can(ctx.caller, null, "manage")) fail("forbidden", "Only owners create boards.");
  const name = check.boardName(a.name);
  const key = name.toLowerCase();
  if (key.startsWith(DIRECT_PREFIX)) {
    fail(
      "invalid_request",
      `A board name can't start with ${DIRECT_PREFIX}: those are direct messages.`,
    );
  }
  const existing = await ctx.db.maybe<Board>(sql`select * from boards where key = ${key}`);
  if (existing) fail("conflict", `A board named ${existing.name} exists.`);
  await ctx.db.insert("boards", {
    name,
    key,
    nextMessage: 1,
    nextSeq: 1,
    createdAt: Date.now(),
    createdBy: ctx.caller.actor,
  });
  await audit(ctx, {
    actor: ctx.caller.actor,
    action: "board.created",
    target: `board:${key}`,
    details: { name },
  });
  // The list of boards changed.
  ctx.changed(peopleTopic());
  return { name };
}

/** The boards, oldest first. A load-test person sees only their own board (onlyOwnBoard). */
export async function listBoards(ctx: RCtx) {
  const own = ctx.caller.loadBoardId ?? null;
  const boards = await ctx.db.many<Pick<Board, "name" | "createdAt">>(
    sql`select name, created_at from boards
        where kind = 'board' ${own === null ? sql.empty : sql`and id = ${own}::uuid`}
        order by created_at, id limit 100`,
  );
  return boards.map((b) => ({ name: b.name, createdAt: b.createdAt }));
}

// ---------- messages ----------

export async function createChannel(ctx: WCtx, a: A<"createChannel">) {
  const { board: _b, ...input } = a;
  return await inBoard(ctx, a.board, (w) => channelOps.createChannel(w, input));
}

export async function updateChannel(ctx: WCtx, a: A<"updateChannel">) {
  const { board: _b, ...input } = a;
  return await inBoard(ctx, a.board, (w) => channelOps.updateChannel(w, input));
}

export async function addMembers(ctx: WCtx, a: A<"addMembers">) {
  return await inBoard(ctx, a.board, (w) =>
    channelOps.addMembers(w, { path: a.path, members: a.members }),
  );
}

export async function removeMember(ctx: WCtx, a: A<"removeMember">) {
  return await inBoard(ctx, a.board, (w) =>
    channelOps.removeMember(w, { path: a.path, member: a.member }),
  );
}

export async function joinChannel(ctx: WCtx, a: A<"joinChannel">) {
  return await inBoard(ctx, a.board, (w) => channelOps.joinChannel(w, { path: a.path }));
}

export async function leaveChannel(ctx: WCtx, a: A<"leaveChannel">) {
  return await inBoard(ctx, a.board, (w) => channelOps.leaveChannel(w, { path: a.path }));
}

/** Recovery run by hand, as the board itself: adds a member to any channel. */
export async function adminAddMember(ctx: MutationCtx, a: A<"adminAddMember">) {
  const board = await lockBoard(ctx.db, a.board);
  const w = new SystemWrite(ctx, board);
  const out = await channelOps.adminAddMember(w, { path: a.path, principal: a.principal });
  await w.commit();
  return out;
}

/** inBoard for the functions on the direct board allowlist (lib/direct.ts DIRECT_FUNCTIONS). */
async function inBoardOrDirect<T>(
  ctx: WCtx,
  name: string,
  run: (w: BoardWrite) => Promise<T>,
): Promise<T> {
  return await inBoard(ctx, name, run, DIRECT);
}

/**
 * inBoardOrDirect for a change to message `id`. In a direct message conversation its hidden root
 * is no message.
 */
async function onMessage<T>(
  ctx: WCtx,
  name: string,
  id: string | number,
  run: (w: BoardWrite) => Promise<T>,
): Promise<T> {
  return await inBoardOrDirect(ctx, name, async (w) => {
    await refuseHiddenRoot(w, num(id));
    return await run(w);
  });
}

/**
 * The run scope's root checks on a post (lib/runScope.ts): a task run replies in its own task
 * only, with no title or labels, and never with a secret in the text.
 */
async function checkRunPost(w: BoardWrite, a: A<"post">): Promise<void> {
  const scope = w.caller.onlyTask;
  if (!scope) return;
  if (a.channel !== undefined || a.re === undefined || a.title !== undefined) refuseRun(scope);
  if (Object.keys(check.labelMap(a.labels)).length > 0) refuseRun(scope);
  const target = await w.db.maybe<{ n: number; re: number | null }>(
    sql`select n, re from messages where board_id = ${w.board.id} and n = ${num(a.re)}::bigint`,
  );
  if (!target || (target.re ?? target.n) !== scope.n) refuseRun(scope);
  refuseSecrets(w.caller, a.text);
}

/**
 * The run scope's root checks on an edit or a delete: a task run changes only its own replies,
 * in its own task, and never puts a secret in one.
 */
async function checkRunChange(w: BoardWrite, n: number, text?: string): Promise<void> {
  const scope = w.caller.onlyTask;
  if (!scope) return;
  const m = await w.db.maybe<{ re: number | null; author: { actor: string } }>(
    sql`select re, author from messages where board_id = ${w.board.id} and n = ${n}::bigint`,
  );
  if (!m || m.re !== scope.n || m.author.actor !== w.caller.actor) refuseRun(scope);
  refuseSecrets(w.caller, text);
}

export async function post(ctx: WCtx, a: A<"post">): Promise<z.infer<typeof postResultV>> {
  return await inBoardOrDirect(ctx, a.board, (w) =>
    once(w, `post ${a.board}`, a, async () => {
      await checkRunPost(w, a);
      checkDirectPost(w, { ...a, labels: check.labelMap(a.labels) });
      const posted = await content.postMessage(w, {
        ...(a.channel !== undefined ? { channel: a.channel } : {}),
        ...(a.re !== undefined ? { re: num(a.re) } : {}),
        ...(a.after !== undefined ? { after: num(a.after) } : {}),
        text: a.text ?? "",
        ...(a.title !== undefined ? { title: a.title } : {}),
        labels: check.labelMap(a.labels),
        clientKey: check.idempotencyKey(a.idempotencyKey),
        ...(a.attachments !== undefined ? { attachments: a.attachments } : {}),
      });
      await touchConversation(w);
      return {
        message: await reads.viewOf(w.db, w.board, posted.message, w.now, w.caller),
        warnings: posted.warnings,
        ...(posted.notInChannel.length > 0 ? { notInChannel: posted.notInChannel } : {}),
      };
    }),
  );
}

export async function edit(ctx: WCtx, a: A<"edit">) {
  return await onMessage(ctx, a.board, a.id, async (w) => {
    // Before the task root's description routing (content.editMessage).
    await checkRunChange(w, num(a.id), a.text ?? a.title);
    return await content.editMessage(w, num(a.id), {
      ...(a.text !== undefined ? { text: a.text } : {}),
      ...(a.title !== undefined ? { title: a.title } : {}),
      ...(a.revision !== undefined ? { revision: a.revision } : {}),
      ...(a.attachments !== undefined ? { attachments: a.attachments } : {}),
    });
  });
}

export async function remove(ctx: WCtx, a: A<"remove">) {
  return await onMessage(ctx, a.board, a.id, async (w) => {
    await checkRunChange(w, num(a.id));
    return await content.deleteMessage(
      w,
      num(a.id),
      a.revision !== undefined ? { revision: a.revision } : {},
    );
  });
}

export async function react(ctx: WCtx, a: A<"react">) {
  noRuns(ctx.caller);
  return await onMessage(ctx, a.board, a.id, (w) =>
    content.react(w, num(a.id), {
      emoji: a.emoji,
      ...(a.remove !== undefined ? { remove: a.remove } : {}),
    }),
  );
}

export async function labels(ctx: WCtx, a: A<"labels">) {
  noRuns(ctx.caller);
  return await inBoard(ctx, a.board, (w) =>
    content.changeLabels(w, num(a.id), {
      ...(a.set ? { set: a.set } : {}),
      ...(a.unset ? { unset: a.unset } : {}),
      ...(a.if ? { if: a.if } : {}),
    }),
  );
}

// ---------- tasks ----------

/** Fields a task create no longer takes, and what to send instead. */
const REMOVED_TASK_FIELDS: Record<string, string> = {
  claim: "Claims were removed on 2026-12-20: tasks have statuses now. Set status instead.",
  lease: "Claims and leases were removed on 2026-12-20. Set status instead.",
  token: "Claim tokens were removed on 2026-12-20. Set status instead.",
  for: "for was removed: use assignee, a person such as user:maya.",
  needs: "needs was removed: use blockedBy.",
};

function refuseRemovedFields(input: Record<string, unknown>): void {
  for (const [field, message] of Object.entries(REMOVED_TASK_FIELDS)) {
    if (input[field] !== undefined) failRemovedField(message);
  }
}

export async function createTask(
  ctx: WCtx,
  a: A<"createTask">,
  requireTitle = false,
): Promise<z.infer<typeof taskResultV>> {
  refuseRemovedFields(a);
  if (a.channel !== undefined || a.re !== undefined)
    fail("invalid_request", tasks.TASK_CHANNEL_ERROR);
  if (requireTitle) check.title(a.title);
  const text = a.description ?? a.text ?? a.brief;
  return await inBoard(ctx, a.board, (w) =>
    once(w, `task ${a.board}`, a, async () => {
      const created = await tasks.createTask(w, {
        ...(a.title !== undefined ? { title: a.title } : {}),
        ...(a.links !== undefined ? { links: a.links } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(a.labels ? { labels: a.labels } : {}),
        ...(a.status !== undefined ? { status: a.status } : {}),
        ...(a.assignee !== undefined ? { assignee: a.assignee } : {}),
        ...(a.priority !== undefined ? { priority: a.priority } : {}),
        ...(a.blockedBy !== undefined ? { blockedBy: a.blockedBy } : {}),
        clientKey: check.idempotencyKey(a.idempotencyKey),
        ...(a.attachments !== undefined ? { attachments: a.attachments } : {}),
      });
      return {
        task: created.task,
        warnings: created.warnings as Array<{ handle: string; candidates: string[] }>,
        ...(created.notInChannel.length > 0 ? { notInChannel: created.notInChannel } : {}),
      };
    }),
  );
}

export async function createBatch(ctx: WCtx, a: A<"createBatch">) {
  for (const task of a.tasks) {
    if (task.needs !== undefined) failRemovedField(REMOVED_TASK_FIELDS.needs!);
    if (task.for !== undefined) failRemovedField(REMOVED_TASK_FIELDS.for!);
  }
  return await inBoard(ctx, a.board, (w) =>
    once(w, `batch ${a.board}`, a, async () =>
      tasks.createBatch(w, {
        channel: a.channel,
        tasks: a.tasks.map(({ needs: _needs, for: _for, ...task }) => task),
      }),
    ),
  );
}

/**
 * A task run asks a person (ask_for_input, POST tasks/<n>/ask; run tokens only): the question
 * is a reply by the run's actor that mentions the person asked (the sender unless `to` names a
 * listed person), and the run waits once its turn ends (taskRuns.turnEnded).
 */
export async function ask(ctx: WCtx, a: A<"ask">) {
  const scope = ctx.caller.onlyTask;
  if (!scope) fail("forbidden", "Only a task run asks for input.");
  return await inBoard(ctx, a.board, async (w) => {
    ownTaskOnly(w.caller, num(a.id));
    const question = check.text(a.question);
    if (question.trim().length === 0) fail("invalid_request", "Ask a question.");
    refuseSecrets(w.caller, question);
    const run = await w.db.maybe<{ id: string; sentBy: string }>(
      sql`select id, sent_by from task_runs where id = ${scope.runId}::uuid and ended_at is null`,
    );
    if (!run) fail("run_ended", "This task run has ended.");
    let asked = run.sentBy;
    if (a.to !== undefined) {
      const handle = a.to
        .replace(/^@/, "")
        .replace(/^user:/, "")
        .toLowerCase();
      const person = await w.db.maybe<{ handle: string; loadBoardId: string | null }>(
        sql`select handle, load_board_id from people
            where handle = ${handle} and disabled_at is null`,
      );
      if (!person || (person.loadBoardId !== null && person.loadBoardId !== w.board.id)) {
        fail("not_found", `No person @${handle} on this board.`);
      }
      asked = `user:${person.handle}`;
    }
    const posted = await content.postMessage(w, { re: scope.n, text: `@[${asked}] ${question}` });
    await tasks.appendTaskEvent(w, scope.n, "task.run_asked", {
      run: run.id,
      asked,
      message: String(posted.message.n),
    });
    await markAsking(w, run.id);
    return await reads.viewOf(w.db, w.board, posted.message, w.now, w.caller);
  });
}

export async function updateTask(ctx: WCtx, a: A<"updateTask">) {
  const { board: _b, id, ...input } = a;
  return await inBoard(ctx, a.board, (w) => tasks.updateTask(w, num(id), input));
}

/** Changes many tasks at once (D158): one result per change, in input order. */
export async function updateTasks(ctx: WCtx, a: A<"updateTasks">) {
  return await inBoard(ctx, a.board, (w) => tasks.updateTasks(w, a.updates));
}

export async function setBlockers(ctx: WCtx, a: A<"setBlockers">) {
  return await inBoard(ctx, a.board, (w) =>
    tasks.setBlockers(w, num(a.id), {
      ...(a.add !== undefined ? { add: a.add } : {}),
      ...(a.remove !== undefined ? { remove: a.remove } : {}),
    }),
  );
}

// ---------- reads ----------

export async function channels(ctx: RCtx, a: A<"channels">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return { channels: await reads.listChannels(ctx.db, board, caller) };
}

export async function threads(ctx: RCtx, a: A<"threads">) {
  const { board, caller } = await boardFor(ctx, a.board);
  const { board: _b, ...filters } = a;
  return await reads.listThreads(ctx.db, board, caller, filters, Date.now());
}

export async function thread(ctx: RCtx, a: A<"thread">) {
  const cursors = [a.before, a.after, a.around].filter((c) => c !== undefined);
  if (cursors.length > 1) fail("invalid_request", "Pass at most one of before, after and around.");
  const page: reads.ThreadPage = {
    limit: a.limit === undefined ? reads.THREAD_PAGE : check.pageSize(a.limit),
    ...(a.before !== undefined ? { before: num(a.before) } : {}),
    ...(a.after !== undefined ? { after: num(a.after) } : {}),
    ...(a.around !== undefined ? { around: num(a.around) } : {}),
  };
  const { board, caller } = await boardFor(ctx, a.board, DIRECT);
  const thread = await reads.getThread(ctx.db, board, caller, num(a.id), Date.now(), page);
  // A direct message has no labels, and nobody manages it (lib/direct.ts).
  if (thread && board.kind === "direct") {
    return { ...thread, rights: { ...thread.rights, label: false, manage: false } };
  }
  return thread;
}

export async function taskList(ctx: RCtx, a: A<"tasks">) {
  const { board, caller } = await boardFor(ctx, a.board);
  const { board: _b, ...filters } = a;
  return await reads.listTasks(ctx.db, board, caller, filters, Date.now());
}

export async function activity(ctx: RCtx, a: A<"activity">) {
  const { board, caller } = await boardFor(ctx, a.board);
  const { board: _b, ...filters } = a;
  return await reads.activity(ctx.db, board, caller, filters);
}

export async function events(ctx: RCtx, a: A<"events">) {
  const { board, caller } = await boardFor(ctx, a.board);
  const { board: _b, subject, ...filters } = a;
  return await reads.eventsAfter(ctx.db, board, caller, {
    ...filters,
    ...(subject !== undefined ? { subject: num(subject) } : {}),
  });
}

export async function inbox(ctx: RCtx, a: A<"inbox">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return await reads.inbox(ctx.db, board, caller, Date.now());
}

// ---------- viewer reads: timeline, sidebar, pickers; and search ----------

export async function channelInfo(ctx: RCtx, a: A<"channelInfo">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return await channelOps.channelInfo(ctx.db, board, caller, a.path);
}

export async function channelMembers(ctx: RCtx, a: A<"channelMembers">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return await channelOps.channelMembers(ctx.db, board, caller, a.path);
}

export async function browseChannels(ctx: RCtx, a: A<"browseChannels">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return await channelOps.browseChannels(ctx.db, board, caller);
}

export async function sidebar(ctx: RCtx, a: A<"sidebar">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return await reads.sidebar(ctx.db, board, caller);
}

/**
 * Search on a board. The signed-in person in the web app also searches their own direct message
 * conversations, unless a channel narrows the search (lib/direct.ts); tokens never do. On a
 * direct board's key, it searches that one conversation, for its members only.
 */
export async function search(ctx: RCtx, a: A<"search">, { count = false } = {}) {
  const { board, caller } = await boardFor(ctx, a.board, DIRECT);
  const alsoDirect = a.channel === undefined && board.kind !== "direct";
  return await searchMessages(ctx.db, board, caller, {
    q: a.q,
    ...(a.channel !== undefined ? { channel: a.channel } : {}),
    ...(a.limit !== undefined ? { limit: a.limit } : {}),
    ...(a.next !== undefined ? { next: a.next } : {}),
    ...(alsoDirect ? { direct: await directBoardsOf(ctx.db, caller) } : {}),
    ...(count ? { count } : {}),
  });
}

export async function mentionables(ctx: RCtx, a: A<"mentionables">) {
  if (a.board === undefined) {
    // A load-test person is listed only on their own board, so that is their list.
    return await reads.mentionables(ctx.db, ctx.caller.loadBoardId ?? null);
  }
  const boardId = await boardIdFor(ctx.db, a.board);
  onlyOwnBoard(ctx.caller, { id: boardId, name: a.board });
  return await reads.mentionables(ctx.db, boardId);
}

// ---------- read marks ----------
//
// Marks read only what they need: the board's ID (boardIdFor, never the whole boards row, which
// every board write updates), the caller's access, the newest message at or below `through` in
// the channel or thread (the bound a mark may not pass), and the caller's own mark. So a mark
// does not conflict with writes elsewhere on the board. A mark that moved tells the board's open
// tabs, so the person's other tabs update.

/**
 * The board's ID, its live update channel, and the caller with an empty channel access cache.
 * `reach` lets a thread mark reach a direct message conversation, for its members only.
 */
async function markScope(ctx: WCtx, name: string, reach: BoardReach = {}) {
  const { id: boardId, kind } = await boardRefFor(ctx.db, name, reach);
  onlyOwnBoard(ctx.caller, { id: boardId, name });
  const gated =
    kind === "direct" ? await directGate(ctx.db, { id: boardId, name }, ctx.caller) : ctx.caller;
  const caller = { ...gated, access: emptyAccess(boardId, ctx.caller.principal) };
  // A board's key is its name in lower case (findBoard).
  return { boardId, kind, caller, topic: boardTopic(name.toLowerCase()) };
}

/** Moves your mark on a channel. A missing channel, or one you cannot see, changes nothing. */
export async function markChannelRead(ctx: WCtx, a: A<"markChannelRead">) {
  const channel = check.channelPath(a.channel);
  const through = num(a.through);
  const { boardId, caller, topic } = await markScope(ctx, a.board);
  if (!keepsReads(caller)) return null;
  await loadPaths(ctx.db, caller.access, [channel]);
  if (!can(caller, channel, "read")) return null;
  // The newest root at or below `through`: a mark never points past the channel's roots.
  const newest = await ctx.db.maybe<{ n: number }>(
    sql`select n from messages
        where board_id = ${boardId} and channel = ${channel} and re is null and n <= ${through}
        order by n desc limit 1`,
  );
  if (!newest) return null;
  const moved = await setChannelRead(ctx.db, {
    boardId,
    principal: caller.principal,
    channel,
    through: a.unread ? newest.n - 1 : newest.n,
    force: Boolean(a.unread),
    now: Date.now(),
  });
  if (moved) ctx.changed(topic);
  return null;
}

/**
 * Reading a task someone else assigned or moved since the caller's mark marks that move read,
 * even when the mark itself does not move: the mark's updated_at is when it was last read
 * (reads.ts movedSinceRead). Returns whether it wrote.
 */
async function touchMoved(
  ctx: WCtx,
  boardId: string,
  caller: Caller,
  roots: number[],
): Promise<boolean> {
  const moved = [...(await reads.movedSinceRead(ctx.db, boardId, caller, roots))];
  if (moved.length === 0) return false;
  await ctx.db.exec(
    sql`update thread_reads set updated_at = ${Date.now()}::bigint
        where board_id = ${boardId} and principal = ${caller.principal}
          and root = any(${moved}::bigint[])`,
  );
  return true;
}

/** The newest message in a thread at or below `through`, or null when it has none. */
async function newestInThread(ctx: WCtx, boardId: string, root: number, through: number) {
  return await ctx.db.maybe<{ n: number; channel: string }>(
    sql`select n, channel from messages
        where board_id = ${boardId} and re = ${root} and n <= ${through}
        order by n desc limit 1`,
  );
}

export async function markThreadRead(ctx: WCtx, a: A<"markThreadRead">) {
  const n = num(a.root);
  const through = num(a.through);
  const { boardId, kind, caller, topic } = await markScope(ctx, a.board, DIRECT);
  const missing: () => never = () =>
    fail("message_not_found", `No message #${String(a.root).replace(/^#/, "")}.`);
  // A reply in the thread names its root and channel without reading the root, which every
  // reply updates. Only a reply ID, or a root with no replies yet, reads the message itself.
  let root = n;
  let channel: string;
  let newest = await newestInThread(ctx, boardId, n, through);
  if (newest) {
    channel = newest.channel;
  } else {
    const target = await ctx.db.maybe<{ channel: string; re: number | null }>(
      sql`select channel, re from messages where board_id = ${boardId} and n = ${n}`,
    );
    if (!target) missing();
    channel = target.channel;
    if (target.re !== null) {
      root = target.re;
      newest = await newestInThread(ctx, boardId, root, through);
    }
  }
  await loadPaths(ctx.db, caller.access, [channel]);
  if (!can(caller, channel, "read")) missing();
  if (!keepsReads(caller)) return null;
  const bound = Math.min(through, newest?.n ?? root);
  const moved = await setThreadRead(ctx.db, {
    boardId,
    principal: caller.principal,
    root,
    through: a.unread ? bound - 1 : bound,
    force: Boolean(a.unread),
    now: Date.now(),
  });
  const touched = a.unread ? false : await touchMoved(ctx, boardId, caller, [root]);
  const seen = a.unread ? false : await seeRuns(ctx.db, boardId, caller, [root]);
  if (moved || touched || seen) ctx.changed(topic);
  if (kind === "direct" && moved) {
    await afterDirectRead(
      { ...ctx, caller },
      { id: boardId, key: a.board.toLowerCase() },
      !a.unread,
    );
  }
  return null;
}

/**
 * Marks every unread thread in your inbox read: the same threads the inbox lists (mentions,
 * assigned), each through its newest message. Reads only the index rows that name
 * those threads, their newest messages and your marks; no summaries.
 */
export async function markInboxRead(ctx: WCtx, a: A<"markInboxRead">) {
  const { boardId, caller, topic } = await markScope(ctx, a.board);
  if (!keepsReads(caller)) return null;
  const now = Date.now();
  const roots = await reads.inboxRoots(ctx.db, boardId, caller);
  if (roots.length === 0) return null;
  // The newest reply of each thread, in one read.
  const newest = await ctx.db.many<{ re: number; n: number }>(
    sql`select re, max(n) as n from messages
        where board_id = ${boardId} and re = any(${roots}::bigint[])
        group by re`,
  );
  const newestOf = new Map(newest.map((r) => [r.re, r.n]));
  let moved = false;
  for (const root of roots) {
    const wrote = await setThreadRead(ctx.db, {
      boardId,
      principal: caller.principal,
      root,
      through: newestOf.get(root) ?? root,
      force: false,
      now,
    });
    moved ||= wrote;
  }
  if (await touchMoved(ctx, boardId, caller, roots)) moved = true;
  if (await seeRuns(ctx.db, boardId, caller, roots)) moved = true;
  if (moved) ctx.changed(topic);
  return null;
}

/**
 * The sender or the assignee opened these tasks: their ended runs are seen (task_runs.seen_at),
 * which clears the Inbox's Run ended item and the list's failed run chip (D150).
 */
async function seeRuns(db: Db, boardId: string, caller: Caller, roots: number[]): Promise<boolean> {
  if (!keepsReads(caller) || caller.profile !== null || roots.length === 0) return false;
  const rows = await db.many<{ id: string }>(
    sql`update task_runs r set seen_at = ${Date.now()}
        from tasks t
        where r.board_id = ${boardId}::uuid and r.task_n = any(${roots}::bigint[])
          and t.board_id = r.board_id and t.n = r.task_n
          and r.ended_at is not null and r.seen_at is null
          and (r.sent_by = ${caller.principal} or t.assignee = ${caller.principal})
        returning r.id`,
  );
  return rows.length > 0;
}

export async function link(ctx: WCtx, a: A<"link">) {
  return await inBoard(ctx, a.board, async (w) => {
    const from = num(a.from),
      to = num(a.to);
    await linkRoots(w, from, to, w.caller.actor);
    const link = (await linkViews(w.db, w.board, w.caller, from, w.now)).find(
      (v) => "id" in v && v.id === String(to),
    );
    if (!link) throw new Error("Created link has no readable view.");
    return { link };
  });
}
export async function unlink(ctx: WCtx, a: A<"unlink">) {
  return await inBoard(ctx, a.board, (w) => unlinkRoots(w, num(a.from), num(a.to)));
}

export async function linkSuggestions(ctx: RCtx, a: A<"linkSuggestions">) {
  const { board, caller } = await boardFor(ctx, a.board);
  return await reads.linkSuggestions(
    ctx.db,
    board,
    caller,
    a.root === undefined ? null : num(a.root),
    (a.recent ?? []).map(num),
  );
}
