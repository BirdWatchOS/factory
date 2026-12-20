import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FileView } from "./file-urls";
import {
  BLOCK_LINES,
  cutNote,
  FULL_TEXT_BYTES,
  fullTextLines,
  HIGHLIGHT_BYTES,
  lineBlocks,
  lineCount,
  readsWholeFile,
  TextView,
  viewLanguage,
  widestLine,
  wrapsByDefault,
} from "./text-view";

const loaded: { data: { lines: string[]; text: string; widest: number } | undefined } = {
  data: undefined,
};

/** The loaded text the view shows. */
function textOf(lines: string[]) {
  return { lines, text: lines.join("\n"), widest: widestLine(lines) };
}

vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    queryKey[0] === "file-text"
      ? { data: loaded.data, isError: false }
      : { data: undefined, isError: false },
}));
vi.mock("~/components/copy-button", () => ({
  CopyButton: ({ label }: { label: string }) => <button aria-label={label} type="button" />,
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

function file(name: string, over: Partial<FileView> = {}): FileView {
  return {
    id: "att_aaaaaaaaaaaaaaaa",
    name,
    type: "text/plain",
    size: 2048,
    width: null,
    height: null,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: 12,
    placeholder: null,
    preview: "none",
    scan: "off",
    ...over,
  };
}

describe("the lines", () => {
  it("numbers every line of a whole file, without an empty last line", () => {
    expect(fullTextLines("a\nb\r\nc\n", true)).toEqual(["a", "b", "c"]);
    expect(fullTextLines("\uFEFFa\n\nb", true)).toEqual(["a", "", "b"]);
    expect(fullTextLines("", true)).toEqual([""]);
  });

  it("drops the part line at the cut of a file longer than what was read", () => {
    expect(fullTextLines("one\ntwo\nthr", false)).toEqual(["one", "two"]);
    // One very long line keeps what was read.
    expect(fullTextLines("abc", false)).toEqual(["abc"]);
  });

  it("shows line numbers from 1, in blocks of 200", () => {
    loaded.data = textOf(["first", "", "third"]);
    const html = renderToStaticMarkup(<TextView file={file("app.log")} />);
    expect(html.match(/data-line-number="\d+"/g)).toEqual([
      'data-line-number="1"',
      'data-line-number="2"',
      'data-line-number="3"',
    ]);
    expect(html).toContain("3 lines");
    expect(lineBlocks(450)).toEqual([
      [0, 200],
      [200, 400],
      [400, 450],
    ]);
    expect(lineBlocks(0)).toEqual([]);
    expect(BLOCK_LINES).toBe(200);
    expect(lineCount(1)).toBe("1 line");
    expect(lineCount(1204)).toBe("1,204 lines");
  });

  it("keeps only the blocks near the screen in the page, the rest as boxes of their height", () => {
    // With an observer, only the first block holds its lines until the others come near.
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    loaded.data = textOf(Array.from({ length: 450 }, (_, index) => `line ${index + 1}`));
    const html = renderToStaticMarkup(<TextView file={file("app.log")} />);
    expect(html.match(/data-line-number="/g)).toHaveLength(200);
    expect(html).toContain('data-line-number="200"');
    expect(html).not.toContain('data-line-number="201"');
    expect(html).toContain("--block-h:4000px");
    expect(html).toContain("--block-h:1000px");
    expect(html).toContain("450 lines");
  });

  it("measures the widest line, a tab as 8 columns, so the width doesn't change as blocks fill", () => {
    expect(widestLine(["ab", "abcd", ""])).toBe(4);
    expect(widestLine(["\tx"])).toBe(9);
    expect(widestLine([])).toBe(0);
    loaded.data = textOf(["x".repeat(120)]);
    const html = renderToStaticMarkup(<TextView file={file("index.ts")} />);
    expect(html).toContain("--text-w:calc(121ch + 2.25rem)");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("wrapping", () => {
  it("wraps logs and plain text at first, not code", () => {
    expect(wrapsByDefault({ name: "app.log" })).toBe(true);
    expect(wrapsByDefault({ name: "notes.txt" })).toBe(true);
    expect(wrapsByDefault({ name: "LICENSE" })).toBe(true);
    expect(wrapsByDefault({ name: "index.ts" })).toBe(false);
    expect(wrapsByDefault({ name: "Dockerfile" })).toBe(false);
    expect(wrapsByDefault({ name: "data.json" })).toBe(false);
  });

  it("starts with the Wrap switch on for a log and off for code", () => {
    loaded.data = textOf(["x"]);
    const log = renderToStaticMarkup(<TextView file={file("app.log")} />);
    expect(log).toContain('aria-pressed="true"');
    expect(log).toContain('data-wrap=""');
    const code = renderToStaticMarkup(
      <TextView file={file("index.ts", { type: "text/x-typescript" })} />,
    );
    expect(code).toContain('aria-pressed="false"');
    expect(code).not.toContain('data-wrap=""');
    // The rows read Wrap from the scroller through CSS, so switching it renders no row again.
    expect(code).toContain("group-data-[wrap]/text:whitespace-pre-wrap");
  });
});

describe("the 5 MB cut", () => {
  it("reads a file up to 5 MB whole and says nothing", () => {
    expect(FULL_TEXT_BYTES).toBe(5 * 1024 * 1024);
    expect(readsWholeFile(FULL_TEXT_BYTES)).toBe(true);
    expect(cutNote(FULL_TEXT_BYTES)).toBeNull();
  });

  it("reads only the first 5 MB of a larger file and says so", () => {
    expect(readsWholeFile(FULL_TEXT_BYTES + 1)).toBe(false);
    expect(cutNote(12 * 1024 * 1024)).toBe("Showing the first 5 MB of 12 MB.");
    loaded.data = textOf(["x"]);
    const html = renderToStaticMarkup(
      <TextView file={file("big.log", { size: 12 * 1024 * 1024 })} />,
    );
    expect(html).toContain("Showing the first 5 MB of 12 MB.");
    expect(html).toContain('href="/api/files/att_aaaaaaaaaaaaaaaa?download=1"');
  });

  it("highlights files up to 64 KB only", () => {
    expect(HIGHLIGHT_BYTES).toBe(64 * 1024);
    expect(viewLanguage(file("index.ts", { size: HIGHLIGHT_BYTES }))).toBe("ts");
    expect(viewLanguage(file("index.ts", { size: HIGHLIGHT_BYTES + 1 }))).toBe("");
    expect(viewLanguage(file("notes.txt"))).toBe("");
  });
});
