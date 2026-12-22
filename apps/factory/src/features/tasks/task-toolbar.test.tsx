import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { chipAfterClear, TaskToolbar } from "./task-toolbar";
import type { TasksSearch } from "./task-list-model";

vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
    label,
  }: {
    render: ReactElement<{ children?: ReactNode; "data-tooltip"?: string }>;
    children?: ReactNode;
    label: string;
  }) => cloneElement(render, { "data-tooltip": label }, children ?? render.props.children),
}));

function toolbar(search: TasksSearch = {}) {
  return renderToStaticMarkup(
    <TaskToolbar
      actors={[{ actor: "user:avery", name: "Avery", kind: "person" }]}
      board="main"
      counts={{ active: 12, backlog: 4, all: 23 }}
      fetching={false}
      onChange={() => {}}
      resultCount={12}
      search={search}
    />,
  );
}

describe("task toolbar", () => {
  it("shows the views with their counts and the Assigned to me toggle", () => {
    const html = toolbar();
    expect(html).toContain("Active");
    expect(html).toContain("Backlog");
    expect(html).toContain(">12<");
    expect(html).toContain(">23<");
    expect(html).toContain('aria-label="Assigned to me"');
    expect(html).not.toMatch(/claim|lease|Mine/i);
  });

  it("names the grouping and sort in the Display tooltip", () => {
    expect(toolbar()).toContain('data-tooltip="Display: grouped by status, sorted by updated"');
    expect(toolbar({ sort: "priority", group: "priority" })).toContain(
      'data-tooltip="Display: grouped by priority, sorted by priority"',
    );
  });

  it("counts the filters in use and shows each as a chip you can clear", () => {
    const html = toolbar({
      status: ["todo", "in_review"],
      priority: ["urgent"],
      creator: "user:avery",
      blocked: true,
    });
    expect(html).toContain(">Filter</span>");
    expect(html).toMatch(/>4<\/span>/);
    expect(html).toContain("Status: Todo, In Review");
    expect(html).toContain("Priority: Urgent");
    expect(html).toContain("Creator: Avery");
    expect(html).toContain('aria-label="Clear Blocked"');
  });

  it("words the assignee filter for me and nobody", () => {
    expect(toolbar({ assignee: "me" })).toContain("Assignee: Me");
    expect(toolbar({ assignee: "none" })).toContain("Assignee: No assignee");
  });

  it("marks each chip and the Filter button, so focus can go on after a chip is cleared", () => {
    const html = toolbar({ status: ["todo"], blocked: true });
    expect(html).toContain('data-filter-chip="status"');
    expect(html).toContain('data-filter-chip="blocked"');
    expect(html).toContain("data-filter-trigger");
  });

  it("moves focus to the next chip, else the one before, else the Filter button", () => {
    const keys = ["status", "priority", "blocked"];
    expect(chipAfterClear(keys, 0)).toBe("priority");
    expect(chipAfterClear(keys, 1)).toBe("blocked");
    expect(chipAfterClear(keys, 2)).toBe("priority");
    expect(chipAfterClear(["blocked"], 0)).toBeNull();
  });
});
