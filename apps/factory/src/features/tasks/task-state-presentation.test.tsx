import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AssigneeChip, TaskStateGlyph } from "~/components/task-state";

vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:jonas", "Jonas Weber"],
      ["user:avery", "Avery Chen"],
    ]),
}));

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
    label,
  }: {
    render: ReactElement<Record<string, unknown> & { children?: ReactNode }>;
    children?: ReactNode;
    label: string;
  }) => cloneElement(render, { "data-tooltip": label }, children ?? render.props.children),
}));

describe("shared task status presentation", () => {
  it("renders the In Progress glyph with a filled right half inside a separate ring", () => {
    for (const size of ["size-3.5", "size-4"]) {
      const html = renderToStaticMarkup(
        <TaskStateGlyph state="in_progress" className={size} tooltip={false} />,
      );
      expect(html).toContain('cx="12" cy="12" r="10"');
      expect(html).toContain('d="M12 6a6 6 0 0 1 0 12Z" fill="currentColor" stroke="none"');
      expect(html).toContain("text-warning-foreground");
      expect(html).toContain(size);
    }
  });
  it("renders Todo with a primary ring and Done with a filled success check", () => {
    const ready = renderToStaticMarkup(<TaskStateGlyph state="todo" />);
    expect(ready).toContain("text-primary");
    expect(ready).not.toContain("text-success-foreground");
    const completed = renderToStaticMarkup(<TaskStateGlyph state="done" />);
    expect(completed).toContain("text-success-foreground");
    expect(completed).toContain("fill-current");
    expect(completed).toContain("[&amp;_path]:stroke-background");
  });
});

describe("shared task metadata", () => {
  it("keeps the agent identity in its avatar and full tooltip without a visible Agent tag", () => {
    const html = renderToStaticMarkup(<AssigneeChip actor="user:jonas+codex" />);
    expect(html).toContain('data-tooltip="codex via Jonas Weber"');
    expect(html).toContain("size-3.5");
    expect(html).toContain("[&amp;_svg]:size-2.5");
    expect(html).toContain('data-size="sm"');
    expect(html).toContain("rounded-[25%]");
    expect(html).not.toContain(">Agent<");
    expect(renderToStaticMarkup(<AssigneeChip actor="user:avery" />)).toContain("Avery Chen");
  });
});
