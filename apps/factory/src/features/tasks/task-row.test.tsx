import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { TaskSummary } from "./queries";
import { rowDescription, TaskRow } from "./task-row";

// Send to agent loads its own queries; these tests cover the row and the menus.
vi.mock("./agent-run/send-to-agent", () => ({
  SendToAgent: () => null,
  openSendMenu: () => {},
  sendMenuAvailable: () => false,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: [{ actor: "user:jonas", name: "Jonas Weber", handle: "jonas", kind: "person" }],
  }),
}));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:avery", principal: "user:avery", name: "Avery", handle: "avery" }),
  q: { mentionables: () => ({}) },
}));
vi.mock("./mutations", () => ({
  useUpdateTask: () => vi.fn(),
  useSetLabels: () => ({ mutate: vi.fn() }),
}));
vi.mock("~/lib/router", () => ({
  Link: ({
    children,
    search: _search,
    to: _to,
    ...props
  }: {
    children: ReactNode;
    search: unknown;
    to: unknown;
  }) => <a {...props}>{children}</a>,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    children,
    render,
    label,
  }: {
    children: ReactNode;
    render: ReactElement<{ children?: ReactNode; "data-tooltip"?: string }>;
    label: string;
  }) => cloneElement(render, { "data-tooltip": label }, children),
}));
vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:avery", "Avery Chen"],
      ["user:jonas", "Jonas Weber"],
    ]),
}));
vi.mock("~/components/time", () => ({ RelativeTime: () => <span>now</span> }));

function summary(task: Partial<NonNullable<TaskSummary["root"]["task"]>> = {}): TaskSummary {
  return {
    root: {
      id: "17",
      board: "main",
      channel: null,
      title: "Fix login",
      text: "Brief",
      author: { actor: "user:avery", principal: "user:avery", profile: null },
      labels: { area: "auth", "board.kind": "x" },
      reactions: {},
      mentions: [],
      re: null,
      replyTo: null,
      createdAt: 1,
      editedAt: null,
      deleted: false,
      revision: 1,
      version: 1,
      task: {
        status: "todo",
        statusChangedAt: 1,
        assignee: "user:jonas",
        priority: "urgent",
        createdBy: "user:avery",
        blockedBy: [{ id: "9", status: "in_progress" }],
        blocking: [],
        run: null,
        completedAt: null,
        canceledAt: null,
        updatedAt: 1,
        ...task,
      },
    },
    title: "Fix login",
    replies: 2,
    lastActivityAt: 1,
    last: null,
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 3, privateCount: 0 },
  } as unknown as TaskSummary;
}

describe("task rows", () => {
  it("shows priority, number, status, title, blockers, threads, labels, assignee and time", () => {
    const html = renderToStaticMarkup(<TaskRow selected={false} summary={summary()} />);
    expect(html).toContain('aria-label="Priority: Urgent. Set priority (P)"');
    expect(html).toContain(">#17<");
    expect(html).toContain('aria-label="Status: Todo. Change status (S)"');
    expect(html).toContain("Fix login");
    expect(html).toContain("Blocked #9");
    expect(html).toContain("3 threads");
    expect(html).toContain("area: auth");
    expect(html).not.toContain("board.kind");
    expect(html).toContain('aria-label="Assignee: Jonas Weber. Change assignee (A)"');
    expect(html).toContain('data-task-target="row:main:17"');
    expect(html).not.toMatch(/claim|lease|Start/i);
  });

  it("shows the run chip while an agent works, and a dot at phone width", () => {
    const run = {
      id: "r1",
      state: "working",
      outcome: null,
      sender: "user:avery",
      actor: "user:avery+task-run",
      host: "machine",
      startedAt: 1,
      endedAt: null,
      seenAt: null,
    };
    const html = renderToStaticMarkup(
      <TaskRow selected={false} summary={summary({ run } as never)} />,
    );
    expect(html).toContain("Claude · working");
    expect(html).toContain('aria-label="Claude · working"');
    expect(renderToStaticMarkup(<TaskRow selected={false} summary={summary()} />)).not.toContain(
      "Claude ·",
    );
  });

  it("shows a dashed empty avatar when nobody is assigned", () => {
    const html = renderToStaticMarkup(
      <TaskRow selected={false} summary={summary({ assignee: null, blockedBy: [] })} />,
    );
    expect(html).toContain('aria-label="Assign (A)"');
    expect(html).toContain("border-dashed");
    expect(html).not.toContain("Blocked");
  });

  it("hides the number, blockers, threads and time at phone width", () => {
    const html = renderToStaticMarkup(<TaskRow selected={false} summary={summary()} />);
    for (const text of [">#17<", "Blocked #9", "3 threads"]) {
      const at = html.indexOf(text);
      const tag = html.lastIndexOf("<span", at);
      expect(html.slice(tag, at)).toContain("max-sm:hidden");
    }
  });

  it("keeps a task being created read-only", () => {
    const pending = summary();
    pending.root.id = "pending:abc";
    const html = renderToStaticMarkup(<TaskRow selected={false} summary={pending} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("data-task-target");
    expect(/<button[^>]*aria-label="Status: Todo[^"]*"[^>]*>/.exec(html)![0]).toContain("disabled");
  });

  it("marks the open task's row", () => {
    const html = renderToStaticMarkup(<TaskRow selected summary={summary()} />);
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('data-selected="true"');
  });

  it("has a selection checkbox, shown on hover until a row is selected", () => {
    const html = renderToStaticMarkup(<TaskRow selected={false} summary={summary()} />);
    expect(html).toContain('aria-label="Select #17 (X)"');
    expect(html).toContain('data-select-id="17"');
    expect(html).toContain("group-hover/select:opacity-100");
    expect(html).not.toContain('data-checked="true"');
  });

  it("is not selectable while it is being created", () => {
    const pending = summary();
    pending.root.id = "pending:abc";
    const html = renderToStaticMarkup(<TaskRow selected={false} summary={pending} />);
    expect(html).not.toContain("data-select-id");
    expect(html).not.toContain("Select #");
  });

  it("describes the row for screen readers without claims", () => {
    expect(rowDescription(summary(), "Jonas Weber")).toBe(
      "#17, assigned to Jonas Weber, blocked by #9, 3 linked threads, 2 replies",
    );
    expect(rowDescription(summary({ blockedBy: [] }), null)).toBe(
      "#17, no assignee, 3 linked threads, 2 replies",
    );
  });
});
