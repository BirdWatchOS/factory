import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView } from "~/lib/board";
import { type Shell, ShellContext } from "~/shell/shell-context";

import type { FileView } from "./file-urls";
import type { FileRow } from "./queries";
import { TaskChatFiles, taskChatFiles } from "./task-files";

const { page } = vi.hoisted(() => ({
  page: {
    data: undefined as { files: unknown[]; next: string | null } | undefined,
    isError: false,
    refetch: () => Promise.resolve(),
  },
}));

vi.mock("@tanstack/react-query", () => ({ useQuery: () => page }));
vi.mock("~/features/chat/queries", () => ({
  useActorNames: () => new Map([["user:maya", "Maya Patel"]]),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode }>;
    children?: ReactNode;
  }) => cloneElement(render, {}, children ?? render.props.children),
}));

function file(id: string, over: Partial<FileView> = {}): FileView {
  return {
    id,
    name: `${id}.png`,
    type: "image/png",
    size: 2048,
    width: 64,
    height: 48,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: null,
    placeholder: null,
    preview: "ready",
    scan: "off",
    ...over,
  };
}

function row(f: FileView, n: number): FileRow {
  return {
    file: f,
    message: {
      id: String(n),
      root: "1",
      channel: null,
      author: { actor: "user:maya" },
      createdAt: n,
    },
  } as FileRow;
}

const root = (attachments?: FileView[]) =>
  ({ id: "1", deleted: false, attachments }) as unknown as MessageView;

beforeEach(() => {
  page.data = undefined;
  page.isError = false;
});

describe("a task's Shared in the chat", () => {
  it("leaves out the brief's files and shows a file two messages carry once", () => {
    const brief = file("brief");
    const shared = file("shared");
    const rows = [
      row(shared, 5),
      row(brief, 4),
      row(shared, 3),
      row(file("log", { name: "a.log", type: "text/plain" }), 2),
    ];
    const { files, shown, count } = taskChatFiles(rows, root([brief]), false);
    expect(files.map((r) => r.file.id)).toEqual(["shared", "log"]);
    expect(shown).toHaveLength(2);
    expect(count).toBe("2");
  });

  it("shows up to 5, and counts past a full page with a plus", () => {
    const rows = Array.from({ length: 100 }, (_, i) => row(file(`f${i}`), 100 - i));
    const { shown, count } = taskChatFiles(rows, root(), true);
    expect(shown).toHaveLength(5);
    expect(count).toBe("100+");
  });

  it("renders no file twice in the panel: brief files stay under the brief", () => {
    const brief = file("brief");
    page.data = { files: [row(file("chat"), 3), row(brief, 2), row(file("chat"), 1)], next: null };
    const html = renderToStaticMarkup(<TaskChatFiles board="main" root={root([brief])} />);
    expect(html.match(/chat\.png, 2 KB/g)).toHaveLength(1);
    expect(html).not.toContain("brief.png");
    expect(html).toContain("Shared in the chat");
    expect(html).toContain("· 1");
    // Fewer than 6: no Show all.
    expect(html).not.toContain("Show all");
  });

  it("past 5, offers the task's Files list without a number (it counts other rows)", () => {
    page.data = {
      files: Array.from({ length: 6 }, (_, i) => row(file(`f${i}`), 6 - i)),
      next: null,
    };
    const html = renderToStaticMarkup(
      <ShellContext value={{ openFiles: () => {} } as unknown as Shell}>
        <TaskChatFiles board="main" root={root()} />
      </ShellContext>,
    );
    expect(html).toContain("· 6");
    expect(html).toContain("Show all files on this task");
  });

  it("says so when the chat's files fail to load, with Try again", () => {
    page.isError = true;
    const html = renderToStaticMarkup(<TaskChatFiles board="main" root={root()} />);
    expect(html).toContain("Couldn&#x27;t load the chat&#x27;s files.");
    expect(html).toContain("Try again");
  });

  it("shows nothing while loading or when the chat has no files", () => {
    expect(renderToStaticMarkup(<TaskChatFiles board="main" root={root()} />)).toBe("");
    page.data = { files: [], next: null };
    expect(renderToStaticMarkup(<TaskChatFiles board="main" root={root()} />)).toBe("");
  });
});
