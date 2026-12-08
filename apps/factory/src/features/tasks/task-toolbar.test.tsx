import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TaskToolbar } from "./task-toolbar";
import type { TasksSearch } from "./task-list-model";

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
      search={search}
      onChange={() => {}}
      counts={{ open: 5, mine: 2 }}
      actors={[]}
      fetching={false}
      resultCount={5}
    />,
  );
}

describe("task toolbar labels", () => {
  it.each([
    [undefined, "Sorted by oldest first"],
    ["newest", "Sorted by newest first"],
    ["updated", "Sorted by recent activity"],
    ["lease", "Sorted by lease ending soonest"],
  ] as const)("names the current %s order in the tooltip and accessible label", (sort, label) => {
    const html = toolbar(sort ? { sort } : {});
    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain(`data-tooltip="${label}"`);
  });

  it("explains the existing filter choices while keeping its label and count", () => {
    const html = toolbar({ state: "ready", owner: "user:avery" });
    expect(html).toContain('data-tooltip="Filter by state, assignee, owner or claim holder"');
    expect(html).toContain(">Filter</span>");
    expect(html).toMatch(/>2<\/span>/);
  });
});
