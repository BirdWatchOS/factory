import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskSummary } from "./queries";
import { taskScopeRights } from "./task-actions";
import { TaskRow } from "./task-row";

const { me, channelInfo, query } = vi.hoisted(() => ({
  me: { role: "member" as "member" | "owner" },
  channelInfo: vi.fn(() => ({ channel: true })),
  query: vi.fn(() => ({ data: undefined as { rights: { label: boolean } } | undefined })),
}));
vi.mock("~/data/queries", () => ({
  useMe: () => me,
  q: { channelInfo },
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: query }));
vi.mock("@tanstack/react-router", () => ({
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
vi.mock("~/components/task-state", () => ({
  TaskStateGlyph: () => null,
  AssigneeChip: () => null,
  LeaseChip: ({ variant }: { variant?: string }) => <span data-lease={variant}>55m left</span>,
}));
vi.mock("~/components/time", () => ({ RelativeTime: () => <span>now</span> }));
vi.mock("./task-action-buttons", () => ({
  TaskPrimaryAction: ({ rights }: { rights: { label: boolean; manage: boolean } }) => (
    <button data-manage={rights.manage} disabled={!rights.label}>
      Claim
    </button>
  ),
}));

function summary(): TaskSummary {
  return {
    root: {
      id: "17",
      board: "main",
      channel: null,
      title: "Fix login",
      text: "Brief",
      author: { actor: "user:avery", principal: "user:avery", profile: null },
      labels: {},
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
        state: "ready",
        updatedAt: 1,
        owner: "user:avery",
        createdBy: "user:avery",
        for: null,
        needs: [],
        epoch: 0,
        claim: null,
        hold: null,
        result: null,
        reason: null,
      },
    },
    title: "Old title",
    replies: 2,
    last: null,
    lastActivityAt: 1,
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 1, privateCount: 2 },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  me.role = "member";
  query.mockReturnValue({ data: undefined });
});

describe("standalone task rows", () => {
  it("shows the title, replies and all linked threads without a channel", () => {
    const html = renderToStaticMarkup(<TaskRow summary={summary()} selected />);
    expect(html).toContain("Fix login");
    expect(html).toContain("#17 · 2 replies · 3 linked threads");
    expect(html).not.toContain("#null");
    expect(html).not.toContain("Brief");
    expect(html).toContain("Claim");
    expect(channelInfo).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["convexQuery", expect.anything(), "skip"] }),
    );
  });

  it("leaves zero counts out and uses singular counts", () => {
    const row = summary();
    row.replies = 1;
    row.linked!.threadCount = 0;
    row.linked!.privateCount = 1;
    expect(renderToStaticMarkup(<TaskRow summary={row} selected={false} />)).toContain(
      "#17 · 1 reply · 1 linked thread",
    );
    row.replies = 0;
    row.linked = undefined;
    const html = renderToStaticMarkup(<TaskRow summary={row} selected={false} />);
    expect(html).not.toContain("replies");
    expect(html).not.toContain("linked thread");
  });

  it("still reads channel rights for a legacy task", () => {
    const row = summary();
    row.root.channel = "eng/web";
    const html = renderToStaticMarkup(<TaskRow summary={row} selected={false} />);
    expect(channelInfo).toHaveBeenCalledWith("main", "eng/web");
    expect(html).not.toContain("Claim");
  });
});

describe("task scope rights", () => {
  it("allows members to post, react and label, and only owners to manage", () => {
    expect(taskScopeRights({ role: "member" })).toEqual({
      post: true,
      react: true,
      label: true,
      manage: false,
    });
    expect(taskScopeRights({ role: "owner" })).toEqual({
      post: true,
      react: true,
      label: true,
      manage: true,
    });
  });
});

describe("task row layout", () => {
  it("truncates metadata to one line and exposes the complete blocked reason in a tooltip", () => {
    const row = summary();
    row.root.task!.state = "blocked";
    row.root.task!.hold = {
      kind: "needs_input",
      reason: "Needs the CI clock skew logs from last week.",
      by: "user:avery",
      at: 1,
    };
    const html = renderToStaticMarkup(<TaskRow summary={row} selected />);
    expect(html).toContain(
      'class="min-w-0 truncate text-xs leading-4 font-normal text-muted-foreground"',
    );
    expect(html).toContain('data-tooltip="Needs the CI clock skew logs from last week."');
    expect(html).not.toContain("line-clamp-2");
    expect(html).not.toContain(" title=");
    expect(html).toContain("text-destructive-foreground");
    expect(html).toContain("h-16");
    expect(html).not.toContain("threads · Needs");
    expect(html).toContain("bg-selection-surface");
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('data-task-row=""');
  });
  it("keeps Claim outside the navigation link and reserves its space before the fixed time column", () => {
    const html = renderToStaticMarkup(<TaskRow summary={summary()} selected={false} />);
    expect(html.indexOf("</a>")).toBeLessThan(html.indexOf("data-manage="));
    expect(html).toContain("end-[calc(0.75rem+36px+20px+1rem)]");
    expect(html).toContain("w-[104px]");
    expect(html).toContain("w-9 shrink-0 text-right");
    expect(html).not.toContain("grid-cols");
  });
});

describe("fixed task row slots", () => {
  it.each(["ready", "claimed", "waiting", "blocked"] as const)(
    "reserves all three slots on a %s row",
    (state) => {
      const row = summary();
      row.root.task!.state = state;
      const html = renderToStaticMarkup(<TaskRow summary={row} selected={false} />);
      expect(html).toContain('class="flex w-[104px] shrink-0 justify-end" data-task-slot="state"');
      expect(html).toContain('class="size-5 shrink-0" data-task-slot="assignee"');
      expect(html).toContain('data-task-slot="age" class="w-9 shrink-0 text-right');
      expect(html).toContain("h-14");
      expect(html).not.toContain("@max-[640px]:hidden");
      if (state === "waiting") expect(html).toContain('data-task-slot="assignee"></span>');
    },
  );

  it("shows the holder's avatar with attribution instead of an assignee chip", () => {
    const row = summary();
    row.root.task!.state = "claimed";
    row.root.task!.claim = { actor: "user:jonas+codex", epoch: 1, until: 3300000 };
    row.root.task!.for = "user:avery";
    const html = renderToStaticMarkup(<TaskRow summary={row} selected />);
    expect(html).toContain('data-tooltip="Claimed by codex via Jonas Weber"');
    expect(html).toContain('data-slot="avatar"');
    expect(html).toContain("55m left");
    expect(html).toContain('data-lease="text"');
    expect(html).not.toContain("data-[tone=neutral]:bg-background");
    row.root.task!.claim = null;
    expect(renderToStaticMarkup(<TaskRow summary={row} selected={false} />)).toContain(
      'data-tooltip="Assigned to Avery Chen"',
    );
  });
});

describe("waiting row reason", () => {
  it("uses a third muted line and a 64px row", () => {
    const row = summary();
    row.root.task!.state = "waiting";
    row.root.task!.needs = ["21"];
    const html = renderToStaticMarkup(<TaskRow summary={row} selected={false} />);
    expect(html).toContain("h-16");
    expect(html).toContain('data-tooltip="Waiting for #21"');
    expect(html).toContain("min-w-0 truncate text-xs leading-4 text-muted-foreground");
    expect(html).not.toContain("threads · Waiting");
  });
});
