import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FileView } from "./file-urls";
import { FILE_ITEM, FILE_ITEM_MAIN, FILE_ITEM_THREAD } from "./file-row";
import { FilesList, focusLost, initialListFocus, openerTarget } from "./files-list";
import { rememberFilesOpener, resetFilesView, setFilesFilters } from "./files-list-store";
import type { FileRow } from "./queries";

const { list, shell } = vi.hoisted(() => ({
  list: {
    data: undefined as { pages: { files: unknown[]; next: string | null }[] } | undefined,
    isError: false,
    error: null as unknown,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    isPlaceholderData: false,
    fetchNextPage: () => Promise.resolve(),
    refetch: () => Promise.resolve(),
  },
  shell: { channel: "eng" as string | null, openFiles: () => {}, openFromFiles: () => {} },
}));

vi.mock("@tanstack/react-query", () => ({
  keepPreviousData: (data: unknown) => data,
  infiniteQueryOptions: (options: unknown) => options,
  useInfiniteQuery: () => list,
  useQuery: () => ({ data: [] }),
}));
// A server render reads a zustand store's first state; read the current one, as the browser does.
vi.mock("./files-list-store", async (original) => {
  const store = await original<typeof import("./files-list-store")>();
  const hook = <T,>(select: (state: ReturnType<typeof store.useFilesListView.getState>) => T) =>
    select(store.useFilesListView.getState());
  return { ...store, useFilesListView: Object.assign(hook, store.useFilesListView) };
});
vi.mock("@tanstack/react-pacer", () => ({ useDebouncedValue: (value: unknown) => [value] }));
vi.mock("~/shell/shell-context", () => ({ useShell: () => shell }));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:ada", principal: "user:ada" }),
  q: { mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({
  useActorNames: () => new Map([["user:maya", "Maya Patel"]]),
}));
vi.mock("~/lib/router", () => ({ useNavigate: () => () => {} }));
vi.mock("~/components/pickers/actor-combobox", () => ({
  ActorCombobox: ({ label }: { label: string }) => <button aria-label={label} type="button" />,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  // No provider: ListTooltipTrigger (components/list-tooltip.tsx) falls back to the trigger below.
  useSharedTooltip: () => null,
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

function row(f: FileView, n: number, channel: string | null = "eng"): FileRow {
  return {
    file: f,
    message: { id: String(n), root: "1", channel, author: { actor: "user:maya" }, createdAt: n },
  } as FileRow;
}

function show(rows: FileRow[], next: string | null = null) {
  list.data = { pages: [{ files: rows, next }] };
  list.hasNextPage = next !== null;
}

const render = (scope: Parameters<typeof FilesList>[0]["scope"] = { channel: "eng" }) =>
  renderToStaticMarkup(<FilesList board="main" onClose={() => {}} scope={scope} />);

beforeEach(() => {
  resetFilesView();
  list.data = undefined;
  list.isError = false;
  list.error = null;
  list.hasNextPage = false;
  list.isFetchingNextPage = false;
  list.isFetchNextPageError = false;
  list.isPlaceholderData = false;
  shell.channel = "eng";
});

/** A row as the DOM has it: its key, and its marked buttons. */
function fakeItem(key: string, thread: boolean) {
  const main = { name: `main ${key}` };
  const button = { name: `thread ${key}` };
  return {
    main,
    button,
    getAttribute: (name: string) => (name === FILE_ITEM ? key : null),
    querySelector: (selector: string) =>
      selector === `[${FILE_ITEM_THREAD}]`
        ? thread
          ? button
          : null
        : selector === `[${FILE_ITEM_MAIN}]`
          ? main
          : null,
  };
}

describe("the Files list", () => {
  it("lists rows with Open in thread and Download, and where in All", () => {
    show([
      row(file("a"), 3),
      row(file("doc", { name: "doc.pdf", type: "application/pdf" }), 2, null),
    ]);
    const html = render("all");
    expect(html).toContain('aria-label="Files"');
    expect(html).toContain('aria-label="Open image a.png, 2 KB, shared by Maya Patel in #eng"');
    expect(html).toContain('aria-label="Open doc.pdf, 2 KB, shared by Maya Patel in Tasks"');
    expect(html).toContain('aria-label="Open a.png in thread"');
    expect(html).toContain('aria-label="Download doc.pdf"');
    expect(html).toContain('href="/files/doc"');
  });

  it("leaves out where in one channel", () => {
    show([row(file("a"), 3)]);
    expect(render()).toContain('aria-label="Open image a.png, 2 KB, shared by Maya Patel"');
  });

  it("shows the Images filter as a grid of tiles, numbered in the gallery", () => {
    setFilesFilters({ kind: "image" });
    show([row(file("a"), 3), row(file("b"), 2)]);
    const html = render();
    expect(html).toContain('aria-label="Images"');
    expect(html).toContain('aria-label="Open image a.png, 1 of 2, shared by Maya Patel"');
    expect(html).toContain('aria-label="Open image b.png, 2 of 2, shared by Maya Patel"');
    expect(html).not.toContain("in thread");
  });

  it("says where files will show when there are none yet", () => {
    show([]);
    const html = render();
    expect(html).toContain("No files yet.");
    expect(html).toContain("Files shared in this channel show here.");
    expect(html).not.toContain("Clear filters");
  });

  it("offers Clear filters when the filters match nothing", () => {
    setFilesFilters({ q: "nothing" });
    show([]);
    const html = render();
    expect(html).toContain("No files match.");
    expect(html).toContain("Clear filters");
  });

  it("says so when the channel can't be read", () => {
    list.isError = true;
    list.error = new BoardError({ code: "channel_not_found", message: "No channel", status: 404 });
    expect(render({ channel: "vault" })).toContain(
      "You don&#x27;t have access to this channel, or it was removed.",
    );
  });

  it("offers This channel and All channels on a channel page only", () => {
    show([]);
    expect(render()).toContain("All channels");
    shell.channel = null;
    expect(render("all")).not.toContain("This channel");
  });

  it("keeps a place to load more while the server has more", () => {
    show([row(file("a"), 3)], "cursor");
    list.isFetchingNextPage = true;
    expect(render()).toContain('aria-label="Loading more files"');
  });

  it("tells a screen reader what the filters found, once they have loaded", () => {
    setFilesFilters({ kind: "pdf" });
    show([row(file("a"), 3)]);
    expect(render()).toContain('role="status">1 file</p>');
    show([row(file("a"), 3)], "cursor");
    expect(render()).toContain('role="status">1 or more files</p>');
    show([]);
    expect(render()).toContain('role="status">No files match.</p>');
  });

  it("marks the list busy and says nothing while the old rows show for new filters", () => {
    show([row(file("a"), 3)]);
    list.isPlaceholderData = true;
    const html = render();
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('role="status"></p>');
  });

  it("offers Try again when loading more fails", () => {
    show([row(file("a"), 3)], "cursor");
    list.isFetchNextPageError = true;
    const html = render();
    expect(html).toContain("Couldn&#x27;t load more files.");
    expect(html).toContain("Try again");
    expect(html).not.toContain('aria-label="Loading more files"');
    // While it tries again, the spinner shows instead.
    list.isFetchingNextPage = true;
    expect(render()).toContain('aria-label="Loading more files"');
  });

  it("keys each row, so Back can focus the one whose Open in thread was pressed", () => {
    rememberFilesOpener("a:3");
    show([row(file("a"), 3), row(file("b"), 2)]);
    const html = render();
    expect(html).toContain(`${FILE_ITEM}="a:3"`);
    expect(html).toContain(`${FILE_ITEM_THREAD}=""`);
    const rows = [fakeItem("b:2", true), fakeItem("a:3", true), fakeItem("c:1", false)];
    const root = { querySelectorAll: () => rows } as unknown as ParentNode;
    expect(openerTarget(root, "a:3")).toBe(rows[1]?.button);
    // Without its Open in thread button, the row's main part; a row that is gone: nothing.
    expect(openerTarget(root, "c:1")).toBe(rows[2]?.main);
    expect(openerTarget(root, "z:9")).toBeNull();
  });

  it("offers Back to the task in a task's list", () => {
    show([]);
    expect(render({ task: 12 })).toContain('aria-label="Back to task #12"');
  });
});

describe("focusLost", () => {
  const body = { isConnected: true } as Element as HTMLElement;
  it("is true when focus sits on the body or on a button that is gone", () => {
    expect(focusLost({ activeElement: body, body })).toBe(true);
    expect(focusLost({ activeElement: null, body })).toBe(true);
    expect(focusLost({ activeElement: { isConnected: false } as Element, body })).toBe(true);
  });

  it("is false when something on the page still has focus", () => {
    expect(focusLost({ activeElement: { isConnected: true } as Element, body })).toBe(false);
  });
});

describe("initialListFocus", () => {
  it("leaves Back from a thread to the row whose Open in thread was pressed", () => {
    for (const lost of [true, false]) {
      for (const touch of [true, false]) {
        expect(initialListFocus({ opened: "f1:m1", lost, touch })).toBe("opener");
      }
    }
  });

  it("moves lost focus to the name filter, or to the list on a touch screen", () => {
    expect(initialListFocus({ opened: null, lost: true, touch: false })).toBe("search");
    expect(initialListFocus({ opened: null, lost: true, touch: true })).toBe("list");
  });

  it("leaves focus alone when something still has it", () => {
    expect(initialListFocus({ opened: null, lost: false, touch: false })).toBeNull();
    expect(initialListFocus({ opened: null, lost: false, touch: true })).toBeNull();
  });
});
