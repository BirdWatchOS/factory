// The Tasks list when a task moves into a status group that was empty and hidden while another
// copy of it is loaded (its thread, open in the side panel or closed a moment ago): the new group
// shows the task at once, from the change's data, without a loop of renders (React error #185,
// "Maximum update depth exceeded").
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { boardQueryKey } from "~/data/board-query";
import {
  forgetMovedTasks,
  newTaskView,
  patchTaskEverywhere,
  setTasksEverywhere,
  startRunEverywhere,
  type ThreadData,
} from "~/data/optimistic";
import { runWrite } from "~/data/writes";
import { api } from "~/lib/api";
import type { MessageView, TaskStatus, TaskView } from "~/lib/board";

import type { TaskSummary } from "./queries";
import { TaskList } from "./task-list";
import { groupArgs, type TaskListGroup, type TasksSearch } from "./task-list-model";

// React keeps rendering a component whose useSyncExternalStore snapshot is new on every read: in
// the browser that ends in error #185. Server rendering reads it once, so this check reads it
// twice, as React's own development check does, and fails the render when the two differ.
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: <T,>(
      subscribe: (onChange: () => void) => () => void,
      getSnapshot: () => T,
      getServerSnapshot?: () => T,
    ): T => {
      if (!Object.is(getSnapshot(), getSnapshot())) {
        throw new Error("getSnapshot returned a new value on each read: an endless loop");
      }
      return react.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
    },
  };
});
vi.mock("./selection/selection-bar", () => ({ SelectionBar: () => null }));
vi.mock("~/data/queries", () => ({ useMe: () => ({ actor: "user:ana", principal: "user:ana" }) }));
vi.mock("./task-row", () => ({
  TaskRow: ({ summary }: { summary: TaskSummary }) => (
    <a data-task-row="">
      {summary.title} ({summary.root.task?.status}
      {summary.root.task?.run ? `, run ${summary.root.task.run.state}` : ""})
    </a>
  ),
}));

const me = { actor: "user:ana", principal: "user:ana" };
const NOW = 1_765_000_000_000;
// The Active view: Todo, In Progress and In Review (the default view has no `view`).
const search: TasksSearch = {};
const counts = {
  backlog: 0,
  todo: 1,
  in_progress: 0,
  in_review: 0,
  done: 0,
  canceled: 0,
  active: 1,
  all: 1,
};

function task(over: Partial<TaskView> = {}): TaskView {
  return { ...newTaskView(me, NOW - 1000), status: "todo", ...over };
}

function taskRoot(id: string): MessageView {
  const view = task();
  return {
    id,
    board: "main",
    channel: null,
    re: null,
    replyTo: null,
    title: `Task ${id}`,
    text: `Task ${id}`,
    author: { actor: me.actor, principal: me.principal, profile: null },
    labels: { "board.task": view.status },
    reactions: {},
    mentions: [],
    createdAt: NOW - 60_000,
    editedAt: null,
    deleted: false,
    revision: 1,
    version: 1,
    task: view,
  };
}

function summaryOf(root: MessageView): TaskSummary {
  return {
    root,
    title: root.title ?? root.text,
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
    replies: 0,
    last: null,
    lastActivityAt: root.createdAt,
  } as TaskSummary;
}

function threadOf(root: MessageView): ThreadData {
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

const todoGroup: TaskListGroup = {
  kind: "status",
  key: "todo",
  label: "Todo",
  count: 1,
  collapsedAtFirst: false,
};

/**
 * A Tasks page in the Active view whose only tasks are in Todo, loaded; `open` tasks also have
 * their thread loaded, as the side panel does.
 */
function tasksPage(ids: string[], open: string[]) {
  forgetMovedTasks();
  const queryClient = new QueryClient();
  const roots = ids.map(taskRoot);
  queryClient.setQueryData(
    boardQueryKey(api.board.tasks, { board: "main", ...groupArgs(search, todoGroup) }),
    {
      tasks: roots.map(summaryOf),
      cursor: "c",
      next: null,
      priorityCounts: { none: ids.length, urgent: 0, high: 0, medium: 0, low: 0 },
      counts: { ...counts, todo: ids.length, active: ids.length, all: ids.length },
    },
  );
  for (const root of roots.filter((r) => open.includes(r.id))) {
    queryClient.setQueryData(
      boardQueryKey(api.board.thread, { board: "main", id: root.id }),
      threadOf(root),
    );
  }
  return { queryClient, roots };
}

const finish: Array<() => void> = [];
afterEach(() => {
  for (const resolve of finish.splice(0)) resolve();
  forgetMovedTasks();
});

/** Starts a write that stays on its way until the test ends, as the server has not answered. */
async function startWrite(queryClient: QueryClient, update: Parameters<typeof runWrite>[1]) {
  void runWrite(queryClient, update, () => new Promise<void>((resolve) => finish.push(resolve)));
  // The optimistic change is applied once fetches in flight are cancelled.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function render(queryClient: QueryClient, groups: TaskListGroup[], selectedId: string | null) {
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <TaskList
        board="main"
        fetching={false}
        groups={groups}
        onNewTask={() => {}}
        search={search}
        selectedId={selectedId}
      />
    </QueryClientProvider>,
  );
}

function group(key: TaskStatus, count: number): TaskListGroup {
  const labels: Record<string, string> = {
    in_progress: "In Progress",
    in_review: "In Review",
    todo: "Todo",
  };
  return { kind: "status", key, label: labels[key] ?? key, count, collapsedAtFirst: false };
}

const startingRun = {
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

describe("a task moving into a status group that was empty", () => {
  it("shows the open task in the new group at once, without a loop of renders", async () => {
    const { queryClient } = tasksPage(["102"], ["102"]);
    await startWrite(queryClient, (store) =>
      patchTaskEverywhere(store, "main", "102", { status: "in_progress" }, me, NOW),
    );
    let html = "";
    expect(() => {
      html = render(queryClient, [group("in_progress", 1)], "102");
    }).not.toThrow();
    expect(html).toContain("Task 102 (in_progress)");
  });

  it("does the same when the task's thread is still loaded but no panel is open", async () => {
    // A task panel closed a moment ago: its thread stays in the cache for a few minutes.
    const { queryClient } = tasksPage(["102"], ["102"]);
    await startWrite(queryClient, (store) =>
      patchTaskEverywhere(store, "main", "102", { status: "in_progress" }, me, NOW),
    );
    let html = "";
    expect(() => {
      html = render(queryClient, [group("in_progress", 1)], null);
    }).not.toThrow();
    expect(html).toContain("Task 102 (in_progress)");
  });

  it("does the same for Send to agent's move to In Progress, with the starting run", async () => {
    const { queryClient } = tasksPage(["102"], ["102"]);
    await startWrite(queryClient, (store) =>
      startRunEverywhere(store, "main", "102", startingRun, me, NOW),
    );
    let html = "";
    expect(() => {
      html = render(queryClient, [group("in_progress", 1)], "102");
    }).not.toThrow();
    expect(html).toContain("Task 102 (in_progress, run starting)");
  });

  it("shows the starting run when no other copy of the task is loaded", async () => {
    // Send from the row: no panel, no thread, and only Todo loaded.
    const { queryClient } = tasksPage(["102"], []);
    await startWrite(queryClient, (store) =>
      startRunEverywhere(store, "main", "102", startingRun, me, NOW),
    );
    const html = render(queryClient, [group("in_progress", 1)], null);
    expect(html).toContain("Task 102 (in_progress, run starting)");
  });

  it("does the same for a change to many tasks at once, each open in a thread", async () => {
    const { queryClient, roots } = tasksPage(["7", "8"], ["7", "8"]);
    await startWrite(queryClient, (store) =>
      setTasksEverywhere(
        store,
        "main",
        roots.map((root) => ({ ...root, task: { ...root.task!, status: "in_review" as const } })),
        me,
        NOW,
      ),
    );
    let html = "";
    expect(() => {
      html = render(queryClient, [group("in_review", 2)], null);
    }).not.toThrow();
    expect(html).toContain("Task 7 (in_review)");
    expect(html).toContain("Task 8 (in_review)");
  });
});
