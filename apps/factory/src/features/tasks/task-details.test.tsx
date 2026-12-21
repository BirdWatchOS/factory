import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

import { TaskDetails } from "./task-details";

const { me, thread, preference, buttons, setBlockers } = vi.hoisted(() => ({
  setBlockers: vi.fn(),
  me: { actor: "user:avery", principal: "user:avery" },
  thread: {
    needs: [] as { id: string; title: string; status: "todo" }[],
    dependents: [] as { id: string; title: string; status: "backlog" }[],
  },
  preference: { open: false, toggle: vi.fn() },
  buttons: new Map<string, () => void>(),
}));
vi.mock("~/features/chat/message/hold-scroll-position", () => ({
  useHoldScrollPosition: () => () => {},
}));
vi.mock("./task-details-store", () => ({
  useTaskDetailsStore: Object.assign(
    (selector: (status: typeof preference) => unknown) => selector(preference),
    { persist: { rehydrate: vi.fn() } },
  ),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", async (original) => ({
  ...(await original<
    typeof import("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button")
  >()),
  Button: ({
    children,
    onClick,
    variant: _variant,
    size: _size,
    ...props
  }: import("react").ComponentProps<"button"> & { variant?: string; size?: string }) => {
    if (props["aria-controls"] && onClick)
      buttons.set("Details", () => onClick({} as import("react").MouseEvent<HTMLButtonElement>));
    return (
      <button {...props} data-variant={_variant} data-size={_size} onClick={onClick}>
        {children}
      </button>
    );
  },
}));
vi.mock("./mutations", () => ({ useSetBlockers: () => setBlockers }));
vi.mock("~/components/pickers/task-combobox", () => ({
  TaskCombobox: ({ label, value }: { label: string; value: string[] }) => (
    <button aria-label={label} data-blockers={value.join(",")} />
  ),
}));
vi.mock("~/lib/router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (query: { kind?: string }) => ({ data: query.kind === "thread" ? thread : undefined }),
  useQueryClient: () => ({}),
  useInfiniteQuery: () => ({ data: undefined, isPending: true }),
}));
vi.mock("~/data/queries", () => ({
  useMe: () => me,
  q: { thread: () => ({ kind: "thread" }), mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:jonas", "Jonas Weber"],
      ["user:avery", "Avery Chen"],
    ]),
}));
vi.mock("~/features/chat/mutations", () => ({
  useEditMutation: () => ({ mutate: vi.fn() }),
}));
vi.mock("~/components/message-text", () => ({
  MessageText: ({ text }: { text: string }) => <span>{text}</span>,
  ThreadLink: () => null,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond", () => ({
  useNowSecond: () => Date.UTC(2026, 11, 8, 13),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode }>;
    children?: ReactNode;
  }) => cloneElement(render, {}, children ?? render.props.children),
}));

const baseTask: TaskView = {
  status: "in_progress",
  assignee: null,
  blockedBy: [],
  priority: "none",
  blocking: 0,
  run: null,
  statusChangedAt: null,
  completedAt: null,
  canceledAt: null,
  createdBy: "user:jonas",
  updatedAt: Date.UTC(2026, 11, 8, 13),
};
function root(task: TaskView, text = "Title\n\nBody", title?: string): MessageView {
  return {
    ...(title ? { title } : {}),
    id: "17",
    board: "main",
    channel: null,
    text,
    task,
    author: { actor: "user:jonas", principal: "user:jonas", profile: null },
    createdAt: Date.UTC(2026, 11, 8, 13),
    labels: {},
    reactions: {},
    mentions: [],
    deleted: false,
    revision: 1,
    version: 1,
    editedAt: null,
    re: null,
    replyTo: null,
  } as MessageView;
}
function panel(
  task = baseTask,
  text?: string,
  options: {
    canEdit?: boolean;
    description?: ReactNode;
    runCard?: ReactNode;
    title?: string;
  } = {},
) {
  return renderToStaticMarkup(
    <TaskDetails
      board="main"
      canEdit={options.canEdit ?? false}
      root={root(task, text, options.title)}
      task={task}
      {...(options.description !== undefined ? { description: options.description } : {})}
      {...(options.runCard !== undefined ? { runCard: options.runCard } : {})}
    />,
  );
}

beforeEach(() => {
  me.actor = "user:avery";
  me.principal = "user:avery";
  preference.open = false;
  preference.toggle.mockImplementation(() => {
    preference.open = !preference.open;
  });
  buttons.clear();
  setBlockers.mockClear();
  thread.needs = [];
  thread.dependents = [];
});

describe("task panel body", () => {
  it("names the region and leaves the title, status and assignee to the header", () => {
    const html = panel(baseTask, "Title\n\nTask description");
    expect(html).toContain('aria-label="Task details"');
    expect(html).not.toContain("<h2");
    expect(html).toContain("Task description");
    expect(html).not.toMatch(/Status<\/dt>|Assignee<\/dt>|Owner<\/dt>/);
    expect(html).not.toMatch(/claim|lease|on hold/i);
  });

  it("shows the creator inside Details", () => {
    const details = panel().slice(panel().indexOf("<dl hidden"));
    expect(details).toMatch(/Creator<\/dt><dd[^>]*>.*?Jonas Weber/);
    expect(details).toContain("Created</dt>");
  });

  it("leaves out an empty description", () => {
    expect(panel(baseTask, "")).not.toContain("Show more");
  });

  it("shows a titled task's description read-only to people who may not post", () => {
    const html = panel(baseTask, "The **plan**", { title: "Ship it" });
    expect(html).toContain("data-task-description");
    expect(html).toContain("The **plan**");
    expect(html).not.toContain("Edit description");
    expect(panel(baseTask, "", { title: "Ship it" })).toContain("No description.");
  });

  it("offers the description for editing to people who may post", () => {
    const html = panel(baseTask, "", { title: "Ship it", canEdit: true });
    // A button for the keyboard and screen readers; the text itself is not a text box.
    expect(html).toContain("Edit description");
    expect(html).not.toContain('role="textbox"');
    expect(html).toContain("Add description…");
  });

  it("takes a description slot and a run card slot", () => {
    const html = panel(baseTask, "Old text", {
      description: <div data-editor="">Editor</div>,
      runCard: <div data-run-card="">Run</div>,
    });
    expect(html).toContain('data-editor=""');
    expect(html).not.toContain("Old text");
    expect(html.indexOf("data-run-card")).toBeLessThan(html.indexOf("<dl hidden"));
  });
});

describe("Details disclosure", () => {
  it("starts closed with the blockers and what the task blocks inside", () => {
    thread.needs = [{ id: "11", title: "Dependency", status: "todo" }];
    thread.dependents = [{ id: "19", title: "Dependent", status: "backlog" }];
    const html = panel({ ...baseTask, blockedBy: [{ id: "11", status: "done" }] });
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-variant="ghost-muted" data-size="compact"');
    const details = html.slice(html.indexOf("<dl hidden"));
    for (const label of ["Blocked by", "Blocking", "Creator", "Created"])
      expect(details).toContain(`${label}</dt>`);
    expect(details).toContain("Dependency");
    expect(details).toContain("Dependent");
  });

  it("keeps open blockers in sight, outside Details", () => {
    thread.needs = [{ id: "11", title: "Dependency", status: "todo" }];
    const html = panel({ ...baseTask, blockedBy: [{ id: "11", status: "todo" }] });
    const before = html.slice(0, html.indexOf("<dl hidden"));
    expect(before).toContain("Blocked by</dt>");
    expect(before).toContain("Dependency");
    expect(html.slice(html.indexOf("<dl hidden"))).not.toContain("Blocked by</dt>");
  });

  it("lets someone who may post change the blockers", () => {
    thread.needs = [{ id: "11", title: "Dependency", status: "todo" }];
    const html = panel({ ...baseTask, blockedBy: [{ id: "11", status: "todo" }] }, undefined, {
      canEdit: true,
    });
    expect(html).toContain('aria-label="Blocked by" data-blockers="11"');
    expect(panel()).not.toContain('aria-label="Blocked by"');
  });

  it("toggles the disclosure through its button and connects the controlled region", () => {
    const closed = panel();
    const id = /aria-controls="([^"]+)"/.exec(closed)![1];
    expect(closed).toContain(`hidden="" id="${id}"`);
    buttons.get("Details")!();
    expect(preference.open).toBe(true);
    const open = panel();
    expect(open).toContain('aria-expanded="true"');
    expect(open).not.toContain("<dl hidden");
    buttons.get("Details")!();
    expect(panel()).toContain('aria-expanded="false"');
  });
});
