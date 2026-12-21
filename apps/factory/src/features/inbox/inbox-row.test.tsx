import {
  cloneElement,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type MouseEvent,
  type ComponentProps,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { buttons, markThread, markChannel, links } = vi.hoisted(() => ({
  links: [] as { to?: string; search?: unknown; row?: boolean }[],
  buttons: new Map<string, ButtonHTMLAttributes<HTMLButtonElement>>(),
  markThread: vi.fn(),
  markChannel: vi.fn(),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", () => ({
  Button: (props: ButtonHTMLAttributes<HTMLButtonElement> & { render?: ReactElement }) => {
    if (props["aria-label"]) buttons.set(props["aria-label"], props);
    if (props.render && props["aria-label"] === "Open in panel")
      return cloneElement(
        props.render,
        { "aria-label": props["aria-label"] } as object,
        props.children,
      );
    return <button aria-label={props["aria-label"]}>{props.children}</button>;
  },
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
}));
vi.mock("~/lib/router", () => ({
  Link: (props: {
    children?: ReactNode;
    className?: string;
    to?: string;
    search?: unknown;
    "data-inbox-row"?: string;
  }) => {
    links.push({ to: props.to, search: props.search, row: props["data-inbox-row"] !== undefined });
    return <a className={props.className}>{props.children}</a>;
  },
}));
vi.mock("~/data/read-state", () => ({
  useMarkThreadRead: () => markThread,
  useMarkChannelRead: () => markChannel,
}));
vi.mock("~/components/actor-name", () => ({
  ActorName: ({ actor }: { actor: string }) => <span>{actor}</span>,
}));
vi.mock("~/components/avatar", () => ({ Avatar: () => <span /> }));
vi.mock("~/components/message-text", () => ({
  MessageTitle: ({ text }: { text: string }) => <span>{text}</span>,
}));
vi.mock("~/components/time", () => ({ RelativeTime: () => <time>now</time> }));
vi.mock("../activity/activity-time", () => ({ ActivityTime: () => <time>now</time> }));
const { change } = vi.hoisted(() => ({ change: vi.fn() }));
vi.mock("../tasks/task-menus", () => ({
  StatusMenu: (props: { status: string; onPick: (status: string) => void }) => (
    <button
      aria-label={`Status: ${props.status}`}
      data-status-menu=""
      onClick={() => props.onPick("done")}
    />
  ),
  PriorityMenu: (props: { priority: string }) => (
    <button aria-label={`Priority: ${props.priority}`} data-priority-menu="" />
  ),
  AssigneeMenu: (props: { assignee: string | null }) => (
    <button aria-label={`Assignee: ${props.assignee ?? "none"}`} data-assignee-menu="" />
  ),
  useTaskMenus: (_root: unknown, surface: string, enabled: boolean) => ({
    change,
    control: () => ({ surface, enabled }),
  }),
}));

import type { Me } from "~/data/queries";
import { InboxRow } from "./inbox-row";
import type { InboxItem } from "./queries";

const me = { actor: "user:avery", role: "owner" } as Me;
const item: InboxItem = {
  kind: "mention",
  key: "mention-11",
  root: "10",
  at: 2,
  unread: false,
  mention: {
    message: "11",
    messageId: "11",
    by: "user:sofia",
    at: 2,
    excerpt: "Can you review?",
    unread: false,
    thread: {
      root: {
        id: "10",
        board: "main",
        channel: "design",
        re: null,
        replyTo: null,
        title: "Review the copy",
        text: "Opening post",
        author: { actor: "user:sofia", principal: "user:sofia", profile: null },
        labels: {},
        reactions: {},
        mentions: [],
        createdAt: 1,
        editedAt: null,
        deleted: false,
        revision: 1,
        version: 1,
      },
      last: null,
      replies: 1,
      lastActivityAt: 2,
    },
  },
};

beforeEach(() => {
  buttons.clear();
  links.length = 0;
  markThread.mockClear();
  markChannel.mockClear();
});

describe("Inbox row task status", () => {
  const root = item.mention.thread.root;
  const task = {
    status: "todo" as const,
    statusChangedAt: 1,
    assignee: "user:avery",
    priority: "none" as const,
    createdBy: "user:sofia",
    blockedBy: [],
    blocking: [],
    run: null,
    completedAt: null,
    canceledAt: null,
    updatedAt: 1,
  };
  const assigned = {
    kind: "assigned",
    key: "assigned-10",
    root: "10",
    at: 2,
    unread: true,
    thread: {
      ...item.mention.thread,
      root: { ...root, channel: null, kind: "task", task },
    },
  } as unknown as InboxItem;

  it("gives an assigned task its status, priority and assignee menus and makes the row a task key target", () => {
    const html = renderToStaticMarkup(
      <InboxRow item={assigned} me={me} selected={false} onMarkRead={vi.fn()} mentionActors={[]} />,
    );
    expect(html).toContain('aria-label="Status: todo"');
    // P and A on the focused row open these, so they must be there.
    expect(html).toContain("data-priority-menu");
    expect(html).toContain("data-assignee-menu");
    expect(html).toContain('data-task-target="row:main:10"');
  });

  it("keeps a mention's task glyph read-only", () => {
    const mention = {
      ...item,
      mention: {
        ...item.mention,
        thread: { ...item.mention.thread, root: { ...root, channel: null, task } },
      },
    } as unknown as InboxItem;
    const html = renderToStaticMarkup(
      <InboxRow item={mention} me={me} selected={false} onMarkRead={vi.fn()} mentionActors={[]} />,
    );
    expect(html).not.toContain("data-status-menu");
    expect(html).not.toContain("data-priority-menu");
    expect(html).not.toContain("data-task-target");
  });
});

describe("Inbox row triage", () => {
  it("marks a read thread unread through the existing mutation without opening it", () => {
    const onMarkRead = vi.fn();
    const html = renderToStaticMarkup(
      <InboxRow item={item} me={me} selected={false} onMarkRead={onMarkRead} mentionActors={[]} />,
    );
    expect(html).toContain("Review the copy");
    const action = buttons.get("Mark #10 unread")!;
    expect(action).toBeDefined();
    const stopPropagation = vi.fn();
    action!.onClick!({ stopPropagation } as unknown as MouseEvent<HTMLButtonElement>);
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(markThread).toHaveBeenCalledExactlyOnceWith({
      board: "main",
      root: 10,
      through: 11,
      unread: true,
    });
    expect(onMarkRead).not.toHaveBeenCalled();
    expect(markChannel).not.toHaveBeenCalled();
  });
  it("marks the mention unread even when the thread has newer replies", () => {
    const mentionItem: InboxItem = {
      ...item,
      mention: {
        ...item.mention,
        message: "12",
        messageId: "12",
        thread: {
          ...item.mention.thread,
          last: { ...item.mention.thread.root, id: "20" },
        },
      },
    };
    renderToStaticMarkup(
      <InboxRow
        item={mentionItem}
        me={me}
        selected={false}
        onMarkRead={vi.fn()}
        mentionActors={[]}
      />,
    );
    buttons.get("Mark #10 unread")!.onClick!({
      stopPropagation: vi.fn(),
    } as unknown as MouseEvent<HTMLButtonElement>);
    expect(markThread).toHaveBeenCalledExactlyOnceWith({
      board: "main",
      root: 10,
      through: 12,
      unread: true,
    });
    expect(markChannel).not.toHaveBeenCalled();
  });
  it("also marks the channel unread for a mention in the root post", () => {
    const mentionItem: InboxItem = {
      ...item,
      mention: {
        ...item.mention,
        message: "10",
        messageId: "10",
        thread: {
          ...item.mention.thread,
          last: { ...item.mention.thread.root, id: "20" },
        },
      },
    };
    renderToStaticMarkup(
      <InboxRow
        item={mentionItem}
        me={me}
        selected={false}
        onMarkRead={vi.fn()}
        mentionActors={[]}
      />,
    );
    buttons.get("Mark #10 unread")!.onClick!({
      stopPropagation: vi.fn(),
    } as unknown as MouseEvent<HTMLButtonElement>);
    expect(markThread).toHaveBeenCalledExactlyOnceWith({
      board: "main",
      root: 10,
      through: 10,
      unread: true,
    });
    expect(markChannel).toHaveBeenCalledExactlyOnceWith({
      board: "main",
      channel: "design",
      through: 10,
      unread: true,
    });
  });
  it("keeps the existing mark-read callback for unread items", () => {
    const onMarkRead = vi.fn();
    const unread = { ...item, unread: true };
    renderToStaticMarkup(
      <InboxRow
        item={unread}
        me={me}
        selected={false}
        onMarkRead={onMarkRead}
        mentionActors={[]}
      />,
    );
    expect(buttons.has("Mark #10 unread")).toBe(false);
    const action = buttons.get("Mark #10 read")!;
    const stopPropagation = vi.fn();
    action!.onClick!({ stopPropagation } as unknown as MouseEvent<HTMLButtonElement>);
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(onMarkRead).toHaveBeenCalledExactlyOnceWith(unread);
    expect(markThread).not.toHaveBeenCalled();
  });
});

describe("Inbox row runs", () => {
  it("gives a Waiting for you item no Mark read: it clears when you reply", () => {
    const root = { ...item.mention.thread.root, channel: null, kind: "task" };
    const waiting = {
      kind: "run",
      key: "run-waiting-r1",
      root: "10",
      at: 2,
      unread: true,
      run: {
        thread: { ...item.mention.thread, root },
        run: {
          id: "r1",
          state: "waiting",
          outcome: null,
          sender: "user:maya",
          actor: "user:maya+task-run",
          host: "machine",
          startedAt: 1,
          endedAt: null,
          seenAt: null,
        },
        reason: "waiting",
        unread: true,
      },
    } as unknown as InboxItem;
    const html = renderToStaticMarkup(
      <InboxRow item={waiting} me={me} selected={false} onMarkRead={vi.fn()} mentionActors={[]} />,
    );
    expect(html).toContain("Waiting for you");
    expect(html).toContain("It clears when you reply.");
    expect(buttons.has("Mark #10 read")).toBe(false);
    expect(buttons.has("Open in panel")).toBe(true);
  });
});

it.each(["design", null])("opens %s items in the same panel target as the row", (channel) => {
  const next: InboxItem = {
    ...item,
    mention: {
      ...item.mention,
      thread: { ...item.mention.thread, root: { ...item.mention.thread.root, channel } },
    },
  };
  renderToStaticMarkup(
    <InboxRow item={next} me={me} selected={false} onMarkRead={vi.fn()} mentionActors={[]} />,
  );
  const action = buttons.get("Open in panel") as ButtonHTMLAttributes<HTMLButtonElement> & {
    render: ReactElement<ComponentProps<typeof import("~/lib/router").Link>>;
  };
  const row = links.find((link) => link.row)!;
  expect(row.to).toBe(".");
  expect(action.render.props.to).toBe(row.to);
  const resolve = action.render.props.search as (prev: Record<string, unknown>) => unknown;
  expect(resolve({ tab: "mentions" })).toEqual(
    channel === null
      ? { tab: "mentions", task: 10, message: 11 }
      : { tab: "mentions", thread: 10, message: 11 },
  );
  expect(row.search).toBeTypeOf("function");
  expect((row.search as typeof resolve)({ tab: "mentions" })).toEqual(resolve({ tab: "mentions" }));
});

describe("Inbox row state", () => {
  const dot = /class="[^"]*size-2 rounded-full bg-primary[^"]*"/;

  it("shows the unread dot in the reserved gutter and a semibold title", () => {
    const html = renderToStaticMarkup(
      <InboxRow
        item={{ ...item, unread: true }}
        me={me}
        selected={false}
        onMarkRead={vi.fn()}
        mentionActors={[]}
      />,
    );
    expect(html).toMatch(dot);
    expect(html).toContain("w-9 ps-3");
    expect(html).toContain("font-semibold");
    expect(html).toContain("top-1/2 -translate-y-1/2");
    expect(html).toContain("Unread.");
  });

  it("keeps the gutter but no dot on read rows, so read and unread rows align", () => {
    const html = renderToStaticMarkup(
      <InboxRow item={item} me={me} selected={false} onMarkRead={vi.fn()} mentionActors={[]} />,
    );
    expect(html).not.toMatch(dot);
    expect(html).toContain("text-foreground/80");
    expect(html).not.toContain("opacity-80");
    expect(html).toContain("text-xs text-muted-foreground");
    expect(html).toContain("py-2");
    expect(html).not.toContain("py-3");
    expect(html).toContain("w-9 ps-3");
  });
});
