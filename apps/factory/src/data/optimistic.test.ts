import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import {
  addPendingPost,
  addReplyEverywhere,
  addTaskEverywhere,
  applyTaskTransition,
  channelMarkChanges,
  deletedMessage,
  editedMessage,
  findMessage,
  type InboxData,
  addPendingThread,
  isPendingId,
  labelledMessage,
  mapMessage,
  mentionsIn,
  moveCount,
  newTaskView,
  patchMessageEverywhere,
  patchTaskEverywhere,
  pendingTopicThread,
  pendingMessage,
  removeMessageEverywhere,
  rowKey,
  type SidebarData,
  sidebarWithChannelMark,
  sidebarWithMentionsRead,
  inboxWithRead,
  tasksListAfterChange,
  tasksListWithTask,
  type ThreadData,
  threadMarkChanges,
  threadReadThrough,
  threadWithReadMark,
  toggleReaction,
} from "~/data/optimistic";
import { cacheStore } from "~/data/local-store";
import { api, type FunctionReference } from "~/lib/api";
import type { MessageView, TaskView } from "~/lib/board";
import type { TimelinePage, TopicThread } from "~/data/queries";

const me = { actor: "user:toan", principal: "user:toan" };
const NOW = 1_765_000_000_000;

function message(id: string, over: Partial<MessageView> = {}): MessageView {
  return {
    id,
    board: "main",
    channel: "general",
    re: null,
    replyTo: null,
    text: `message ${id}`,
    author: { actor: "user:ana", principal: "user:ana", profile: null },
    labels: {},
    reactions: {},
    mentions: [],
    createdAt: NOW - 60_000,
    editedAt: null,
    deleted: false,
    revision: 1,
    version: 1,
    ...over,
  };
}

function task(over: Partial<TaskView> = {}): TaskView {
  return { ...newTaskView({ actor: "user:ana", principal: "user:ana" }, NOW - 1000), ...over };
}

function taskMessage(id: string, t: TaskView): MessageView {
  return message(id, {
    channel: null,
    title: "Task title",
    task: t,
    labels: { "board.task": t.state },
  });
}

function summary(root: MessageView, replies = 0) {
  return {
    root,
    title: root.title ?? root.text,
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
    replies,
    last: null,
    lastActivityAt: root.createdAt,
  };
}

/** The optimistic store over a fresh query cache, as writes use it (data/local-store.ts). */
function fakeStore() {
  const store = cacheStore(new QueryClient());
  return {
    store,
    set: (query: FunctionReference<"query">, args: Record<string, unknown>, value: unknown) =>
      store.setQuery(query, args, value),
    get: <T>(query: FunctionReference<"query">, args: Record<string, unknown>) =>
      store.getQuery(query, args) as T,
  };
}

function thread(root: MessageView, replies: MessageView[] = []): ThreadData {
  return {
    root,
    replies,
    needs: [],
    dependents: [],
    links: [],
    rights: { post: true, react: true, label: true, manage: false, owner: false },
    cursor: "main:1",
    readThrough: null,
    older: null,
    next: null,
    replyCount: replies.length,
    firstUnread: null,
    unreadOlder: 0,
    unreadNewer: 0,
  };
}

function page(threads: TopicThread[]): TimelinePage {
  return { threads, older: `${NOW - 60_000}:1`, cursor: "main:1" };
}

describe("mapMessage", () => {
  it("changes every copy of the message and keeps everything else", () => {
    const root = message("1");
    const reply = message("2", { re: "1" });
    const data = thread(root, [reply, message("3", { re: "1" })]);
    const next = mapMessage(data, "2", (m) => ({ ...m, text: "changed" }));
    expect(next.replies[0]!.text).toBe("changed");
    expect(next.root).toBe(root);
    expect(next.replies[1]).toBe(data.replies[1]);
    expect(data.replies[0]!.text).toBe("message 2");
  });

  it("returns the same value when the message is not there", () => {
    const data = thread(message("1"));
    expect(mapMessage(data, "9", (m) => ({ ...m, text: "x" }))).toBe(data);
  });
});

describe("patchMessageEverywhere", () => {
  it("patches the thread and both thread lists of the same board", () => {
    const { store, set, get } = fakeStore();
    const root = message("5");
    set(api.board.thread, { board: "main", id: "5" }, thread(root));
    set(api.board.thread, { board: "other", id: "5" }, thread({ ...root, board: "other" }));
    set(api.board.threads, { board: "main", channel: "general", limit: 50 }, page([summary(root)]));
    set(api.board.threads, { board: "main", channel: "general", limit: 25 }, page([summary(root)]));
    patchMessageEverywhere(store, "main", "5", (m) => toggleReaction(m, "thumbs_up", me.actor));
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "5" }).root.reactions).toEqual({
      thumbs_up: [me.actor],
    });
    expect(get<ThreadData>(api.board.thread, { board: "other", id: "5" }).root.reactions).toEqual(
      {},
    );
    for (const limit of [50, 25]) {
      const value = get<TimelinePage>(api.board.threads, {
        board: "main",
        channel: "general",
        limit,
      });
      expect(value.threads[0]!.root.reactions.thumbs_up).toEqual([me.actor]);
    }
  });
});

describe("pendingTopicThread", () => {
  it("keeps the trimmed title on both summary and root, with no activity or links yet", () => {
    const item = pendingTopicThread(
      {
        board: "main",
        channel: "general",
        title: "  A topic  ",
        text: "The first post",
        idempotencyKey: "k",
      },
      me,
      NOW,
    );
    expect(item).toMatchObject({
      title: "A topic",
      root: { title: "A topic", clientKey: "k", text: "The first post" },
      replies: 0,
      last: null,
      lastActivityAt: NOW,
    });
    expect(item.linked).toEqual({
      tasks: [],
      threads: [],
      taskCount: 0,
      threadCount: 0,
      privateCount: 0,
    });
  });
});

describe("addPendingThread", () => {
  it("prepends to every matching unfiltered first page once, leaving other lists untouched", () => {
    const { store, set, get } = fakeStore();
    const matching = [
      { board: "main", channel: "general", limit: 50 },
      { board: "main", channel: "general", limit: 25 },
      { board: "main", channel: "general", order: "posted", limit: 50 },
    ];
    const other = [
      { board: "other", channel: "general" },
      { board: "main", channel: "random" },
      { board: "main", channel: "general", before: 42 },
      { board: "main", channel: "general", order: "posted", before: "42", limit: 50 },
      ...["labels", "state", "by", "text"].map((key) => ({
        board: "main",
        channel: "general",
        [key]: key === "labels" ? {} : "x",
      })),
    ];
    const original = page([summary(message("1"))]);
    for (const args of [...matching, ...other]) set(api.board.threads, args, original);
    const post = {
      board: "main",
      channel: "general",
      title: "Topic",
      text: "hi",
      idempotencyKey: "k1",
    };
    const item = addPendingThread(store, post, me, NOW);
    addPendingThread(store, post, me, NOW);
    expect(item.root.id).toBe("pending:k1");
    for (const args of matching)
      expect(get<TimelinePage>(api.board.threads, args).threads.map((row) => row.root.id)).toEqual([
        "pending:k1",
        "1",
      ]);
    for (const args of other) expect(get(api.board.threads, args)).toBe(original);
  });
  it("recognizes a stored row with the same client key as the pending send", () => {
    const { store, set, get } = fakeStore();
    const args = { board: "main", channel: "general", order: "posted" as const, limit: 50 };
    const original = page([summary(message("8", { clientKey: "same" }))]);
    set(api.board.threads, args, original);
    addPendingThread(
      store,
      { ...args, title: "Topic", text: "hi", idempotencyKey: "same" },
      me,
      NOW,
    );
    expect(get(api.board.threads, args)).toBe(original);
  });
});

describe("pendingMessage", () => {
  it("has a pending id, the idempotency key as its React key, and the mentions", () => {
    const m = pendingMessage(
      { board: "main", channel: "general", text: "hi @[user:ana+claude]", idempotencyKey: "abc" },
      me,
      NOW,
    );
    expect(m.id).toBe("pending:abc");
    expect(isPendingId(m.id)).toBe(true);
    expect(rowKey(m)).toBe("abc");
    expect(rowKey({ id: "7", clientKey: "abc" })).toBe("abc");
    expect(m.author).toEqual({ actor: me.actor, principal: me.principal, profile: null });
    expect(m.mentions).toEqual(["user:ana+claude"]);
    expect(m.task).toBeUndefined();
  });

  it("trims a root title and leaves reply titles out", () => {
    const post = {
      board: "main",
      channel: "general",
      title: "  A topic  ",
      text: "Body",
      idempotencyKey: "title",
    };
    expect(pendingMessage(post, me, NOW).title).toBe("A topic");
    expect(pendingMessage({ ...post, re: "3" }, me, NOW).title).toBeUndefined();
  });

  it("makes a waiting task when it needs others, else a ready one", () => {
    const waiting = pendingMessage(
      { board: "main", channel: "tasks", text: "t", idempotencyKey: "a", task: { needs: ["3"] } },
      me,
      NOW,
    );
    expect(waiting.task?.state).toBe("waiting");
    expect(waiting.labels["board.task"]).toBe("waiting");
    const ready = pendingMessage(
      { board: "main", channel: "tasks", text: "t", idempotencyKey: "b", task: {} },
      me,
      NOW,
    );
    expect(ready.task?.state).toBe("ready");
    expect(ready.task?.owner).toBe(me.principal);
  });

  it("reads mentions once each", () => {
    expect(mentionsIn("@[a] and @[b] and @[a], not `@x`")).toEqual(["a", "b"]);
  });
});

describe("toggleReaction", () => {
  it("adds and removes the actor, dropping an empty reaction", () => {
    const m = message("1");
    const on = toggleReaction(m, "thumbs_up", me.actor);
    expect(on.reactions).toEqual({ thumbs_up: [me.actor] });
    const off = toggleReaction(on, "thumbs_up", me.actor);
    expect(off.reactions).toEqual({});
  });

  it("finds an existing reaction by its glyph", () => {
    const m = message("1", {
      reactions: { thumbs_up: ["user:ana"] },
      reactionGlyphs: { thumbs_up: "👍" },
    });
    const next = toggleReaction(m, "👍", me.actor);
    expect(next.reactions).toEqual({ thumbs_up: ["user:ana", me.actor] });
  });

  it("keys a new glyph by the glyph itself", () => {
    const next = toggleReaction(message("1"), "🎉", me.actor);
    expect(next.reactions).toEqual({ "🎉": [me.actor] });
    expect(next.reactionGlyphs).toEqual({ "🎉": "🎉" });
    expect(toggleReaction(next, "🎉", me.actor).reactionGlyphs).toBeUndefined();
  });

  it("honours an explicit remove and returns the same message when nothing changes", () => {
    const m = message("1");
    expect(toggleReaction(m, "thumbs_up", me.actor, true)).toBe(m);
    const on = toggleReaction(m, "thumbs_up", me.actor, false);
    expect(toggleReaction(on, "thumbs_up", me.actor, false)).toBe(on);
  });
});

describe("message edits", () => {
  it("edits text, mentions and revision", () => {
    const next = editedMessage(message("1"), "hey @[user:bo]", NOW);
    expect(next).toMatchObject({
      text: "hey @[user:bo]",
      mentions: ["user:bo"],
      editedAt: NOW,
      revision: 2,
    });
  });

  it("deletes, keeping board labels and canceling an open task", () => {
    const m = taskMessage("1", task({ state: "ready" }));
    const next = deletedMessage(
      { ...m, labels: { ...m.labels, kind: "bug" }, reactions: { x: ["a"] } },
      me,
      NOW,
    );
    expect(next.deleted).toBe(true);
    expect(next.text).toBe("");
    expect(next.reactions).toEqual({});
    expect(next.labels).toEqual({ "board.task": "canceled" });
    expect(next.task?.state).toBe("canceled");
    expect(next.task?.reason).toBe("deleted");
  });

  it("leaves a completed task alone on delete", () => {
    const next = deletedMessage(taskMessage("1", task({ state: "completed" })), me, NOW);
    expect(next.task?.state).toBe("completed");
  });

  it("sets and unsets labels but never board labels", () => {
    const m = message("1", { labels: { "board.task": "ready", kind: "bug", area: "db" } });
    const next = labelledMessage(m, {
      set: { kind: "feature", "board.task": "x" },
      unset: ["area", "board.task"],
    });
    expect(next.labels).toEqual({ "board.task": "ready", kind: "feature" });
  });
});

describe("applyTaskTransition", () => {
  it("claims with the next epoch and the default 900 second lease", () => {
    const next = applyTaskTransition(task({ epoch: 2 }), { kind: "claim" }, me, NOW);
    expect(next.state).toBe("claimed");
    expect(next.epoch).toBe(3);
    expect(next.claim).toEqual({ actor: me.actor, until: NOW + 900_000, epoch: 3 });
  });

  it("renews, releases, completes and fails a claim", () => {
    const claimed = applyTaskTransition(task(), { kind: "claim", lease: 60 }, me, NOW);
    expect(
      applyTaskTransition(claimed, { kind: "renew", lease: 120 }, me, NOW + 1).claim?.until,
    ).toBe(NOW + 1 + 120_000);
    expect(applyTaskTransition(claimed, { kind: "release" }, me, NOW)).toMatchObject({
      state: "ready",
      claim: null,
    });
    expect(
      applyTaskTransition(claimed, { kind: "complete", result: "done" }, me, NOW),
    ).toMatchObject({
      state: "completed",
      claim: null,
      result: "done",
    });
    expect(applyTaskTransition(claimed, { kind: "fail", reason: "no" }, me, NOW)).toMatchObject({
      state: "failed",
      reason: "no",
    });
  });

  it("blocks with a hold and unblocks to ready or waiting", () => {
    const blocked = applyTaskTransition(
      task(),
      { kind: "block", reason: "approve?", holdKind: "approval" },
      me,
      NOW,
    );
    expect(blocked).toMatchObject({
      state: "blocked",
      hold: { kind: "approval", reason: "approve?", by: me.actor, at: NOW },
    });
    expect(applyTaskTransition(blocked, { kind: "unblock" }, me, NOW)).toMatchObject({
      state: "ready",
      hold: null,
    });
    const needy = { ...blocked, needs: ["4"] };
    expect(applyTaskTransition(needy, { kind: "unblock" }, me, NOW).state).toBe("waiting");
    expect(applyTaskTransition(needy, { kind: "unblock", needsMet: true }, me, NOW).state).toBe(
      "ready",
    );
  });

  it("reopens only a failed task, and leaves others unchanged", () => {
    const failed = task({ state: "failed", reason: "x" });
    expect(applyTaskTransition(failed, { kind: "reopen" }, me, NOW)).toMatchObject({
      state: "ready",
      reason: null,
    });
    const ready = task();
    expect(applyTaskTransition(ready, { kind: "reopen" }, me, NOW)).toBe(ready);
  });

  it("assigns, changes needs and cancels", () => {
    expect(applyTaskTransition(task(), { kind: "assign", for: "user:bo" }, me, NOW).for).toBe(
      "user:bo",
    );
    expect(applyTaskTransition(task(), { kind: "needs", needs: ["2"] }, me, NOW)).toMatchObject({
      needs: ["2"],
      state: "waiting",
    });
    expect(
      applyTaskTransition(task({ state: "blocked" }), { kind: "needs", needs: [] }, me, NOW).state,
    ).toBe("blocked");
    expect(applyTaskTransition(task(), { kind: "cancel", reason: "dup" }, me, NOW)).toMatchObject({
      state: "canceled",
      reason: "dup",
    });
  });
});

describe("task counts and lists", () => {
  it("moves counts between states and in and out of open", () => {
    const counts = { open: 2, all: 3, ready: 2, claimed: 0, completed: 1 };
    expect(moveCount(counts, "ready", "claimed")).toEqual({ ...counts, ready: 1, claimed: 1 });
    expect(moveCount(counts, "ready", "completed")).toEqual({
      ...counts,
      open: 1,
      ready: 1,
      completed: 2,
    });
    expect(moveCount(counts, "ready", "ready")).toBe(counts);
  });

  it("drops a task from a list that no longer shows its state", () => {
    const list = {
      tasks: [summary(taskMessage("1", task()))],
      cursor: "c",
      counts: { open: 1, ready: 1, completed: 0 },
    };
    const open = tasksListAfterChange(list, { state: "open" }, "1", "ready", "claimed");
    expect(open.tasks).toHaveLength(1);
    const readyTab = tasksListAfterChange(list, { state: "ready" }, "1", "ready", "completed");
    expect(readyTab.tasks).toHaveLength(0);
    expect(readyTab.counts).toEqual({ open: 0, ready: 0, completed: 1 });
  });

  it("adds a new task in number order to unfiltered lists that show its state", () => {
    const list = {
      tasks: [summary(taskMessage("2", task())), summary(taskMessage("9", task()))],
      cursor: "c",
      counts: { open: 2, all: 2, ready: 2 },
    };
    const added = tasksListWithTask(
      list,
      { board: "main", state: "open" },
      summary(taskMessage("5", task())),
    );
    expect(added.tasks.map((s) => s.root.id)).toEqual(["2", "5", "9"]);
    expect(added.counts).toEqual({ open: 3, all: 3, ready: 3 });
    const filtered = tasksListWithTask(
      list,
      { board: "main", channel: "x" },
      summary(taskMessage("5", task())),
    );
    expect(filtered.tasks).toHaveLength(2);
    expect(filtered.counts.open).toBe(3);
  });

  it("patchTaskEverywhere changes the message, the lists and every count", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("7", task());
    set(api.board.thread, { board: "main", id: "7" }, thread(root));
    set(
      api.board.tasks,
      { board: "main", state: "ready" },
      {
        tasks: [summary(root)],
        cursor: "c",
        counts: { open: 1, ready: 1, claimed: 0 },
      },
    );
    const sidebar: SidebarData = {
      channels: [],
      openTasks: { waiting: 0, ready: 1, claimed: 0, blocked: 0, open: 1 },
      needsYou: 0,
      unreadMentions: 0,
    };
    set(api.board.sidebar, { board: "main" }, sidebar);
    patchTaskEverywhere(store, "main", "7", { kind: "claim" }, me, NOW);
    const t = get<ThreadData>(api.board.thread, { board: "main", id: "7" }).root;
    expect(t.task?.state).toBe("claimed");
    expect(t.labels["board.task"]).toBe("claimed");
    expect(
      get<{ tasks: unknown[] }>(api.board.tasks, { board: "main", state: "ready" }).tasks,
    ).toHaveLength(0);
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      ready: 0,
      claimed: 1,
      open: 1,
    });
  });

  it("addTaskEverywhere counts a new task", () => {
    const { store, set, get } = fakeStore();
    set(
      api.board.sidebar,
      { board: "main" },
      {
        channels: [],
        openTasks: { waiting: 0, ready: 0, claimed: 0, blocked: 0, open: 0 },
        needsYou: 0,
        unreadMentions: 0,
      },
    );
    const root = pendingMessage(
      { board: "main", channel: "tasks", text: "t", idempotencyKey: "k", task: { needs: ["1"] } },
      me,
      NOW,
    );
    addTaskEverywhere(store, "main", root);
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      waiting: 1,
      open: 1,
    });
  });
});

describe("addReplyEverywhere", () => {
  it("appends to the open thread and bumps every summary once", () => {
    const { store, set, get } = fakeStore();
    const root = message("3");
    set(api.board.thread, { board: "main", id: "3" }, thread(root));
    const pageArgs = { board: "main", channel: "general", limit: 50 };
    set(api.board.threads, pageArgs, page([summary(root, 1)]));
    set(api.board.tasks, { board: "main" }, { tasks: [summary(root, 1)], cursor: "c", counts: {} });
    const reply = pendingMessage(
      { board: "main", channel: "general", re: "3", text: "yes", idempotencyKey: "r1" },
      me,
      NOW,
    );
    addReplyEverywhere(store, "main", "3", reply);
    addReplyEverywhere(store, "main", "3", reply);
    expect(
      get<ThreadData>(api.board.thread, { board: "main", id: "3" }).replies.map((r) => r.id),
    ).toEqual(["pending:r1"]);
    const item = get<TimelinePage>(api.board.threads, pageArgs).threads[0]!;
    expect(item.replies).toBe(2);
    expect(item.lastActivityAt).toBe(NOW);
    expect(item.last?.author.actor).toBe(me.actor);
    const s = get<{ tasks: Array<{ replies: number; last: MessageView | null }> }>(
      api.board.tasks,
      { board: "main" },
    ).tasks[0]!;
    expect(s.replies).toBe(2);
    expect(s.last?.id).toBe("pending:r1");
  });

  it("appends to a thread opened by a reply's number, which holds the root's thread", () => {
    const { store, set, get } = fakeStore();
    const root = message("3");
    const first = message("4", { re: "3" });
    // ?thread=4 (the quick switcher, a link to a reply): the server answers with thread 3.
    set(api.board.thread, { board: "main", id: "4" }, thread(root, [first]));
    set(api.board.thread, { board: "main", id: "5" }, thread(message("5")));
    set(api.board.thread, { board: "other", id: "4" }, thread(root, [first]));
    const reply = pendingMessage(
      { board: "main", channel: "general", re: "3", text: "yes", idempotencyKey: "r2" },
      me,
      NOW,
    );
    addReplyEverywhere(store, "main", "3", reply);
    expect(
      get<ThreadData>(api.board.thread, { board: "main", id: "4" }).replies.map((r) => r.id),
    ).toEqual(["4", "pending:r2"]);
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "5" }).replies).toEqual([]);
    expect(get<ThreadData>(api.board.thread, { board: "other", id: "4" }).replies).toHaveLength(1);
  });

  it("appends only to pages that reach the newest reply, and counts it in every page", () => {
    const { store, set, get } = fakeStore();
    const root = message("3");
    const head = { board: "main", id: "3" };
    const older = { board: "main", id: "3", before: "40" };
    const last = { board: "main", id: "3", after: "60" };
    set(api.board.thread, head, { ...thread(root, [message("40", { re: "3" })]), replyCount: 300 });
    set(api.board.thread, older, {
      ...thread(root, [message("39", { re: "3" })]),
      next: "39",
      replyCount: 300,
    });
    set(api.board.thread, last, { ...thread(root), replyCount: 300 });
    const reply = pendingMessage(
      { board: "main", channel: "general", re: "3", text: "yes", idempotencyKey: "r3" },
      me,
      NOW,
    );
    addReplyEverywhere(store, "main", "3", reply);
    expect(get<ThreadData>(api.board.thread, head).replies.map((r) => r.id)).toEqual([
      "40",
      "pending:r3",
    ]);
    expect(get<ThreadData>(api.board.thread, last).replies.map((r) => r.id)).toEqual([
      "pending:r3",
    ]);
    expect(get<ThreadData>(api.board.thread, older).replies.map((r) => r.id)).toEqual(["39"]);
    for (const args of [head, older, last])
      expect(get<ThreadData>(api.board.thread, args).replyCount).toBe(301);
  });

  it("counts a deleted reply out of every page of its thread", () => {
    const { store, set, get } = fakeStore();
    const root = message("3");
    const reply = message("4", { re: "3" });
    set(api.board.thread, { board: "main", id: "3" }, { ...thread(root, [reply]), replyCount: 9 });
    set(
      api.board.thread,
      { board: "main", id: "3", before: "4" },
      { ...thread(root), next: "2", replyCount: 9 },
    );
    removeMessageEverywhere(store, "main", "4", me, NOW);
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "3" }).replyCount).toBe(8);
    expect(
      get<ThreadData>(api.board.thread, { board: "main", id: "3", before: "4" }).replyCount,
    ).toBe(8);
  });
});

describe("thread read marks", () => {
  const withMark = (readThrough: number | null) =>
    ({ ...thread(message("3")), readThrough }) as ThreadData;

  it("reads the mark only when the server sends it", () => {
    expect(threadReadThrough(withMark(7))).toBe(7);
    expect(threadReadThrough(withMark(null))).toBeNull();
    expect(threadReadThrough({ root: message("3") })).toBeUndefined();
    expect(threadReadThrough(undefined)).toBeUndefined();
    expect(threadReadThrough(null)).toBeUndefined();
  });

  it("knows when a thread mark would move", () => {
    expect(threadMarkChanges(withMark(7), 7)).toBe(false);
    expect(threadMarkChanges(withMark(7), 8)).toBe(true);
    expect(threadMarkChanges(withMark(null), 1)).toBe(true);
    expect(threadMarkChanges(undefined, 1)).toBe(true);
  });

  it("moves forward on read, back to just before on unread, and leaves old shapes alone", () => {
    const t = withMark(7);
    expect(threadReadThrough(threadWithReadMark(t, 9, false))).toBe(9);
    expect(threadWithReadMark(t, 5, false)).toBe(t);
    expect(threadReadThrough(threadWithReadMark(t, 5, true))).toBe(4);
    expect(threadReadThrough(threadWithReadMark(withMark(null), 3, false))).toBe(3);
    // A server that does not send the mark.
    const { readThrough: _mark, ...rest } = thread(message("3"));
    const old = rest as ThreadData;
    expect(threadWithReadMark(old, 9, false)).toBe(old);
  });

  it("clears the unread count above a page once the mark reaches its first reply", () => {
    const t = { ...thread(message("3"), [message("20", { re: "3" })]), readThrough: 7 };
    const page = { ...t, unreadOlder: 5 } as ThreadData;
    expect(threadWithReadMark(page, 12, false).unreadOlder).toBe(5);
    expect(threadWithReadMark(page, 19, false).unreadOlder).toBe(0);
    expect(threadWithReadMark(page, 30, false).unreadOlder).toBe(0);
    expect(threadWithReadMark({ ...page, readThrough: 25 }, 21, true).unreadOlder).toBe(5);
  });
});

describe("read state", () => {
  const sidebar: SidebarData = {
    channels: [
      {
        path: "general",
        unread: true,
        mentions: 2,
        readThroughN: 4,
        lastRootN: 9,
      },
      {
        path: "random",
        unread: false,
        mentions: 0,
        readThroughN: null,
        lastRootN: null,
      },
    ],
    openTasks: { waiting: 0, ready: 0, claimed: 0, blocked: 0, open: 0 },
    needsYou: 0,
    unreadMentions: 3,
  };

  it("reading to the newest root clears unread and mentions", () => {
    const next = sidebarWithChannelMark(sidebar, "general", 9, false);
    expect(next.channels[0]).toMatchObject({ readThroughN: 9, unread: false, mentions: 0 });
    expect(next.channels[1]).toBe(sidebar.channels[1]);
  });

  it("reading part way keeps the channel unread, and the mark never moves back", () => {
    expect(sidebarWithChannelMark(sidebar, "general", 6, false).channels[0]).toMatchObject({
      readThroughN: 6,
      unread: true,
      mentions: 2,
    });
    expect(sidebarWithChannelMark(sidebar, "general", 2, false).channels[0]!.readThroughN).toBe(4);
  });

  it("marking unread from a root moves the mark to just before it", () => {
    const read = sidebarWithChannelMark(sidebar, "general", 9, false);
    expect(sidebarWithChannelMark(read, "general", 6, true).channels[0]).toMatchObject({
      readThroughN: 5,
      unread: true,
    });
  });

  it("knows when a mark would move", () => {
    expect(channelMarkChanges(sidebar, "general", 4)).toBe(false);
    expect(channelMarkChanges(sidebar, "general", 5)).toBe(true);
    expect(channelMarkChanges(sidebar, "random", 0)).toBe(true);
    expect(channelMarkChanges(undefined, "general", 1)).toBe(true);
  });

  it("reads inbox threads and counts the mentions cleared", () => {
    const a = summary(message("10"));
    const b = summary(message("20"));
    const inbox: InboxData = {
      needsYou: [{ ...a, unread: true }],
      mentions: [
        {
          thread: a,
          message: "11",
          by: "user:bo",
          at: NOW,
          unread: true,
          excerpt: "hi",
          messageId: "11",
        },
        {
          thread: b,
          message: "21",
          by: "user:bo",
          at: NOW,
          unread: true,
          excerpt: "yo",
          messageId: "21",
        },
      ],
      assigned: [],
      cursor: "c",
      unreadCount: 2,
    };
    const one = inboxWithRead(inbox, "10");
    expect(one.mentionsCleared).toBe(1);
    expect(one.inbox.needsYou[0]!.unread).toBe(false);
    expect(one.inbox.mentions.map((m) => m.unread)).toEqual([false, true]);
    expect(one.inbox.unreadCount).toBe(1);
    const all = inboxWithRead(one.inbox, null);
    expect(all.mentionsCleared).toBe(1);
    expect(all.inbox.unreadCount).toBe(0);
    expect(inboxWithRead(all.inbox, null).inbox).toBe(all.inbox);
    expect(sidebarWithMentionsRead(sidebar, 2).unreadMentions).toBe(1);
    expect(sidebarWithMentionsRead(sidebar, "all").unreadMentions).toBe(0);
  });
});

describe("addPendingPost", () => {
  function sidebarWith(path: string): SidebarData {
    return {
      channels: [
        {
          path,
          unread: false,
          mentions: 0,
          readThroughN: 3,
          lastRootN: 3,
        },
      ],
      openTasks: { waiting: 0, ready: 0, claimed: 0, blocked: 0, open: 0 },
      needsYou: 0,
      unreadMentions: 0,
    };
  }

  it("puts a titled non-task root first in the newest thread page", () => {
    const { store, set, get } = fakeStore();
    const args = { board: "main", channel: "general" };
    set(api.board.threads, args, page([summary(message("3"))]));
    const root = addPendingPost(
      store,
      { ...args, title: "  A topic ", text: "Body", idempotencyKey: "k" },
      me,
      NOW,
    );
    expect(root.title).toBe("A topic");
    expect(get<TimelinePage>(api.board.threads, args).threads.map((row) => row.root.id)).toEqual([
      "pending:k",
      "3",
    ]);
  });

  it("derives the title for legacy callers", () => {
    const { store } = fakeStore();
    expect(
      addPendingPost(
        store,
        { board: "main", channel: "general", text: "# Topic\n\nBody", idempotencyKey: "k" },
        me,
        NOW,
      ).title,
    ).toBe("Topic");
  });

  it("keeps a standalone task out of thread lists and counts it", () => {
    const { store, set, get } = fakeStore();
    const args = { board: "main", channel: "general" };
    const original = page([summary(message("3"))]);
    set(api.board.threads, args, original);
    set(api.board.sidebar, { board: "main" }, sidebarWith("general"));
    set(
      api.board.tasks,
      { board: "main" },
      { tasks: [], cursor: "c", counts: { open: 0, ready: 0 } },
    );
    const row = addPendingPost(
      store,
      { board: "main", channel: null, title: "Task", text: "do it", idempotencyKey: "k", task: {} },
      me,
      NOW,
    );
    expect(row).toMatchObject({ id: "pending:k", channel: null, title: "Task" });
    expect(get(api.board.threads, args)).toBe(original);
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      ready: 1,
      open: 1,
    });
    const tasks = get<{ tasks: TopicThread[] }>(api.board.tasks, { board: "main" }).tasks;
    expect(tasks[0]?.root).toBe(row);
    expect(tasks[0]).toMatchObject({
      title: "Task",
      linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
    });
    patchMessageEverywhere(store, "main", row.id, (m) => editedMessage(m, "new", NOW));
    expect(
      get<{ tasks: TopicThread[] }>(api.board.tasks, { board: "main" }).tasks[0]?.root.text,
    ).toBe("new");
  });

  it("puts a reply in its thread, not on the channel", () => {
    const { store, set, get } = fakeStore();
    set(api.board.thread, { board: "main", id: "3" }, thread(message("3")));
    const pageArgs = { board: "main", channel: "general", limit: 50 };
    set(api.board.threads, pageArgs, page([summary(message("3"))]));
    addPendingPost(
      store,
      { board: "main", channel: "general", re: "3", text: "ok", idempotencyKey: "r" },
      me,
      NOW,
    );
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "3" }).replies).toHaveLength(1);
    const items = get<TimelinePage>(api.board.threads, pageArgs).threads;
    expect(items.map((m) => m.root.id)).toEqual(["3"]);
    expect(items[0]!.replies).toBe(1);
  });
});

describe("removeMessageEverywhere", () => {
  it("deletes a reply and drops it from its thread's counts", () => {
    const { store, set, get } = fakeStore();
    const root = message("3");
    const reply = message("4", { re: "3" });
    set(api.board.thread, { board: "main", id: "3" }, thread(root, [reply]));
    const pageArgs = { board: "main", channel: "general", limit: 50 };
    set(api.board.threads, pageArgs, page([summary(root, 1)]));
    removeMessageEverywhere(store, "main", "4", me, NOW);
    removeMessageEverywhere(store, "main", "4", me, NOW);
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "3" }).replies[0]).toMatchObject({
      deleted: true,
      text: "",
    });
    expect(get<TimelinePage>(api.board.threads, pageArgs).threads[0]!.replies).toBe(0);
  });

  it("cancels an open task root and moves its counts", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("8", task());
    set(api.board.thread, { board: "main", id: "8" }, thread(root));
    set(
      api.board.sidebar,
      { board: "main" },
      {
        channels: [],
        openTasks: { waiting: 0, ready: 1, claimed: 0, blocked: 0, open: 1 },
        needsYou: 0,
        unreadMentions: 0,
      },
    );
    removeMessageEverywhere(store, "main", "8", me, NOW);
    const t = get<ThreadData>(api.board.thread, { board: "main", id: "8" }).root;
    expect(t).toMatchObject({ deleted: true, labels: { "board.task": "canceled" } });
    expect(t.task?.state).toBe("canceled");
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      ready: 0,
      open: 0,
    });
  });
});

describe("task scope optimistic changes", () => {
  it("finds, claims, edits and reacts to task roots and their chat with channel null", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("21", task());
    const reply = message("22", { channel: null, re: "21" });
    const args = { board: "main", id: "21" };
    set(api.board.thread, args, thread(root, [reply]));
    expect(findMessage(store, "main", "22")).toBe(reply);
    patchTaskEverywhere(store, "main", "21", { kind: "claim" }, me, NOW);
    for (const id of ["21", "22"]) {
      patchMessageEverywhere(store, "main", id, (m) =>
        toggleReaction(editedMessage(m, "Updated", NOW), "👍", me.actor),
      );
    }
    const data = get<ThreadData>(api.board.thread, args);
    expect(data.root.task?.state).toBe("claimed");
    for (const m of [data.root, ...data.replies])
      expect(m).toMatchObject({ channel: null, text: "Updated", reactions: { "👍": [me.actor] } });
  });
  it("clears deleted root and summary titles like server views", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("21", task());
    set(api.board.thread, { board: "main", id: "21" }, thread(root));
    set(
      api.board.tasks,
      { board: "main", state: "all" },
      { tasks: [summary(root)], counts: {}, cursor: "c" },
    );
    removeMessageEverywhere(store, "main", "21", me, NOW);
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "21" }).root.title).toBe("");
    expect(
      get<{ tasks: TopicThread[] }>(api.board.tasks, { board: "main", state: "all" }).tasks[0]
        ?.title,
    ).toBe("");
  });
});
