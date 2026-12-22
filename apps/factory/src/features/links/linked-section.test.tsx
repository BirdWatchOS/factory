import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReadableLink } from "~/data/queries";

import type { PickedRoot } from "./link-model";
import { LinkedSection } from "./linked-section";

const measurements = vi.hoisted(() => ({
  ref: null as { current: unknown } | null,
  setState: vi.fn(),
  effects: [] as {
    run: () => void | (() => void);
    deps: readonly unknown[] | undefined;
    ref: { current: unknown } | null;
    setState: ReturnType<typeof vi.fn>;
  }[],
}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useRef: (initial: unknown) => {
      const ref = actual.useRef(initial);
      measurements.ref = ref;
      return ref;
    },
    useState: (initial: unknown) => {
      const [value] = actual.useState(initial);
      const setState = vi.fn();
      measurements.setState = setState;
      return [value, setState];
    },
    useEffect: (run: () => void | (() => void), deps: readonly unknown[] | undefined) => {
      measurements.effects.push({
        run,
        deps,
        ref: measurements.ref,
        setState: measurements.setState,
      });
    },
  };
});
beforeEach(() => {
  measurements.effects = [];
});
afterEach(() => vi.unstubAllGlobals());

vi.mock("~/lib/router", () => ({
  Link: ({
    children,
    className,
    "data-tooltip": tooltip,
    "data-linked-row": row,
  }: {
    children: ReactNode;
    className: string;
    "data-tooltip"?: string;
    "data-linked-row"?: string;
  }) => (
    <a href="/linked-root" className={className} data-tooltip={tooltip} data-linked-row={row}>
      {children}
    </a>
  ),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  // No provider: ListTooltipTrigger (components/list-tooltip.tsx) falls back to the trigger below.
  useSharedTooltip: () => null,
  SharedTooltipTrigger: ({
    render,
    label,
    children,
    disabled,
  }: {
    render: ReactElement<{ children?: ReactNode; "data-tooltip"?: string }>;
    label: string;
    children: ReactNode;
    disabled?: boolean;
  }) => cloneElement(render, { "data-tooltip": disabled ? undefined : label }, children),
}));
vi.mock("~/features/chat/mutations", () => ({ useUnlinkMutation: () => ({}) }));
vi.mock("~/features/chat/queries", () => ({
  useActorNames: () => new Map([["user:jonas", "Jonas Berg"]]),
}));
vi.mock("./mutations", () => ({ useLinkRoot: () => ({}), useSetBlocker: () => vi.fn() }));
vi.mock("./root-picker", () => ({ RootPicker: () => null }));
vi.mock("~/shell/lazy-dialogs", () => ({ NewTaskDialog: () => null }));
vi.mock("~/components/avatar", () => ({
  Avatar: ({ size }: { size: string }) => <span data-avatar-size={size} />,
}));
vi.mock("~/components/task-status", () => ({
  TaskStatusGlyph: () => null,
  taskStatusLabel: (status: string) =>
    ({
      backlog: "Backlog",
      todo: "Todo",
      in_progress: "In Progress",
      in_review: "In Review",
      done: "Done",
      canceled: "Canceled",
    })[status],
}));

const task: ReadableLink = {
  id: "21",
  kind: "task",
  title: "Move the channel timeline to Legend List",
  channel: null,
  status: "in_progress",
  at: 0,
  by: "user:jonas",
  replyCount: 4,
  lastActivityAt: 0,
};

const thread: PickedRoot = { id: "5", kind: "thread", title: "Timeline", channel: "eng" };
const taskRoot: PickedRoot = {
  id: "14",
  kind: "task",
  title: "Ship it",
  channel: null,
  status: "todo",
};

function render(links: ReadableLink[], canLink = false) {
  return renderToStaticMarkup(
    <LinkedSection board="main" root={thread} links={links} relations={null} canLink={canLink} />,
  );
}

describe("linked panel rows", () => {
  it("identifies task links by number and exposes the complete title on the focusable link", () => {
    const html = render([task]);
    expect(html).toContain("#21 </span>Move the channel timeline to Legend List");
    expect(html).toContain('href="/linked-root"');
    expect(html).not.toContain("data-tooltip=");
    expect(html).toContain("In Progress");
  });

  it("keeps thread links named by title and channel without a task number", () => {
    const html = render([
      { ...task, id: "12", kind: "thread", channel: "design", title: "Review the panel" },
    ]);
    expect(html).toContain("Review the panel");
    expect(html).toContain("#design · 4 replies");
    expect(html).not.toContain("#12");
  });

  it("has one add button, a menu, named with its shortcut", () => {
    const html = render([], true);
    expect(html).toContain('aria-label="Add link…"');
    expect(html).toContain('data-tooltip="Add link (Ctrl+Shift+L)"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain("size-6");
  });

  it("keeps the add button in the Linked heading before the link rows", () => {
    const html = renderToStaticMarkup(
      <LinkedSection
        board="main"
        root={thread}
        links={[task]}
        relations={null}
        canLink
        canCreateTask
      />,
    );
    const heading = html.slice(0, html.indexOf('class="group relative'));
    expect(heading).toContain('aria-label="Add link…"');
    expect(heading).toContain("mb-2 flex min-h-7");
    expect(heading).not.toContain("-my-1");
  });

  it("shows nothing for a root with no links that you may not change", () => {
    expect(render([])).toBe("");
  });

  it("shows the assignee's name, not their handle, beside the 16px avatar without a state chip", () => {
    const html = render([{ ...task, assignee: "user:jonas" }]);
    expect(html).toContain('data-avatar-size="2xs"');
    expect(html).toContain(">Jonas Berg</span>");
    expect(html).not.toContain(">jonas</span>");
    expect(html).toContain("text-warning-foreground");
    expect(html).not.toContain('data-slot="chip"');
  });

  it("colors In Progress and In Review in the meta", () => {
    expect(render([{ ...task, status: "in_review" }])).toContain("text-success-foreground");
    const html = render([{ ...task, status: "done" }]);
    expect(html).toContain("Done");
    expect(html).not.toContain("text-success-foreground");
    expect(html).not.toContain("text-warning-foreground");
  });

  it("keeps metadata visible when unlink is unavailable", () => {
    const html = render([task]);
    expect(html).not.toContain("group-hover:opacity-0");
    expect(html).not.toContain("group-focus-within:opacity-0");
    expect(html).not.toContain("pointer-coarse:me-7");
    expect(html).not.toContain("invisible");
    expect(html).not.toContain('aria-label="Unlink');
  });

  it("uses a thread icon and keeps the meta clear of the unlink control", () => {
    const html = render([{ ...task, kind: "thread", channel: "design" }], true);
    expect(html).toContain("lucide-messages-square");
    expect(html).not.toContain("lucide-hash");
    expect(html).not.toMatch(/(?<![:\w-])me-7\b/);
    expect(html).toContain("grid-cols-[16px_minmax(0,1fr)_auto]");
    expect(html).toContain("flex max-w-40 shrink-0 items-center");
    expect(html).toContain(
      "group-hover:opacity-0 group-focus-within:opacity-0 pointer-coarse:me-7",
    );
    expect(html).not.toContain("invisible");
    expect(html).toContain("absolute end-1 top-1");
    expect(html).not.toContain("size-6 bg-accent");
  });
});

describe("linked title measurement", () => {
  function titleEffect() {
    render([task]);
    return measurements.effects.find((effect) => effect.deps?.[0] === task.title)!;
  }

  it("enables the tooltip only for truncation and remeasures on resize", () => {
    const effect = titleEffect();
    const title = { scrollWidth: 102, clientWidth: 100 };
    effect.ref!.current = title;
    let resize = () => {};
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const cleanup = effect.run();
    expect(effect.setState).toHaveBeenLastCalledWith(true);
    expect(observe).toHaveBeenCalledWith(title);
    title.clientWidth = 101;
    resize();
    expect(effect.setState).toHaveBeenLastCalledWith(false);
    title.clientWidth = 200;
    resize();
    expect(effect.setState).toHaveBeenLastCalledWith(false);
    if (typeof cleanup === "function") cleanup();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("measures once when ResizeObserver is unavailable", () => {
    const effect = titleEffect();
    effect.ref!.current = { scrollWidth: 100, clientWidth: 100 };
    vi.stubGlobal("ResizeObserver", undefined);
    expect(() => effect.run()).not.toThrow();
    expect(effect.setState).toHaveBeenCalledWith(false);
  });

  it("keeps the unlink tooltip enabled while the title tooltip is disabled", () => {
    const html = render([task], true);
    expect(html).not.toContain(`data-tooltip="${task.title}"`);
    expect(html).toContain('data-tooltip="Unlink #21"');
  });
});

describe("a task's Linked section", () => {
  const blocker = { id: "9", title: "Pricing copy", status: "todo" as const, channel: null };
  const blocked = { id: "12", title: "Launch", status: "backlog" as const, channel: null };
  function renderTask(canLink = true) {
    return renderToStaticMarkup(
      <LinkedSection
        board="main"
        root={taskRoot}
        links={[
          { ...task, id: "30", kind: "thread", channel: "design", title: "Spec thread" },
          { ...task, id: "21" },
          { kind: "thread", private: true },
        ]}
        relations={{ blockedBy: [blocker], blocking: [blocked] }}
        canLink={canLink}
      />,
    );
  }

  it("groups Blocked by, Blocking, Related tasks and Threads in that order, with counts", () => {
    const html = renderTask();
    const order = ["Blocked by", "Blocking", "Related tasks", "Threads"].map((label) =>
      html.indexOf(`aria-label="${label}"`),
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The total in the heading counts every row, the private thread included.
    expect(html).toContain('Linked<span class="tabular-nums">5</span>');
    expect(html.indexOf("Pricing copy")).toBeLessThan(html.indexOf("Launch"));
    expect(html.indexOf("A private thread")).toBeGreaterThan(html.indexOf("Spec thread"));
  });

  it("shows each blocker with its status and names each removal by what it does", () => {
    const html = renderTask();
    expect(html).toContain("#9 </span>Pricing copy");
    expect(html).toContain("Todo");
    expect(html).toContain('aria-label="Remove blocker #9"');
    expect(html).toContain('aria-label="Stop blocking #12"');
    expect(html).toContain('aria-label="Unlink #21"');
    expect(html).toContain('aria-label="Unlink #30"');
  });

  it("shows a blocker's assignee as related tasks do", () => {
    const html = renderToStaticMarkup(
      <LinkedSection
        board="main"
        root={taskRoot}
        links={[]}
        relations={{ blockedBy: [{ ...blocker, assignee: "user:maya" }], blocking: [] }}
        canLink
      />,
    );
    expect(html).toContain('data-avatar-size="2xs"');
    expect(html).toContain(">maya</span>");
  });

  it("marks every row link for the arrow keys", () => {
    expect(renderTask().match(/data-linked-row=""/g)).toHaveLength(4);
  });

  it("shows a private blocker or blocked task as a row with its status, counted, never named", () => {
    const html = renderToStaticMarkup(
      <LinkedSection
        board="main"
        root={taskRoot}
        links={[]}
        relations={{
          blockedBy: [blocker],
          blocking: [],
          privateBlockedBy: [{ status: "in_progress" }],
          privateBlocking: [{ status: "todo" }],
        }}
        canLink
      />,
    );
    expect(html).toContain('Linked<span class="tabular-nums">3</span>');
    expect(html.match(/A private task/g)).toHaveLength(2);
    expect(html).toContain("In Progress");
    expect(html).toContain('aria-label="Blocking"');
    // Only the readable blocker is a link that can be opened or removed.
    expect(html.match(/data-linked-row=""/g)).toHaveLength(1);
    expect(html.match(/Remove blocker/g)).toHaveLength(2);
  });

  it("shows the rows but no add button or removals to a reader", () => {
    const html = renderTask(false);
    expect(html).toContain("Pricing copy");
    expect(html).not.toContain('aria-label="Add link…"');
    expect(html).not.toContain("Remove blocker");
  });
});
