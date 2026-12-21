import { CircleIcon } from "lucide-react";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TaskActionBar, TaskStateMenu, TaskOverflowMenu } from "./task-action-buttons";
import { useTaskActions } from "./task-actions";
import type { MessageView } from "~/lib/board";
import type { TaskAction, TaskActions } from "./task-actions";

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MenuPopup: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
  MenuTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  MenuItem: ({ children, variant }: { children: ReactNode; variant?: string }) => (
    <div role="menuitem" data-variant={variant}>
      {children}
    </div>
  ),
  MenuSeparator: () => <hr />,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
}));
vi.mock("./task-actions", () => ({ useTaskActions: vi.fn() }));

function action(id: TaskAction["id"], label: string): TaskAction {
  return { id, label, destructive: true, hint: label, icon: CircleIcon, run: vi.fn(), asks: true };
}

describe("task overflow actions", () => {
  function openActions(withCancel = true) {
    const complete = { ...action("complete", "Mark done"), destructive: false };
    const cancel = action("cancel", "Cancel task");
    return {
      primary: null,
      secondary: null,
      more: [complete],
      destructive: withCancel ? [cancel] : [],
      all: withCancel ? [complete, cancel] : [complete],
      canAnswer: false,
      pending: false,
    } as unknown as TaskActions;
  }

  it("shows Mark done once as a button and keeps Cancel in overflow", () => {
    const html = renderToStaticMarkup(<TaskActionBar actions={openActions()} />);
    expect(html).toContain("Mark done</button>");
    expect(html).not.toContain("Mark done</div>");
    expect(html.match(/role="menuitem"/g)).toHaveLength(1);
    expect(html).toContain("Cancel task</div>");
  });

  it("omits overflow when every action is already visible", () => {
    const html = renderToStaticMarkup(<TaskActionBar actions={openActions(false)} />);
    expect(html).toContain("Mark done</button>");
    expect(html).not.toContain("More task actions");
    expect(html).not.toContain('role="menu"');
  });

  it("also skips visible buttons in the panel header's separate overflow menu", () => {
    const actions = openActions();
    vi.mocked(useTaskActions).mockReturnValue(actions);
    const html = renderToStaticMarkup(
      <>
        <TaskActionBar actions={actions} showOverflow={false} />
        <TaskOverflowMenu
          root={{} as MessageView}
          rights={{ post: true, label: false, manage: false }}
          withActionBar
        />
      </>,
    );
    expect(html.match(/Mark done/g)).toHaveLength(1);
    expect(html).toContain("Mark done</button>");
    expect(html).toContain("Cancel task</div>");
  });

  it("preserves actions in the standalone header and state menus", () => {
    const actions = openActions();
    vi.mocked(useTaskActions).mockReturnValue(actions);
    for (const element of [
      <TaskOverflowMenu
        key="header"
        root={{} as MessageView}
        rights={{ post: true, label: false, manage: false }}
      />,
      <TaskStateMenu key="state" actions={actions} state="todo" />,
    ]) {
      const html = renderToStaticMarkup(element);
      expect(html).toContain("Mark done</div>");
      expect(html).toContain("Cancel task</div>");
    }
  });
});
