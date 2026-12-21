import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView } from "~/lib/board";

import { ThreadHeader } from "./thread-header";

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
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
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

vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:viewer", principal: "user:viewer" }),
}));
vi.mock("~/features/chat/mutations", () => ({
  useEditMutation: () => ({}),
  useRemoveMutation: () => ({}),
}));
vi.mock("~/components/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("~/components/copy-button", () => ({ CopyButton: () => <button>Copy link</button> }));
vi.mock("~/components/message-text", () => ({ appOrigin: () => "http://localhost:3000" }));
vi.mock("~/features/tasks/mutations", () => ({ useRenameTask: () => vi.fn() }));
vi.mock("~/features/tasks/task-header-controls", () => ({
  TaskHeaderControls: ({ canEdit }: { canEdit: boolean }) => (
    <div data-task-controls={canEdit}>Task controls</div>
  ),
  TaskMoreMenu: ({
    onEditTitle,
    finalFocus,
    canDelete,
  }: {
    onEditTitle?: () => void;
    finalFocus?: unknown;
    canDelete: boolean;
  }) => (
    <button
      data-can-delete={canDelete}
      data-edit-title={!!onEditTitle}
      data-final-focus={typeof finalFocus === "function"}
    >
      Task actions
    </button>
  ),
}));
vi.mock("~/lib/router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/channel">{children}</a>,
}));

const props = {
  board: "main",
  channel: null,
  root: "21",
  title: "Move the channel timeline to Legend List",
  headingId: "panel-heading",
  onClose: () => {},
};

function taskHeader(actor: string, principal = actor, deleted = false, canEdit = true) {
  const message = { task: {}, author: { actor, principal }, deleted } as MessageView;
  return renderToStaticMarkup(
    <ThreadHeader
      {...props}
      message={message}
      rights={{ post: true, react: true, label: true, manage: false }}
      task={{ root: message, canEdit }}
    />,
  );
}

describe("panel headers", () => {
  it("puts the task's controls under its title", () => {
    expect(taskHeader("user:other")).toContain('data-task-controls="true"');
    expect(taskHeader("user:other", "user:other", false, false)).toContain(
      'data-task-controls="false"',
    );
  });
  it("shows a noneditable task title and muted number while retaining actions and heading semantics", () => {
    const html = renderToStaticMarkup(
      <ThreadHeader
        {...props}
        message={
          { task: {}, author: { actor: "user:other", principal: "user:other" } } as MessageView
        }
        task={{
          root: { author: { actor: "user:other", principal: "user:other" } } as MessageView,
          canEdit: false,
        }}
      />,
    );
    expect(html).toContain('id="panel-heading"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain(`${props.title}</h2>`);
    const heading = /<h2[^>]*>/.exec(html)![0];
    expect(heading).toContain("[overflow-wrap:anywhere]");
    expect(heading).not.toContain("truncate");
    expect(heading).toContain("line-clamp-2");
    expect(heading).toContain("text-base");
    expect(heading).toContain("leading-snug");
    expect(html).toContain(">#21</span>");
    expect(html).not.toContain("cursor-text");
    expect(html).not.toContain("Task #21");
    expect(html).toContain("Task actions");
    expect(html).toContain("Copy link");
    expect(html).toContain('aria-label="Close task"');
    expect(html).not.toContain('aria-label="Thread actions"');
  });

  it.each([
    ["user:viewer", "user:viewer"],
    ["user:other", "user:other"],
  ])("lets anyone who may post rename a task, here %s", (actor, principal) => {
    const html = taskHeader(actor, principal);
    expect(html).toMatch(/<h2[^>]*class="[^"]*cursor-text/);
    expect(html).toContain('data-edit-title="true"');
    expect(html).toContain('data-final-focus="true"');
    expect(html).not.toContain('aria-label="Thread actions"');
  });

  it("keeps a deleted task's title, or one you may not post in, noneditable", () => {
    for (const html of [
      taskHeader("user:viewer", "user:viewer", true),
      taskHeader("user:viewer", "user:viewer", false, false),
    ]) {
      expect(html).not.toContain("cursor-text");
      expect(html).toContain('data-edit-title="false"');
    }
  });

  it("offers Delete task to its author or a manager only", () => {
    expect(taskHeader("user:viewer")).toContain('data-can-delete="true"');
    expect(taskHeader("user:viewer+codex", "user:viewer")).toContain('data-can-delete="true"');
    expect(taskHeader("user:other")).toContain('data-can-delete="false"');
  });

  it("retains the actions menu for an editable plain thread", () => {
    const html = renderToStaticMarkup(
      <ThreadHeader
        {...props}
        message={{ author: { actor: "user:viewer", principal: "user:viewer" } } as MessageView}
      />,
    );
    expect(html).toContain("cursor-text");
    expect(html).toContain('aria-label="Thread actions"');
    expect(html).not.toContain("Task actions");
  });

  it("retains the thread's channel link under its title", () => {
    const html = renderToStaticMarkup(<ThreadHeader {...props} channel="eng" />);
    expect(html).toContain('href="/channel">#eng</a>');
    expect(html).not.toContain(">#21</span>");
  });

  it("enables the full-title tooltip only when two lines are clipped and remeasures on resize", () => {
    renderToStaticMarkup(<ThreadHeader {...props} />);
    const effect = measurements.effects.find(({ deps }) => deps?.[0] === props.title)!;
    const node = { scrollHeight: 60, clientHeight: 40 };
    effect.ref!.current = node;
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
    expect(observe).toHaveBeenCalledWith(node);
    node.clientHeight = 60;
    resize();
    expect(effect.setState).toHaveBeenLastCalledWith(false);
    if (typeof cleanup === "function") cleanup();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
