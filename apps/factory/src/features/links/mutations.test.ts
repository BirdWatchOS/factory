// A blocker added or removed in a task's Linked section shows on both tasks at once.
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { cacheStore } from "~/data/local-store";
import { newTaskView, type ThreadData } from "~/data/optimistic";
import { api } from "~/lib/api";
import type { MessageView, TaskView } from "~/lib/board";

import type { PickedRoot } from "./link-model";
import { applyBlocker } from "./mutations";

const me = { actor: "user:toan", principal: "user:toan" };
const NOW = 1_765_000_000_000;

function taskMessage(id: string, title: string, over: Partial<TaskView> = {}): MessageView {
  const task = { ...newTaskView(me, NOW - 1000), ...over };
  return {
    id,
    board: "main",
    channel: null,
    re: null,
    replyTo: null,
    title,
    text: "",
    author: { actor: "user:ana", principal: "user:ana", profile: null },
    labels: { "board.task": task.status },
    reactions: {},
    mentions: [],
    createdAt: NOW - 60_000,
    editedAt: null,
    deleted: false,
    revision: 1,
    version: 1,
    task,
  };
}

function thread(root: MessageView): ThreadData {
  return {
    root,
    replies: [],
    needs: [],
    dependents: [],
    links: [],
    rights: { post: true, react: true, label: true, manage: false },
    cursor: "main:1",
    readThrough: null,
    older: null,
    next: null,
    replyCount: 0,
    firstUnread: null,
    unreadOlder: 0,
    unreadNewer: 0,
  };
}

const picked = (m: MessageView): PickedRoot => ({
  id: m.id,
  kind: "task",
  title: m.title ?? "",
  channel: null,
  ...(m.task ? { status: m.task.status } : {}),
});

describe("applyBlocker", () => {
  it("adds the blocker on both tasks and takes it away again", () => {
    const store = cacheStore(new QueryClient());
    const task = taskMessage("14", "Launch");
    const blocker = taskMessage("9", "Pricing copy", { status: "in_progress" });
    store.setQuery(api.board.thread, { board: "main", id: "14" }, thread(task));
    store.setQuery(api.board.thread, { board: "main", id: "9" }, thread(blocker));
    const edge = { task: picked(task), blocker: picked(blocker) };

    applyBlocker(store, "main", { ...edge, add: true }, me, NOW);
    const blocked = store.getQuery(api.board.thread, { board: "main", id: "14" })!;
    const blocking = store.getQuery(api.board.thread, { board: "main", id: "9" })!;
    expect(blocked.root.task?.blockedBy).toEqual([{ id: "9", status: "in_progress" }]);
    expect(blocked.needs).toEqual([
      { id: "9", title: "Pricing copy", status: "in_progress", channel: null },
    ]);
    expect(blocking.dependents).toEqual([
      { id: "14", title: "Launch", status: "todo", channel: null },
    ]);
    expect(blocking.root.task?.blocking).toBe(1);

    // Adding it twice changes nothing more.
    applyBlocker(store, "main", { ...edge, add: true }, me, NOW);
    expect(store.getQuery(api.board.thread, { board: "main", id: "9" })!.root.task?.blocking).toBe(
      1,
    );

    applyBlocker(store, "main", { ...edge, add: false }, me, NOW);
    const after = store.getQuery(api.board.thread, { board: "main", id: "14" })!;
    expect(after.root.task?.blockedBy).toEqual([]);
    expect(after.needs).toEqual([]);
    const other = store.getQuery(api.board.thread, { board: "main", id: "9" })!;
    expect(other.dependents).toEqual([]);
    expect(other.root.task?.blocking).toBe(0);
  });
});
