import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  AssigneeChip,
  LeaseChip,
  LeaseText,
  TaskStateChip,
  TaskStateGlyph,
} from "~/components/task-state";

const { now } = vi.hoisted(() => ({ now: Date.UTC(2026, 11, 8, 13, 12) }));

vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:jonas", "Jonas Weber"],
      ["user:avery", "Avery Chen"],
    ]),
}));

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond", () => ({
  useNowSecond: () => now,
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
  it("renders the claimed glyph with a filled right half inside a separate ring", () => {
    for (const size of ["size-3.5", "size-4"]) {
      const html = renderToStaticMarkup(
        <TaskStateGlyph state="claimed" className={size} tooltip={false} />,
      );
      expect(html).toContain('cx="12" cy="12" r="10"');
      expect(html).toContain('d="M12 6a6 6 0 0 1 0 12Z" fill="currentColor" stroke="none"');
      expect(html).toContain("text-warning-foreground");
      expect(html).toContain(size);
    }
  });
  it("renders Ready with a primary ring and Completed with a filled success check", () => {
    for (const Component of [TaskStateGlyph, TaskStateChip]) {
      const ready = renderToStaticMarkup(<Component state="ready" />);
      expect(ready).toContain("text-primary");
      expect(ready).not.toContain("text-success-foreground");
      const completed = renderToStaticMarkup(<Component state="completed" />);
      expect(completed).toContain("text-success-foreground");
      expect(completed).toContain("fill-current");
      expect(completed).toContain("[&amp;_path]:stroke-background");
    }
  });
});

describe("shared task metadata", () => {
  it("uses a neutral chip with a small colored status icon", () => {
    const html = renderToStaticMarkup(<TaskStateChip state="ready" />);
    expect(html).toContain("bg-secondary");
    expect(html).toContain("size-3 opacity-100 text-primary");
    expect(html).not.toContain("bg-transparent");
    expect(html).not.toContain("border-border");
    expect(renderToStaticMarkup(<TaskStateChip state="blocked" />)).toContain("bg-destructive/8");
  });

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

describe("lease chip", () => {
  it.each([0, 1, 599, 600, 899, 3300])("warns only below ten minutes (%i seconds)", (seconds) => {
    const html = renderToStaticMarkup(<LeaseChip until={now + seconds * 1000} />);
    expect(html.includes("text-warning-foreground")).toBe(seconds > 0 && seconds < 600);
    expect(html.includes("text-destructive-foreground")).toBe(seconds === 0);
    if (seconds === 0) expect(html).toContain("Expired");
  });

  it("shows compact time, renewal guidance and a spoken duration", () => {
    const until = now + 3300_000;
    const html = renderToStaticMarkup(<LeaseChip actor="user:jonas+codex" until={until} />);
    expect(html).toContain(
      'data-tooltip="Claim expires in 55 minutes. The agent must renew it or the task returns to Ready."',
    );
    expect(html).toContain('aria-hidden="true">55m left</span>');
    expect(html).toContain('class="sr-only">Claim expires in 55 minutes</span>');
    expect(html).toContain("bg-secondary");
  });

  it("stays neutral about who renews when the holder is not given", () => {
    const html = renderToStaticMarkup(<LeaseChip until={now + 3300_000} />);
    expect(html).toContain(
      'data-tooltip="Claim expires in 55 minutes. It must be renewed or the task returns to Ready."',
    );
  });

  it("explains the return to Ready after expiry", () => {
    const html = renderToStaticMarkup(<LeaseChip until={now - 60_000} />);
    expect(html).toContain('data-tooltip="Claim expired. The task returns to Ready."');
    expect(html).toContain('aria-hidden="true">Expired</span>');
  });
});

describe("panel lease text", () => {
  it("labels the compact duration and preserves the spoken duration", () => {
    const html = renderToStaticMarkup(<LeaseText until={now + 3540_000} />);
    expect(html).toContain('aria-hidden="true">59m left</span>');
    expect(html).not.toContain("<svg");
    expect(html).toContain('class="sr-only">Claim expires in 59 minutes</span>');
  });
  it("keeps warning and expired tones", () => {
    expect(renderToStaticMarkup(<LeaseText until={now + 599_000} />)).toContain(
      "text-warning-foreground",
    );
    const expired = renderToStaticMarkup(<LeaseText until={now} />);
    expect(expired).toContain("Claim expired");
    expect(expired).toContain("text-destructive-foreground");
  });
  it("uses a person's pronoun in a human claim tooltip", () => {
    const html = renderToStaticMarkup(<LeaseChip actor="user:jonas" until={now + 3540_000} />);
    expect(html).toContain(
      "Claim expires in 59 minutes. They must renew it or the task returns to Ready.",
    );
  });
  it.each(["claimed", "blocked", "failed"] as const)("uses the theme's %s tone", (state) => {
    const html = renderToStaticMarkup(<TaskStateGlyph state={state} />);
    expect(html).toContain(
      state === "claimed" ? "text-warning-foreground" : "text-destructive-foreground",
    );
  });
});

describe("plain row lease", () => {
  it.each([0, 599, 600, 3300])(
    "preserves expiry semantics without a badge (%i seconds)",
    (seconds) => {
      const html = renderToStaticMarkup(
        <LeaseChip actor="user:jonas+codex" until={now + seconds * 1000} variant="text" />,
      );
      expect(html).toContain("text-xs leading-4");
      expect(html).toContain("tabular-nums");
      expect(html).toContain("size-3");
      expect(html).not.toContain('data-slot="chip"');
      expect(html).not.toContain("bg-chip");
      expect(html.includes("text-warning-foreground")).toBe(seconds > 0 && seconds < 600);
      expect(html.includes("text-destructive-foreground")).toBe(seconds === 0);
      if (seconds === 3300) {
        expect(html).toContain("55m left");
        expect(html).toContain(
          "Claim expires in 55 minutes. The agent must renew it or the task returns to Ready.",
        );
        expect(html).toContain('class="sr-only">Claim expires in 55 minutes</span>');
      }
      if (seconds === 0) {
        expect(html).toContain('aria-hidden="true">Expired</span>');
        expect(html).toContain("Claim expired. The task returns to Ready.");
      }
    },
  );
});

describe("task-specific lease wording", () => {
  it.each([LeaseChip, LeaseText])(
    "opts into short or long wording while retaining one spoken expiry",
    (Component) => {
      for (const [length, visible] of [
        ["short", "55m"],
        ["long", "Claim expires in 55m"],
      ] as const) {
        const html = renderToStaticMarkup(<Component until={now + 3300_000} length={length} />);
        expect(html).toContain(`aria-hidden="true">${visible}</span>`);
        expect(html.match(/class="sr-only">Claim expires in 55 minutes<\/span>/g)).toHaveLength(1);
        expect(html).not.toContain("55m left");
      }
      expect(renderToStaticMarkup(<Component until={now + 3300_000} />)).toContain("55m left");
    },
  );
  it.each(["short", "long"] as const)(
    "retains the timer, renewal tooltip and urgency for %s wording",
    (length) => {
      const html = renderToStaticMarkup(
        <LeaseChip
          actor="user:jonas+codex"
          until={now + 3300_000}
          variant="text"
          length={length}
        />,
      );
      expect(html).toContain("lucide-timer");
      expect(html).toContain(
        'data-tooltip="Claim expires in 55 minutes. The agent must renew it or the task returns to Ready."',
      );
      expect(
        renderToStaticMarkup(<LeaseChip until={now + 599_000} variant="text" length={length} />),
      ).toContain("text-warning-foreground");
      expect(
        renderToStaticMarkup(<LeaseChip until={now} variant="text" length={length} />),
      ).toContain("text-destructive-foreground");
    },
  );
});
