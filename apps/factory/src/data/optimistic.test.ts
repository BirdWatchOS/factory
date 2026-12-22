import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import {
  addPendingPost,
  addReplyEverywhere,
  addTaskEverywhere,
  applyTaskUpdate,
  cachedTasksFor,
  compareTasks,
  channelMarkChanges,
  deletedMessage,
  editedMessage,
  findMessage,
  findMessages,
  forgetMovedTasks,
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
  setTasksEverywhere,
  type SidebarData,
  startRunEverywhere,
  sidebarWithChannelMark,
  sidebarWithMentionsRead,
  inboxWithRead,
  taskMatchesArgs,
  taskPagesAfterUpdate,
  tasksListAfterUpdate,
  type ThreadData,
  threadMarkChanges,
  threadReadThrough,
  threadWithReadMark,
  timelineWithThreadMark,
  toggleReaction,
} from "~/data/optimistic";
import { boardQueryKey } from "~/data/board-query";
import { cacheStore } from "~/data/local-store";
import { runWrite } from "~/data/writes";
import { api, type FunctionReference } from "~/lib/api";
import type { MessageView, TaskView } from "~/lib/board";
import type { TimelinePage, TopicThread } from "~/data/queries";

const me = { actor: "user:toan", principal: "user:toan" };
const NOW = 1_765_000_000_000;
const emptyCounts = {
  backlog: 0,
  todo: 0,
  in_progress: 0,
  in_review: 0,
  done: 0,
  canceled: 0,
  active: 0,
  all: 0,
};
const emptyPriorities = { none: 0, urgent: 0, high: 0, medium: 0, low: 0 };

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
    labels: { "board.task": t.status },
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
    rights: { post: true, react: true, label: true, manage: false },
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
      ...["labels", "status", "by", "text"].map((key) => ({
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

  it("starts tasks in Todo with or without blockers", () => {
    const waiting = pendingMessage(
      {
        board: "main",
        channel: "tasks",
        text: "t",
        idempotencyKey: "a",
        task: { blockedBy: ["3"] },
      },
      me,
      NOW,
    );
    expect(waiting.task?.status).toBe("todo");
    expect(waiting.labels["board.task"]).toBe("todo");
    const ready = pendingMessage(
      { board: "main", channel: "tasks", text: "t", idempotencyKey: "b", task: {} },
      me,
      NOW,
    );
    expect(ready.task?.status).toBe("todo");
    expect(ready.task?.createdBy).toBe(me.principal);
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
    const m = taskMessage("1", task({ status: "todo" }));
    const next = deletedMessage(
      { ...m, labels: { ...m.labels, kind: "bug" }, reactions: { x: ["a"] } },
      me,
      NOW,
    );
    expect(next.deleted).toBe(true);
    expect(next.text).toBe("");
    expect(next.reactions).toEqual({});
    expect(next.labels).toEqual({ "board.task": "canceled" });
    expect(next.task?.status).toBe("canceled");
    expect(next.task?.canceledAt).toBe(NOW);
  });

  it("leaves a completed task alone on delete", () => {
    const next = deletedMessage(taskMessage("1", task({ status: "done" })), me, NOW);
    expect(next.task?.status).toBe("done");
  });

  it("sets and unsets labels but never board labels", () => {
    const m = message("1", { labels: { "board.task": "todo", kind: "bug", area: "db" } });
    const next = labelledMessage(m, {
      set: { kind: "feature", "board.task": "x" },
      unset: ["area", "board.task"],
    });
    expect(next.labels).toEqual({ "board.task": "todo", kind: "feature" });
  });
});

describe("applyTaskUpdate", () => {
  it("moves status, records its time and assigns the starter", () => {
    const next = applyTaskUpdate(task(), { status: "in_progress" }, me, NOW);
    expect(next).toMatchObject({
      status: "in_progress",
      assignee: me.principal,
      statusChangedAt: NOW,
      updatedAt: NOW,
    });
    const done = applyTaskUpdate(next, { status: "done" }, me, NOW + 1);
    expect(done).toMatchObject({ status: "done", completedAt: NOW + 1, canceledAt: null });
    const canceled = applyTaskUpdate(done, { status: "canceled" }, me, NOW + 2);
    expect(canceled).toMatchObject({ status: "canceled", completedAt: null, canceledAt: NOW + 2 });
    expect(applyTaskUpdate(canceled, { status: "todo" }, me, NOW + 3)).toMatchObject({
      status: "todo",
      completedAt: null,
      canceledAt: null,
    });
  });

  it("keeps the assignee someone picked, even nobody, when the status starts", () => {
    expect(
      applyTaskUpdate(task(), { status: "in_review", assignee: null }, me, NOW).assignee,
    ).toBeNull();
    expect(
      applyTaskUpdate(task({ assignee: "user:bo" }), { status: "in_progress" }, me, NOW).assignee,
    ).toBe("user:bo");
    expect(applyTaskUpdate(task(), { status: "backlog" }, me, NOW).assignee).toBeNull();
  });

  it("changes the assignee, priority and blockers independently of status", () => {
    const assigned = applyTaskUpdate(task(), { assignee: "user:bo", priority: "high" }, me, NOW);
    expect(assigned).toMatchObject({ assignee: "user:bo", priority: "high", status: "todo" });
    expect(applyTaskUpdate(assigned, { assignee: null }, me, NOW).assignee).toBeNull();
    expect(
      applyTaskUpdate(task({ status: "in_review" }), { blockedBy: ["2"] }, me, NOW),
    ).toMatchObject({ status: "in_review", blockedBy: [{ id: "2", status: "todo" }] });
  });

  it("keeps a known blocker's status and looks up new ones", () => {
    const current = task({ blockedBy: [{ id: "2", status: "done" }] });
    expect(
      applyTaskUpdate(current, { blockedBy: ["2", "3"] }, me, NOW, (id) =>
        id === "3" ? "in_review" : undefined,
      ).blockedBy,
    ).toEqual([
      { id: "2", status: "done" },
      { id: "3", status: "in_review" },
    ]);
  });

  it("returns the same task when nothing changes", () => {
    const current = task({ priority: "low" });
    expect(
      applyTaskUpdate(current, { status: current.status, priority: "low", blockedBy: [] }, me, NOW),
    ).toBe(current);
  });
});

describe("task list filters and order", () => {
  const root = (over: Partial<TaskView> = {}, labels: Record<string, string> = {}) => ({
    ...taskMessage("5", task(over)),
    labels: { ...labels, "board.task": over.status ?? "todo" },
  });

  it("matches a task against a list's status, priority, people, labels and blockers", () => {
    const r = root(
      {
        priority: "high",
        assignee: me.principal,
        blockedBy: [{ id: "1", status: "todo" }],
      },
      { area: "db" },
    );
    expect(taskMatchesArgs({ board: "main" }, r, me)).toBe(true);
    expect(taskMatchesArgs({ board: "main", status: "backlog" }, r, me)).toBe(false);
    expect(taskMatchesArgs({ board: "main", status: "todo,done" }, r, me)).toBe(true);
    expect(taskMatchesArgs({ board: "main", status: "all", priority: "urgent" }, r, me)).toBe(
      false,
    );
    expect(taskMatchesArgs({ board: "main", assignee: "me" }, r, me)).toBe(true);
    expect(taskMatchesArgs({ board: "main", assignee: "none" }, r, me)).toBe(false);
    expect(taskMatchesArgs({ board: "main", creator: "user:ana" }, r, me)).toBe(true);
    expect(taskMatchesArgs({ board: "main", labels: { area: "db" } }, r, me)).toBe(true);
    expect(taskMatchesArgs({ board: "main", labels: { area: "web" } }, r, me)).toBe(false);
    expect(taskMatchesArgs({ board: "main", blocked: true }, r, me)).toBe(true);
    expect(taskMatchesArgs({ board: "main", blocked: true }, root(), me)).toBe(false);
  });

  it("cannot tell for a text search, and ignores the filter it is asked to skip", () => {
    const r = root({ status: "done" });
    expect(taskMatchesArgs({ board: "main", status: "all", q: "db" }, r, me)).toBeNull();
    expect(taskMatchesArgs({ board: "main", status: "todo" }, r, me, "status")).toBe(true);
  });

  it("sorts as the server does", () => {
    const a = summary({ ...taskMessage("1", task({ priority: "low", updatedAt: NOW })) });
    const b = summary({ ...taskMessage("2", task({ priority: "urgent", updatedAt: NOW - 5 })) });
    const c = summary({ ...taskMessage("3", task({ priority: "none", updatedAt: NOW + 5 })) });
    const order = (sort?: string) =>
      [a, b, c].sort((x, y) => compareTasks(x, y, sort)).map((s) => s.root.id);
    expect(order()).toEqual(["3", "1", "2"]);
    expect(order("priority")).toEqual(["2", "1", "3"]);
    expect(order("created_asc")).toEqual(["1", "2", "3"]);
    expect(order("created")).toEqual(["3", "2", "1"]);
  });
});

describe("task counts and lists", () => {
  it("moves counts between statuses and in and out of active", () => {
    const counts = { active: 2, all: 3, todo: 2, in_progress: 0, done: 1 };
    expect(moveCount(counts, "todo", "in_progress")).toEqual({
      ...counts,
      todo: 1,
      in_progress: 1,
    });
    expect(moveCount(counts, "todo", "done")).toEqual({
      ...counts,
      active: 1,
      todo: 1,
      done: 2,
    });
    expect(moveCount(counts, "todo", "todo")).toBe(counts);
  });

  function list(roots: MessageView[]) {
    return {
      tasks: roots.map((r) => summary(r)),
      cursor: "c",
      next: null,
      priorityCounts: { ...emptyPriorities, none: roots.length },
      counts: { ...emptyCounts, active: roots.length, todo: roots.length, all: roots.length },
    };
  }

  it("moves a task between status groups and their counts", () => {
    const before = taskMessage("1", task());
    const after = taskMessage("1", applyTaskUpdate(before.task!, { status: "done" }, me, NOW));
    const todo = tasksListAfterUpdate(
      list([before]),
      { board: "main", status: "todo" },
      before,
      summary(after),
      me,
    );
    expect(todo.tasks).toHaveLength(0);
    expect(todo.counts).toMatchObject({ todo: 0, done: 1, active: 0, all: 1 });
    const done = tasksListAfterUpdate(
      { ...list([]), counts: { ...emptyCounts, todo: 1, active: 1, all: 1 } },
      { board: "main", status: "done" },
      before,
      summary(after),
      me,
    );
    expect(done.tasks.map((s) => s.root.id)).toEqual(["1"]);
    expect(done.counts).toMatchObject({ todo: 0, done: 1, all: 1 });
  });

  it("moves a task between priority groups and their counts", () => {
    const before = taskMessage("1", task());
    const after = taskMessage("1", applyTaskUpdate(before.task!, { priority: "urgent" }, me, NOW));
    const none = tasksListAfterUpdate(
      list([before]),
      { board: "main", status: "all", priority: "none" },
      before,
      summary(after),
      me,
    );
    expect(none.tasks).toHaveLength(0);
    expect(none.priorityCounts).toMatchObject({ none: 0, urgent: 1 });
  });

  it("never adds a row to a later page, and re-sorts a row that stays", () => {
    const later = tasksListAfterUpdate(
      list([]),
      { board: "main", status: "todo", next: "x" },
      null,
      summary(taskMessage("4", task())),
      me,
    );
    expect(later.tasks).toHaveLength(0);
    const a = taskMessage("1", task({ updatedAt: NOW }));
    const b = taskMessage("2", task({ updatedAt: NOW - 10 }));
    const bumped = taskMessage("2", applyTaskUpdate(b.task!, { priority: "low" }, me, NOW + 10));
    const sorted = tasksListAfterUpdate(list([a, b]), { board: "main" }, b, summary(bumped), me);
    expect(sorted.tasks.map((s) => s.root.id)).toEqual(["2", "1"]);
  });

  it("shows a changed task on one page of a paged list only", () => {
    const rows = (ids: number[], newest: number) =>
      ids.map((n, i) => taskMessage(String(n), task({ updatedAt: newest - i })));
    const page1 = { ...list(rows([1, 2, 3], NOW - 100)), next: "p2" };
    const page2 = list(rows([4, 5, 6], NOW - 200));
    const held = page2.tasks[1]!.root;
    const pages = [
      { args: { board: "main", status: "todo" }, value: page1 },
      { args: { board: "main", status: "todo", next: "p2" }, value: page2 },
    ];
    // Under the Updated sort the change makes #5 the newest: it moves to the top of page 1.
    const bumped = taskMessage("5", applyTaskUpdate(held.task!, { priority: "high" }, me, NOW));
    const [first, second] = taskPagesAfterUpdate(pages, held, summary(bumped), me);
    expect(first!.tasks.map((s) => s.root.id)).toEqual(["5", "1", "2", "3"]);
    expect(second!.tasks.map((s) => s.root.id)).toEqual(["4", "6"]);
    // Sorted by creation, the same change keeps #5 where it was, on page 2.
    const byCreated = pages.map((page) => ({
      ...page,
      args: { ...page.args, sort: "created_asc" },
    }));
    const created = rows([1, 2, 3, 4, 5, 6], NOW).map((r, i) => ({
      ...r,
      createdAt: NOW - 1000 + i,
    }));
    byCreated[0]!.value = { ...page1, tasks: created.slice(0, 3).map((r) => summary(r)) };
    byCreated[1]!.value = { ...page2, tasks: created.slice(3).map((r) => summary(r)) };
    const kept = {
      ...created[4]!,
      task: applyTaskUpdate(created[4]!.task!, { priority: "high" }, me, NOW),
    };
    const [c1, c2] = taskPagesAfterUpdate(byCreated, created[4]!, summary(kept), me);
    expect(c1!.tasks.map((s) => s.root.id)).toEqual(["1", "2", "3"]);
    expect(c2!.tasks.map((s) => s.root.id)).toEqual(["4", "5", "6"]);
  });

  it("adds a new task in its sorted place to lists it fits, counting it in the rest", () => {
    const added = tasksListAfterUpdate(
      list([taskMessage("2", task({ updatedAt: NOW - 50 }))]),
      { board: "main", status: "open" },
      null,
      summary(taskMessage("5", task({ updatedAt: NOW }))),
      me,
    );
    expect(added.tasks.map((s) => s.root.id)).toEqual(["5", "2"]);
    expect(added.counts).toEqual({ ...emptyCounts, active: 2, all: 2, todo: 2 });
    const filtered = tasksListAfterUpdate(
      list([]),
      { board: "main", channel: "x" },
      null,
      summary(taskMessage("5", task())),
      me,
    );
    expect(filtered.tasks).toHaveLength(0);
  });

  it("patchTaskEverywhere changes the message, the lists and every count", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("7", task());
    set(api.board.thread, { board: "main", id: "7" }, thread(root));
    const other = thread(taskMessage("8", task()));
    set(
      api.board.thread,
      { board: "main", id: "8" },
      { ...other, needs: [{ id: "7", title: "Task title", status: "todo" }] },
    );
    set(
      api.board.tasks,
      { board: "main", status: "todo" },
      {
        tasks: [summary(root)],
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 1 },
        counts: { ...emptyCounts, active: 1, todo: 1, in_progress: 0, all: 1 },
      },
    );
    set(
      api.board.tasks,
      { board: "main", status: "in_progress" },
      {
        tasks: [],
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 1 },
        counts: { ...emptyCounts, active: 1, todo: 1, in_progress: 0, all: 1 },
      },
    );
    const sidebar: SidebarData = {
      channels: [],
      openTasks: { assignedToMe: 0, active: 1 },
      unreadAssigned: 0,
      unreadRuns: 0,
      unreadMentions: 0,
    };
    set(api.board.sidebar, { board: "main" }, sidebar);
    patchTaskEverywhere(store, "main", "7", { status: "in_progress" }, me, NOW);
    const t = get<ThreadData>(api.board.thread, { board: "main", id: "7" }).root;
    expect(t.task?.status).toBe("in_progress");
    expect(t.labels["board.task"]).toBe("in_progress");
    expect(
      get<{ tasks: unknown[] }>(api.board.tasks, { board: "main", status: "todo" }).tasks,
    ).toHaveLength(0);
    const started = get<{ tasks: { root: MessageView }[]; counts: typeof emptyCounts }>(
      api.board.tasks,
      { board: "main", status: "in_progress" },
    );
    expect(started.tasks.map((s) => s.root.id)).toEqual(["7"]);
    expect(started.counts).toMatchObject({ todo: 0, in_progress: 1, active: 1 });
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      assignedToMe: 1,
      active: 1,
    });
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "8" }).needs[0]?.status).toBe(
      "in_progress",
    );
  });

  it("addTaskEverywhere counts a new task", () => {
    const { store, set, get } = fakeStore();
    set(
      api.board.sidebar,
      { board: "main" },
      {
        channels: [],
        openTasks: { assignedToMe: 0, active: 0 },
        unreadAssigned: 0,
        unreadRuns: 0,
        unreadMentions: 0,
      },
    );
    const root = pendingMessage(
      {
        board: "main",
        channel: "tasks",
        text: "t",
        idempotencyKey: "k",
        task: { blockedBy: ["1"] },
      },
      me,
      NOW,
    );
    addTaskEverywhere(store, "main", root);
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      assignedToMe: 0,
      active: 1,
    });
  });

  it("starts a new task with the status and priority it was made with", () => {
    const root = pendingMessage(
      {
        board: "main",
        channel: null,
        text: "t",
        idempotencyKey: "k",
        task: { status: "backlog", priority: "high" },
      },
      me,
      NOW,
    );
    expect(root.task).toMatchObject({ status: "backlog", priority: "high" });
  });
});

describe("addReplyEverywhere", () => {
  it("appends to the open thread and bumps every summary once", () => {
    const { store, set, get } = fakeStore();
    const root = message("3");
    set(api.board.thread, { board: "main", id: "3" }, thread(root));
    const pageArgs = { board: "main", channel: "general", limit: 50 };
    set(api.board.threads, pageArgs, page([summary(root, 1)]));
    set(
      api.board.tasks,
      { board: "main" },
      {
        tasks: [summary(root, 1)],
        cursor: "c",
        next: null,
        priorityCounts: emptyPriorities,
        counts: emptyCounts,
      },
    );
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

describe("a topic card's new replies after a thread mark moves", () => {
  const root = message("3");
  const replies = ["4", "5", "6"].map((id) => message(id, { re: "3" }));
  const card = { ...summary(root, 3), last: replies[2]! };
  const loaded = [thread(root, replies)];
  const countOf = (p: TimelinePage) => p.threads[0]?.newReplies;

  it("counts the loaded live replies from the one marked unread", () => {
    expect(countOf(timelineWithThreadMark(page([card]), "3", 5, true, loaded))).toBe(2);
    const deleted = [thread(root, [replies[0]!, replies[1]!, { ...replies[2]!, deleted: true }])];
    expect(countOf(timelineWithThreadMark(page([card]), "3", 5, true, deleted))).toBe(1);
    // Nothing loaded: the card keeps its count until the server's arrives.
    const known = page([{ ...card, newReplies: 4 }]);
    expect(countOf(timelineWithThreadMark(known, "3", 5, true, []))).toBe(4);
  });

  it("clears once read through the newest reply, and keeps it while replies are left", () => {
    const known = page([{ ...card, newReplies: 2 }]);
    expect(countOf(timelineWithThreadMark(known, "3", 6, false, loaded))).toBeUndefined();
    expect(timelineWithThreadMark(known, "3", 5, false, loaded)).toBe(known);
  });

  it("leaves pages without the thread alone", () => {
    const other = page([summary(message("9"))]);
    expect(timelineWithThreadMark(other, "3", 5, true, loaded)).toBe(other);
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
    openTasks: { assignedToMe: 0, active: 0 },
    unreadAssigned: 0,
    unreadRuns: 0,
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
      runs: [],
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
      assigned: [{ ...a, unread: true }],
      cursor: "c",
      unreadCount: 2,
    };
    const one = inboxWithRead(inbox, "10");
    expect(one.mentionsCleared).toBe(1);
    expect(one.inbox.assigned[0]!.unread).toBe(false);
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
      openTasks: { assignedToMe: 0, active: 0 },
      unreadAssigned: 0,
      unreadRuns: 0,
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
      {
        tasks: [],
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 0 },
        counts: { ...emptyCounts, active: 0, todo: 0, all: 0 },
      },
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
      assignedToMe: 0,
      active: 1,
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
        openTasks: { assignedToMe: 0, active: 1 },
        unreadAssigned: 0,
        unreadRuns: 0,
        unreadMentions: 0,
      },
    );
    removeMessageEverywhere(store, "main", "8", me, NOW);
    const t = get<ThreadData>(api.board.thread, { board: "main", id: "8" }).root;
    expect(t).toMatchObject({ deleted: true, labels: { "board.task": "canceled" } });
    expect(t.task?.status).toBe("canceled");
    expect(get<SidebarData>(api.board.sidebar, { board: "main" }).openTasks).toMatchObject({
      assignedToMe: 0,
      active: 0,
    });
  });
});

describe("task scope optimistic changes", () => {
  it("finds, starts, edits and reacts to task roots and their chat with channel null", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("21", task());
    const reply = message("22", { channel: null, re: "21" });
    const args = { board: "main", id: "21" };
    set(api.board.thread, args, thread(root, [reply]));
    expect(findMessage(store, "main", "22")).toBe(reply);
    patchTaskEverywhere(store, "main", "21", { status: "in_progress" }, me, NOW);
    for (const id of ["21", "22"]) {
      patchMessageEverywhere(store, "main", id, (m) =>
        toggleReaction(editedMessage(m, "Updated", NOW), "👍", me.actor),
      );
    }
    const data = get<ThreadData>(api.board.thread, args);
    expect(data.root.task?.status).toBe("in_progress");
    for (const m of [data.root, ...data.replies])
      expect(m).toMatchObject({ channel: null, text: "Updated", reactions: { "👍": [me.actor] } });
  });
  it("clears deleted root and summary titles like server views", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("21", task());
    set(api.board.thread, { board: "main", id: "21" }, thread(root));
    set(
      api.board.tasks,
      { board: "main", status: "all" },
      {
        tasks: [summary(root)],
        next: null,
        priorityCounts: emptyPriorities,
        counts: emptyCounts,
        cursor: "c",
      },
    );
    removeMessageEverywhere(store, "main", "21", me, NOW);
    expect(get<ThreadData>(api.board.thread, { board: "main", id: "21" }).root.title).toBe("");
    expect(
      get<{ tasks: TopicThread[] }>(api.board.tasks, { board: "main", status: "all" }).tasks[0]
        ?.title,
    ).toBe("");
  });
});

describe("changing many tasks at once", () => {
  function lists() {
    const { store, set, get } = fakeStore();
    const roots = ["7", "8", "9"].map((id) => taskMessage(id, task()));
    set(
      api.board.tasks,
      { board: "main", status: "todo" },
      {
        tasks: roots.map((root) => summary(root)),
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 3 },
        counts: { ...emptyCounts, active: 3, todo: 3, all: 3 },
      },
    );
    set(
      api.board.tasks,
      { board: "main", status: "done" },
      {
        tasks: [],
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 3 },
        counts: { ...emptyCounts, active: 3, todo: 3, all: 3 },
      },
    );
    type Page = { tasks: { root: MessageView }[]; counts: typeof emptyCounts };
    const ids = (status: string) =>
      get<Page>(api.board.tasks, { board: "main", status }).tasks.map((s) => s.root.id);
    const counts = (status: string) => get<Page>(api.board.tasks, { board: "main", status }).counts;
    return { store, roots, ids, counts };
  }

  it("moves rows and counts under a text search, since the server listed the tasks there", () => {
    const { store, set, get } = fakeStore();
    const roots = ["7", "8", "9"].map((id) => taskMessage(id, task()));
    const counts = { ...emptyCounts, active: 3, todo: 3, all: 3 };
    const listed = (tasks: MessageView[]) => ({
      tasks: tasks.map((root) => summary(root)),
      cursor: "c",
      next: null,
      priorityCounts: { ...emptyPriorities, none: tasks.length },
      counts,
    });
    // The Tasks page: the counts query, the Todo group and the In Progress group, all found by "bulk".
    const countsArgs = { board: "main", status: "todo,in_progress", q: "bulk", limit: 1 };
    const todoArgs = { board: "main", status: "todo", q: "bulk", limit: 50 };
    const startedArgs = { board: "main", status: "in_progress", q: "bulk", limit: 50 };
    set(api.board.tasks, countsArgs, { ...listed(roots.slice(0, 1)), next: "n" });
    set(api.board.tasks, todoArgs, listed(roots));
    set(api.board.tasks, startedArgs, listed([]));
    const started = roots.map((root) => ({
      ...root,
      task: { ...root.task!, status: "in_progress" as const },
    }));
    setTasksEverywhere(store, "main", started, me, NOW);
    type Page = { tasks: { root: MessageView }[]; counts: typeof emptyCounts };
    const page = (args: Record<string, unknown>) => get<Page>(api.board.tasks, args);
    expect(page(countsArgs).counts).toMatchObject({ todo: 0, in_progress: 3, active: 3 });
    expect(page(todoArgs).tasks).toEqual([]);
    expect(
      page(startedArgs)
        .tasks.map((s) => s.root.id)
        .toSorted(),
    ).toEqual(["7", "8", "9"]);
    // A list with another text search never saw these tasks: only the server can tell.
    expect(taskMatchesArgs({ board: "main", q: "other" }, started[0]!, me)).toBeNull();
  });

  it("finds the newest copy of each selected task in one pass", () => {
    const { store } = lists();
    const found = findMessages(store, "main", new Set(["7", "9", "404"]));
    expect([...found.keys()].toSorted()).toEqual(["7", "9"]);
  });

  it("moves every task at once, then rolls back only the tasks that failed", () => {
    const { store, roots, ids, counts } = lists();
    const done = roots.map((root) => ({
      ...root,
      labels: { ...root.labels, area: "db" },
      task: { ...root.task!, status: "done" as const },
    }));
    setTasksEverywhere(store, "main", done, me, NOW);
    expect(ids("todo")).toEqual([]);
    expect(ids("done").toSorted()).toEqual(["7", "8", "9"]);
    expect(counts("done")).toMatchObject({ todo: 0, done: 3, active: 0 });
    expect(findMessage(store, "main", "8")?.labels).toMatchObject({
      area: "db",
      "board.task": "done",
    });
    // The server refused #8: it goes back to what it was, labels and all.
    setTasksEverywhere(store, "main", [roots[1]!], me, NOW);
    expect(ids("todo")).toEqual(["8"]);
    expect(ids("done").toSorted()).toEqual(["7", "9"]);
    expect(counts("done")).toMatchObject({ todo: 1, done: 2, active: 1 });
    expect(findMessage(store, "main", "8")?.labels).toEqual({ "board.task": "todo" });
    expect(findMessage(store, "main", "7")?.labels.area).toBe("db");
  });
});

describe("startRunEverywhere", () => {
  const run = {
    id: "pending",
    state: "starting" as const,
    outcome: null,
    sender: me.principal,
    actor: `${me.principal}+task-run`,
    host: "machine" as const,
    startedAt: NOW,
    endedAt: null,
    seenAt: null,
  };

  it("moves a Todo task to In Progress, assigns the sender and shows the run", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("12", task({ status: "todo", assignee: null }));
    set(api.board.thread, { board: "main", id: "12" }, thread(root));
    startRunEverywhere(store, "main", "12", run, me, NOW);
    const after = get<ThreadData>(api.board.thread, { board: "main", id: "12" }).root.task!;
    expect(after.status).toBe("in_progress");
    expect(after.assignee).toBe(me.principal);
    expect(after.run).toEqual(run);
  });

  it("leaves a task in review where it is", () => {
    const { store, set, get } = fakeStore();
    const root = taskMessage("12", task({ status: "in_review" }));
    set(api.board.thread, { board: "main", id: "12" }, thread(root));
    startRunEverywhere(store, "main", "12", run, me, NOW);
    const after = get<ThreadData>(api.board.thread, { board: "main", id: "12" }).root.task!;
    expect(after.status).toBe("in_review");
    expect(after.run?.state).toBe("starting");
  });

  it("assigns the sender on an unassigned task in review, and keeps someone else's", () => {
    const { store, set, get } = fakeStore();
    set(
      api.board.thread,
      { board: "main", id: "12" },
      thread(taskMessage("12", task({ status: "in_review", assignee: null }))),
    );
    set(
      api.board.thread,
      { board: "main", id: "13" },
      thread(taskMessage("13", task({ status: "todo", assignee: "user:maya" }))),
    );
    startRunEverywhere(store, "main", "12", run, me, NOW);
    startRunEverywhere(store, "main", "13", run, me, NOW);
    const twelve = get<ThreadData>(api.board.thread, { board: "main", id: "12" }).root.task!;
    expect([twelve.status, twelve.assignee]).toEqual(["in_review", me.principal]);
    const thirteen = get<ThreadData>(api.board.thread, { board: "main", id: "13" }).root.task!;
    expect([thirteen.status, thirteen.assignee]).toEqual(["in_progress", "user:maya"]);
  });

  it("is undone when the server refuses the Send", async () => {
    const queryClient = new QueryClient();
    const key = boardQueryKey(api.board.thread, { board: "main", id: "12" });
    const root = taskMessage("12", task({ status: "todo", assignee: null }));
    queryClient.setQueryData(key, thread(root));
    const write = runWrite(
      queryClient,
      (store) => startRunEverywhere(store, "main", "12", run, me, NOW),
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        throw new Error("run_active");
      },
    );
    await expect(write).rejects.toThrow("run_active");
    const after = queryClient.getQueryData<ThreadData>(key)!.root.task!;
    expect(after.status).toBe("todo");
    expect(after.assignee).toBeNull();
    expect(after.run ?? null).toBeNull();
  });
});

describe("a group a change fills before its own list loads", () => {
  it("shows the moved tasks, also when no loaded list holds them any more", () => {
    forgetMovedTasks();
    const { store, set } = fakeStore();
    const roots = ["1", "2"].map((id) => taskMessage(id, task()));
    set(
      api.board.tasks,
      { board: "main", status: "todo", limit: 50 },
      {
        tasks: roots.map((root) => summary(root)),
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 2 },
        counts: { ...emptyCounts, active: 2, todo: 2, all: 2 },
      },
    );
    const moved = roots.map((root) => ({
      ...root,
      task: { ...root.task!, status: "in_review" as const },
    }));
    setTasksEverywhere(store, "main", moved, me, NOW);
    const inReview = { board: "main", status: "in_review", limit: 50 };
    expect(
      cachedTasksFor(store, inReview, me)
        .map((s) => s.root.id)
        .toSorted(),
    ).toEqual(["1", "2"]);
    expect(cachedTasksFor(store, { board: "main", status: "todo", limit: 50 }, me)).toEqual([]);
    // Once the lists are fetched again, they hold the tasks as the server has them.
    forgetMovedTasks();
    expect(cachedTasksFor(store, inReview, me)).toEqual([]);
  });

  it("leaves out a moved task that was deleted, or whose change failed", () => {
    forgetMovedTasks();
    const { store, set } = fakeStore();
    const roots = ["1", "2"].map((id) => taskMessage(id, task()));
    set(
      api.board.tasks,
      { board: "main", status: "todo", limit: 50 },
      {
        tasks: roots.map((root) => summary(root)),
        cursor: "c",
        next: null,
        priorityCounts: { ...emptyPriorities, none: 2 },
        counts: { ...emptyCounts, active: 2, todo: 2, all: 2 },
      },
    );
    // Both are open in the right panel, so a thread holds each after the lists no longer do.
    for (const root of roots) set(api.board.thread, { board: "main", id: root.id }, thread(root));
    const moved = roots.map((root) => ({
      ...root,
      task: { ...root.task!, status: "done" as const },
    }));
    setTasksEverywhere(store, "main", moved, me, NOW);
    const done = { board: "main", status: "done", limit: 50 };
    const shown = () =>
      cachedTasksFor(store, done, me)
        .map((s) => s.root.id)
        .toSorted();
    expect(shown()).toEqual(["1", "2"]);
    // #1 is deleted before the change has answered.
    removeMessageEverywhere(store, "main", "1", me, NOW);
    expect(shown()).toEqual(["2"]);
    // The change failed for #2: its thread has the task as it was again.
    set(api.board.thread, { board: "main", id: "2" }, thread(roots[1]!));
    expect(shown()).toEqual([]);
  });
});
