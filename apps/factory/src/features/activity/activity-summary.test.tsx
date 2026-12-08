import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ActivitySummary } from "./activity-summary";

const { query } = vi.hoisted(() => ({
  query: vi.fn(() => ({
    data: { counts: { blocked: 0, failed: 0 } } as
      | { counts: { blocked: number; failed: number } }
      | undefined,
  })),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: query }));
vi.mock("~/features/tasks/queries", () => ({ taskQueries: { open: () => ({}) } }));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    label,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode; "data-tooltip"?: string }>;
    label: string;
    children?: ReactNode;
  }) => cloneElement(render, { "data-tooltip": label }, children ?? render.props.children),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle", () => ({
  Toggle: ({
    pressed,
    onPressedChange,
    children,
    "data-tooltip": tooltip,
  }: {
    pressed: boolean;
    onPressedChange: (pressed: boolean) => void;
    children?: ReactNode;
    "data-tooltip"?: string;
  }) => (
    <button
      type="button"
      aria-pressed={pressed}
      data-tooltip={tooltip}
      onClick={() => onPressedChange(!pressed)}
    >
      {children}
    </button>
  ),
}));
vi.mock("~/components/task-state", () => ({ TaskStateGlyph: () => <span /> }));

beforeEach(() => {
  query.mockReturnValue({ data: { counts: { blocked: 0, failed: 0 } } });
});

describe("activity summary filters", () => {
  it("renders nothing without an active filter or open tasks needing attention", () => {
    expect(renderToStaticMarkup(<ActivitySummary board="main" onFilterChange={() => {}} />)).toBe(
      "",
    );
  });

  it("keeps the active zero-count filter visible so it can be cleared", () => {
    const html = renderToStaticMarkup(
      <ActivitySummary board="main" filter="blocked" onFilterChange={() => {}} />,
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="tabular-nums">0</span>');
    expect(html).toContain("needs attention");
    expect(html).toContain('data-tooltip="Show all activity"');
    expect(html).not.toContain("failed");
  });

  it("clears the filter when the pressed toggle is released", () => {
    const onFilterChange = vi.fn();
    const element = ActivitySummary({ board: "main", filter: "blocked", onFilterChange });
    const toggle = element!.props.children[0].props.render;
    toggle.props.onPressedChange(false);
    expect(onFilterChange).toHaveBeenCalledWith(undefined);
  });

  it("shows the active filter with count zero while data is loading", () => {
    query.mockReturnValue({ data: undefined });
    const html = renderToStaticMarkup(
      <ActivitySummary board="main" filter="blocked" onFilterChange={() => {}} />,
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="tabular-nums">0</span>');
    expect(html).toContain("needs attention");
  });
});
