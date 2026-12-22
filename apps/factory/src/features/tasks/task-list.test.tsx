import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { TaskSummary } from "./queries";
import { TaskList } from "./task-list";
import type { TaskListGroup } from "./task-list-model";

const { pages, fetchFails } = vi.hoisted(() => ({
  pages: [] as Record<string, unknown>[],
  fetchFails: { current: false },
}));

vi.mock("@tanstack/react-query", () => ({
  keepPreviousData: "keep",
  useQueryClient: () => ({}),
  useQuery: (options: { queryKey: unknown[] }) => {
    const args = options.queryKey[2] as Record<string, unknown>;
    pages.push(args);
    const id = String(args.status);
    return {
      isPending: false,
      // A fetch again that failed (offline) keeps the data it had.
      isError: fetchFails.current,
      error: fetchFails.current ? new Error("Failed to fetch") : null,
      isPlaceholderData: false,
      data: {
        tasks: [{ root: { id: `${id}-1` }, title: `A ${id} task` } as unknown as TaskSummary],
        next: id === "todo" ? "cursor-2" : null,
      },
    };
  },
}));
vi.mock("./selection/selection-bar", () => ({ SelectionBar: () => null }));
vi.mock("~/data/queries", () => ({ useMe: () => ({ actor: "user:ana", principal: "user:ana" }) }));
vi.mock("./task-row", () => ({
  TaskRow: ({ summary }: { summary: TaskSummary }) => <a data-task-row="">{summary.title}</a>,
}));

const groups: TaskListGroup[] = [
  { kind: "status", key: "in_review", label: "In Review", count: 1, collapsedAtFirst: false },
  { kind: "status", key: "todo", label: "Todo", count: 60, collapsedAtFirst: false },
  { kind: "status", key: "done", label: "Done", count: 7, collapsedAtFirst: true },
];

function list(search: { view: "all"; q?: string } = { view: "all" }) {
  pages.length = 0;
  return renderToStaticMarkup(
    <TaskList
      board="main"
      fetching={false}
      groups={groups}
      onNewTask={() => {}}
      search={search}
      selectedId={null}
    />,
  );
}

describe("task list groups", () => {
  it("keeps labelled sections inside one clipped card, with counts and a + per group", () => {
    const html = list();
    const labelled = [...html.matchAll(/<section aria-labelledby="([^"]+)"/g)];
    expect(labelled).toHaveLength(3);
    for (const match of labelled) expect(html).toContain(`id="${match[1]}"`);
    expect(html.match(/rounded-\[10px\] border border-border bg-card/g)).toHaveLength(1);
    expect(html).toContain("overflow-clip");
    expect(html).toContain('aria-label="New task in In Review"');
    expect(html).toContain('aria-label="New task in Todo"');
    expect(html).toContain(">60<");
  });

  it("loads each open group on its own, 50 at a time, and leaves a collapsed group unloaded", () => {
    const html = list();
    expect(pages.map((args) => args.status)).toEqual(["in_review", "todo"]);
    expect(pages.every((args) => args.limit === 50)).toBe(true);
    expect(html).toContain("A todo task");
    expect(html).not.toContain("A done task");
    expect(html).toMatch(/aria-expanded="false"[^>]*>.*?Done/);
  });

  it("offers the next page only where the server has more", () => {
    const html = list();
    expect(html.match(/Show 50 more/g)).toHaveLength(1);
  });

  it("opens a collapsed group that has Find results, so the match shows", () => {
    const html = list({ view: "all", q: "deploy" });
    expect(pages.map((args) => args.status)).toEqual(["in_review", "todo", "done"]);
    expect(html).toContain("A done task");
    expect(html).not.toContain('aria-expanded="false"');
  });

  it("keeps the rows it has when a fetch again fails, as when offline", () => {
    fetchFails.current = true;
    try {
      const html = list();
      expect(html).toContain("A todo task");
      expect(html).not.toContain("could not load");
    } finally {
      fetchFails.current = false;
    }
  });
});
