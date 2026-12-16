import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { TaskSummary } from "./queries";
import { TaskList } from "./task-list";
import type { TaskGroup } from "./task-list-model";

vi.mock("./task-row", () => ({
  TaskRow: ({ summary }: { summary: TaskSummary }) => <a data-task-row="">{summary.title}</a>,
}));

const groups: TaskGroup[] = [
  {
    key: "blocked",
    label: "Needs attention",
    entries: [{ root: { id: "1" }, title: "First task" } as TaskSummary],
  },
  {
    key: "ready",
    label: "Ready",
    entries: [{ root: { id: "2" }, title: "Second task" } as TaskSummary],
  },
];

function list(shown = groups) {
  return renderToStaticMarkup(
    <TaskList groups={shown} selectedId={null} fetching={false} empty="Empty" />,
  );
}

describe("task list groups", () => {
  it("keeps labelled sections and list items inside one clipped card", () => {
    const html = list();
    const labelled = [...html.matchAll(/<section aria-labelledby="([^"]+)"/g)];
    expect(labelled).toHaveLength(2);
    for (const match of labelled) expect(html).toContain(`id="${match[1]}"`);
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html.match(/rounded-\[10px\] border border-border bg-card/g)).toHaveLength(1);
    expect(html).toContain("overflow-clip");
    expect(html).not.toContain("overflow-hidden");
    expect(html).toContain("sticky top-[var(--workspace-titlebar-scroll-fade-height)] z-10 h-7");
    expect(html).toContain("text-xs font-semibold leading-4 text-muted-foreground");
  });

  it("uses the same list for an ungrouped state without adding a heading", () => {
    const html = list([{ ...groups[0]!, label: "" }]);
    expect(html).toContain('aria-label="Tasks"');
    expect(html).not.toContain("<h2");
    expect(html).toContain("First task");
    expect(html).toContain("rounded-[10px] border border-border bg-card");
  });
});
