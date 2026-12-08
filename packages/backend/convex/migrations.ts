// One-off data migrations for the redesign (D84, P106), run from the Convex dashboard or
// `convex run` until they report nothing left: tasksOutOfChannels, then backfillTitles.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { findBoard, findMessage, liveClaim, SystemWrite } from "./lib/board";
import { TASK_SCOPE, isTaskScope } from "./lib/scope";
import { titleOf } from "./lib/text";
import { pageSize } from "./lib/validate";

export const tasksOutOfChannels = internalMutation({
  args: { board: v.string(), limit: v.optional(v.number()) },
  returns: v.object({ moved: v.number(), remaining: v.number() }),
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const w = new SystemWrite(ctx, board);
    const limit = pageSize(a.limit);
    // The tasks still in channels, listed first: moving one patches rows the list holds (its
    // dependents' needs), so each task is read again just before it moves.
    const waiting = (
      await ctx.db
        .query("tasks")
        .withIndex("by_board_n", (q) => q.eq("boardId", board._id))
        .collect()
    ).filter((t) => !isTaskScope(t.channel));
    const remaining = Math.max(0, waiting.length - limit);
    let moved = 0;
    for (const listed of waiting.slice(0, limit)) {
      const task = await ctx.db.get(listed._id);
      if (!task || isTaskScope(task.channel)) continue;
      const root = await findMessage(ctx.db, board, task.n);
      const old = root.n,
        n = w.takeMessageNumber();
      const title = root.title ?? (titleOf(root.text) || `#${old}`);
      await ctx.db.insert("messages", {
        boardId: board._id,
        n,
        channel: TASK_SCOPE,
        re: null,
        replyTo: null,
        title,
        text: root.text,
        author: root.author,
        labels: root.labels,
        reactions: [],
        mentions: root.mentions,
        createdAt: root.createdAt,
        editedAt: null,
        deleted: root.deleted,
        deletedBy: root.deletedBy,
        revision: 1,
        version: 1,
        replyCount: 0,
        lastReplyN: null,
        lastPostN: n,
        lastActivityAt: root.lastActivityAt,
        isTask: true,
      });
      await ctx.db.patch(root._id, {
        isTask: false,
        ...(root.title === undefined ? { title } : {}),
      });
      let claim = task.claim;
      if (liveClaim(task, w.now) && claim?.job) {
        const job = await ctx.db.system.get(claim.job);
        if (job?.state.kind === "pending") await ctx.scheduler.cancel(claim.job);
        const nextJob = await ctx.scheduler.runAt(claim.until, internal.timers.expireClaim, {
          boardId: board._id,
          n,
          epoch: task.epoch,
        });
        claim = { ...claim, job: nextJob };
      }
      await ctx.db.patch(task._id, { n, channel: TASK_SCOPE, claim });
      const outgoing = await ctx.db
        .query("taskNeeds")
        .withIndex("by_task", (q) => q.eq("boardId", board._id).eq("task", old))
        .take(21);
      for (const edge of outgoing) await ctx.db.patch(edge._id, { task: n });
      // Every needs array has its taskNeeds rows (writeNeedEdges), so the reverse edges name
      // each dependent; its row is found by its current number.
      const incoming = await ctx.db
        .query("taskNeeds")
        .withIndex("by_need", (q) => q.eq("boardId", board._id).eq("need", old))
        .collect();
      for (const edge of incoming) {
        await ctx.db.patch(edge._id, { need: n });
        const dependent = await ctx.db
          .query("tasks")
          .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", edge.task))
          .unique();
        if (dependent?.needs.includes(old)) {
          await ctx.db.patch(dependent._id, {
            needs: dependent.needs.map((k) => (k === old ? n : k)),
          });
        }
      }
      await ctx.db.insert("links", {
        boardId: board._id,
        a: Math.min(old, n),
        b: Math.max(old, n),
        by: "board",
        at: w.now,
      });
      await w.event("task.moved", {
        subject: n,
        channel: root.channel,
        payload: { from: String(old), to: String(n) },
        system: true,
      });
      await w.event("link.added", {
        subject: n,
        channel: TASK_SCOPE,
        payload: { from: String(n), to: String(old) },
        system: true,
      });
      moved++;
    }
    await w.commit();
    return { moved, remaining };
  },
});

export const backfillTitles = internalMutation({
  args: {
    board: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number()),
  },
  returns: v.object({ patched: v.number(), cursor: v.string(), isDone: v.boolean() }),
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const page = await ctx.db
      .query("messages")
      .withIndex("by_board_re_n", (q) => q.eq("boardId", board._id).eq("re", null))
      .paginate({ cursor: a.cursor ?? null, numItems: pageSize(a.limit) });
    let patched = 0;
    for (const root of page.page) {
      if (!root.deleted && root.title === undefined) {
        await ctx.db.patch(root._id, { title: titleOf(root.text) || `#${root.n}` });
        patched++;
      }
    }
    return { patched, cursor: page.continueCursor, isDone: page.isDone };
  },
});
