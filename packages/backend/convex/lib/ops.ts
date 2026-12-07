// The board's operations, written once. board.ts exposes them to the signed-in person in
// the viewer; boardApi.ts exposes them to API token holders through http.ts.
import type { Infer, ObjectType } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  BoardWrite,
  checkIdempotency,
  findBoard,
  type MutationCtx,
  type QueryCtx,
  storeIdempotency,
} from "./board";
import { can, type Caller, need } from "./caller";
import * as content from "./content";
import { fail } from "./errors";
import { requestHash } from "./hash";
import * as reads from "./reads";
import { keepsReads, setChannelRead, setThreadRead } from "./readState";
import { searchMessages } from "./search";
import * as tasks from "./tasks";
import * as check from "./validate";
import type { args } from "./args";
import type { postResultV, taskResultV } from "./validators";

type WCtx = MutationCtx & { caller: Caller };
type RCtx = QueryCtx & { caller: Caller };
type A<K extends keyof typeof args> = ObjectType<(typeof args)[K]>;

async function inBoard<T>(ctx: WCtx, name: string, run: (w: BoardWrite) => Promise<T>): Promise<T> {
  const board = await findBoard(ctx.db, name);
  const w = new BoardWrite(ctx, board, ctx.caller);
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
  if (found) return { ...(found.replay as T), replayed: true };
  const result = await run();
  const stored = { ...result } as Record<string, unknown>;
  if (stored.claim && typeof stored.claim === "object") {
    const { token: _token, ...claim } = stored.claim as Record<string, unknown>;
    stored.claim = claim;
  }
  await storeIdempotency(w, key, hash, stored);
  return result;
}

const num = check.messageNumber;

// ---------- boards ----------

export async function createBoard(ctx: WCtx, a: A<"createBoard">) {
  if (!can(ctx.caller, null, "manage")) fail("forbidden", "Only owners create boards.");
  const name = check.boardName(a.name);
  const key = name.toLowerCase();
  const existing = await ctx.db
    .query("boards")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (existing) fail("conflict", `A board named ${existing.name} exists.`);
  await ctx.db.insert("boards", {
    name,
    key,
    nextMessage: 1,
    nextSeq: 1,
    createdAt: Date.now(),
    createdBy: ctx.caller.actor,
  });
  return { name };
}

export async function listBoards(ctx: RCtx) {
  const boards = await ctx.db.query("boards").take(100);
  return boards.map((b: Doc<"boards">) => ({ name: b.name, createdAt: b.createdAt }));
}

// ---------- messages ----------

export async function createChannel(ctx: WCtx, a: A<"createChannel">) {
  return await inBoard(ctx, a.board, async (w) => {
    const c = await content.ensureChannel(w, check.channelPath(a.path));
    return {
      path: c.path,
      threadCount: c.threadCount,
      lastActivityAt: c.lastActivityAt,
      createdAt: c.createdAt,
    };
  });
}

export async function post(ctx: WCtx, a: A<"post">): Promise<Infer<typeof postResultV>> {
  return await inBoard(ctx, a.board, (w) =>
    once(w, `post ${a.board}`, a, async () => {
      const posted = await content.postMessage(w, {
        ...(a.channel !== undefined ? { channel: a.channel } : {}),
        ...(a.re !== undefined ? { re: num(a.re) } : {}),
        ...(a.after !== undefined ? { after: num(a.after) } : {}),
        text: a.text,
        labels: check.labelMap(a.labels),
        clientKey: check.idempotencyKey(a.idempotencyKey),
      });
      return {
        message: await reads.viewOf(w.db, w.board, posted.message, w.now),
        warnings: posted.warnings,
      };
    }),
  );
}

export async function edit(ctx: WCtx, a: A<"edit">) {
  return await inBoard(ctx, a.board, (w) =>
    content.editMessage(w, num(a.id), {
      text: a.text,
      ...(a.revision !== undefined ? { revision: a.revision } : {}),
    }),
  );
}

export async function remove(ctx: WCtx, a: A<"remove">) {
  return await inBoard(ctx, a.board, (w) =>
    content.deleteMessage(w, num(a.id), a.revision !== undefined ? { revision: a.revision } : {}),
  );
}

export async function react(ctx: WCtx, a: A<"react">) {
  return await inBoard(ctx, a.board, (w) =>
    content.react(w, num(a.id), {
      emoji: a.emoji,
      ...(a.remove !== undefined ? { remove: a.remove } : {}),
    }),
  );
}

export async function labels(ctx: WCtx, a: A<"labels">) {
  return await inBoard(ctx, a.board, (w) =>
    content.changeLabels(w, num(a.id), {
      ...(a.set ? { set: a.set } : {}),
      ...(a.unset ? { unset: a.unset } : {}),
      ...(a.if ? { if: a.if } : {}),
    }),
  );
}

// ---------- tasks ----------

export async function createTask(
  ctx: WCtx,
  a: A<"createTask">,
): Promise<Infer<typeof taskResultV>> {
  if (a.claim && a.idempotencyKey && !a.token) {
    fail(
      "invalid_request",
      "A claiming create with an idempotencyKey must send its own claim token.",
    );
  }
  return await inBoard(ctx, a.board, (w) =>
    once(w, `task ${a.board}`, a, async () => {
      const created = await tasks.createTask(w, {
        ...(a.channel !== undefined ? { channel: a.channel } : {}),
        ...(a.re !== undefined ? { re: num(a.re) } : {}),
        ...(a.text !== undefined ? { text: a.text } : {}),
        ...(a.labels ? { labels: a.labels } : {}),
        ...(a.needs ? { needs: a.needs } : {}),
        ...(a.for !== undefined ? { for: a.for } : {}),
        ...(a.claim !== undefined ? { claim: a.claim } : {}),
        ...(a.lease !== undefined ? { lease: a.lease } : {}),
        ...(a.token !== undefined ? { token: a.token } : {}),
        clientKey: check.idempotencyKey(a.idempotencyKey),
      });
      return {
        task: created.task,
        ...(created.claim ? { claim: created.claim } : {}),
        warnings: created.warnings as Array<{ handle: string; candidates: string[] }>,
      };
    }),
  );
}

export async function createBatch(ctx: WCtx, a: A<"createBatch">) {
  return await inBoard(ctx, a.board, (w) =>
    once(w, `batch ${a.board}`, a, async () =>
      tasks.createBatch(w, { channel: a.channel, tasks: a.tasks }),
    ),
  );
}

export async function claim(ctx: WCtx, a: A<"claim">) {
  return await inBoard(ctx, a.board, (w) =>
    tasks.claimTask(w, num(a.id), {
      token: a.token,
      ...(a.lease !== undefined ? { lease: a.lease } : {}),
    }),
  );
}

export async function claimNext(ctx: WCtx, a: A<"claimNext">) {
  return await inBoard(ctx, a.board, (w) =>
    tasks.claimNext(w, {
      token: a.token,
      ...(a.channel !== undefined ? { channel: a.channel } : {}),
      ...(a.labels ? { labels: a.labels } : {}),
      ...(a.from ? { from: a.from } : {}),
      ...(a.lease !== undefined ? { lease: a.lease } : {}),
    }),
  );
}

export async function renew(ctx: WCtx, a: A<"renew">) {
  return await inBoard(ctx, a.board, (w) =>
    tasks.renewTask(w, num(a.id), {
      epoch: a.epoch,
      token: a.token,
      ...(a.lease !== undefined ? { lease: a.lease } : {}),
    }),
  );
}

export async function release(ctx: WCtx, a: A<"release">) {
  return await inBoard(ctx, a.board, (w) => tasks.releaseTask(w, num(a.id), a));
}

export async function complete(ctx: WCtx, a: A<"complete">) {
  return await inBoard(ctx, a.board, (w) =>
    tasks.completeTask(w, num(a.id), {
      epoch: a.epoch,
      token: a.token,
      ...(a.result !== undefined ? { result: a.result } : {}),
    }),
  );
}

export async function failTask(ctx: WCtx, a: A<"fail">) {
  return await inBoard(ctx, a.board, (w) => tasks.failTask(w, num(a.id), a));
}

export async function block(ctx: WCtx, a: A<"block">) {
  return await inBoard(ctx, a.board, (w) =>
    tasks.blockTask(w, num(a.id), {
      reason: a.reason,
      ...(a.kind !== undefined ? { kind: a.kind } : {}),
      ...(a.token !== undefined ? { token: a.token, epoch: a.epoch ?? -1 } : {}),
    }),
  );
}

export async function unblock(ctx: WCtx, a: A<"unblock">) {
  return await inBoard(ctx, a.board, (w) => tasks.unblockTask(w, num(a.id)));
}

export async function reopen(ctx: WCtx, a: A<"reopen">) {
  return await inBoard(ctx, a.board, (w) => tasks.reopenTask(w, num(a.id)));
}

export async function assign(ctx: WCtx, a: A<"assign">) {
  return await inBoard(ctx, a.board, (w) => tasks.assignTask(w, num(a.id), { for: a.for }));
}

export async function needs(ctx: WCtx, a: A<"needs">) {
  return await inBoard(ctx, a.board, (w) => tasks.setNeeds(w, num(a.id), { needs: a.needs }));
}

export async function cancel(ctx: WCtx, a: A<"cancel">) {
  return await inBoard(ctx, a.board, (w) => tasks.cancelTask(w, num(a.id), { reason: a.reason }));
}

// ---------- reads ----------

export async function channels(ctx: RCtx, a: A<"channels">) {
  const board = await findBoard(ctx.db, a.board);
  return { channels: await reads.listChannels(ctx.db, board, ctx.caller) };
}

export async function threads(ctx: RCtx, a: A<"threads">) {
  const board = await findBoard(ctx.db, a.board);
  const { board: _b, ...filters } = a;
  return await reads.listThreads(ctx.db, board, ctx.caller, filters, Date.now());
}

export async function thread(ctx: RCtx, a: A<"thread">) {
  const board = await findBoard(ctx.db, a.board);
  return await reads.getThread(ctx.db, board, ctx.caller, num(a.id), Date.now());
}

export async function taskList(ctx: RCtx, a: A<"tasks">) {
  const board = await findBoard(ctx.db, a.board);
  const { board: _b, ...filters } = a;
  const now = Date.now();
  const list = await reads.listTasks(ctx.db, board, ctx.caller, filters, now);
  return { ...list, counts: await reads.taskCounts(ctx.db, board, ctx.caller, now) };
}

export async function activity(ctx: RCtx, a: A<"activity">) {
  const board = await findBoard(ctx.db, a.board);
  const { board: _b, ...filters } = a;
  return await reads.activity(ctx.db, board, ctx.caller, filters, Date.now());
}

export async function events(ctx: RCtx, a: A<"events">) {
  const board = await findBoard(ctx.db, a.board);
  const { board: _b, subject, ...filters } = a;
  return await reads.eventsAfter(ctx.db, board, ctx.caller, {
    ...filters,
    ...(subject !== undefined ? { subject: num(subject) } : {}),
  });
}

export async function inbox(ctx: RCtx, a: A<"inbox">) {
  const board = await findBoard(ctx.db, a.board);
  return await reads.inbox(ctx.db, board, ctx.caller, Date.now());
}

// ---------- viewer reads: timeline, sidebar, search, pickers ----------

export async function channelMessages(ctx: RCtx, a: A<"channelMessages">) {
  const board = await findBoard(ctx.db, a.board);
  return await reads.channelMessages(
    ctx.db,
    board,
    ctx.caller,
    a.channel,
    a.paginationOpts,
    Date.now(),
  );
}

export async function channelInfo(ctx: RCtx, a: A<"channelInfo">) {
  const board = await findBoard(ctx.db, a.board);
  return await reads.channelInfo(ctx.db, board, ctx.caller, a.path);
}

export async function sidebar(ctx: RCtx, a: A<"sidebar">) {
  const board = await findBoard(ctx.db, a.board);
  return await reads.sidebar(ctx.db, board, ctx.caller, Date.now());
}

export async function taskCounts(ctx: RCtx, a: A<"taskCounts">) {
  const board = await findBoard(ctx.db, a.board);
  return await reads.taskCounts(ctx.db, board, ctx.caller, Date.now());
}

export async function search(ctx: RCtx, a: A<"search">) {
  const board = await findBoard(ctx.db, a.board);
  return await searchMessages(ctx.db, board, ctx.caller, {
    q: a.q,
    ...(a.channel !== undefined ? { channel: a.channel } : {}),
    ...(a.limit !== undefined ? { limit: a.limit } : {}),
  });
}

export async function mentionables(ctx: RCtx) {
  return await reads.mentionables(ctx.db);
}

// ---------- read marks ----------

/** A mark never points past the newest message number on the board. */
function markAt(board: Doc<"boards">, through: string | number, unread: boolean | undefined) {
  const n = Math.min(num(through), board.nextMessage - 1);
  return unread ? n - 1 : n;
}

export async function markChannelRead(ctx: WCtx, a: A<"markChannelRead">) {
  const board = await findBoard(ctx.db, a.board);
  const channel = check.channelPath(a.channel);
  need(ctx.caller, channel, "read");
  if (!keepsReads(ctx.caller)) return null;
  await setChannelRead(ctx.db, {
    boardId: board._id,
    principal: ctx.caller.principal,
    channel,
    through: markAt(board, a.through, a.unread),
    force: Boolean(a.unread),
    now: Date.now(),
  });
  return null;
}

export async function markThreadRead(ctx: WCtx, a: A<"markThreadRead">) {
  const board = await findBoard(ctx.db, a.board);
  const target = await reads.messageOrNull(ctx.db, board, num(a.root));
  if (!target || !can(ctx.caller, target.channel, "read")) {
    fail("message_not_found", `No message #${String(a.root).replace(/^#/, "")}.`);
  }
  if (!keepsReads(ctx.caller)) return null;
  await setThreadRead(ctx.db, {
    boardId: board._id,
    principal: ctx.caller.principal,
    root: target.re ?? target.n,
    through: markAt(board, a.through, a.unread),
    force: Boolean(a.unread),
    now: Date.now(),
  });
  return null;
}

export async function markInboxRead(ctx: WCtx, a: A<"markInboxRead">) {
  const board = await findBoard(ctx.db, a.board);
  if (!keepsReads(ctx.caller)) return null;
  const now = Date.now();
  for (const root of await reads.unreadInboxRoots(ctx.db, board, ctx.caller, now)) {
    const m = await reads.messageOrNull(ctx.db, board, root);
    if (!m) continue;
    await setThreadRead(ctx.db, {
      boardId: board._id,
      principal: ctx.caller.principal,
      root,
      through: m.lastPostN,
      force: false,
      now,
    });
  }
  return null;
}
