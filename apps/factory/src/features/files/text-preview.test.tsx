import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { FileView } from "./file-urls";
import {
  BODY_PADDING_PX,
  bodyScrolls,
  fenced,
  fenceFor,
  hasFooter,
  headLines,
  LINE_PX,
  MAX_LINES,
  moreText,
  reservedHeight,
  reservedLines,
  TextAttachment,
} from "./text-preview";

vi.mock("~/components/copy-button", () => ({ CopyButton: () => null }));
vi.mock("~/components/message-text", () => ({
  MessageText: ({ text }: { text: string }) => <pre>{text}</pre>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: { lines: [`const line = "${"x".repeat(200)}";`], more: false },
    isError: false,
  }),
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

function textFile(name: string): FileView {
  return {
    id: "att_1",
    name,
    type: "text/plain",
    size: 240,
    width: null,
    height: null,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: 1,
    placeholder: null,
    preview: "ready",
    scan: "off",
  };
}

/** The card's body's opening tag: the element that scrolls, with its attributes. */
function bodyOf(name: string): string {
  const html = renderToStaticMarkup(<TextAttachment file={textFile(name)} />);
  const tag = html.match(/<div[^>]*class="[^"]*file-text-body[^"]*"[^>]*>/)?.[0];
  if (!tag) throw new Error("no body");
  return tag;
}

describe("the reserved body", () => {
  it("holds the stored line count, at most 12, and 12 when unknown", () => {
    expect(reservedLines(3)).toBe(3);
    expect(reservedLines(12)).toBe(12);
    expect(reservedLines(40)).toBe(12);
    expect(reservedLines(null)).toBe(12);
    expect(reservedLines(0)).toBe(1);
    expect(reservedHeight(3)).toBe(3 * LINE_PX + 2 * BODY_PADDING_PX);
    expect(reservedHeight(null)).toBe(12 * LINE_PX + 2 * BODY_PADDING_PX);
  });

  it("keeps a footer row only when the file may be longer than 12 lines", () => {
    expect(hasFooter(3)).toBe(false);
    expect(hasFooter(12)).toBe(true);
    expect(hasFooter(null)).toBe(true);
    // A file that wraps long lines can overflow with fewer than 12.
    expect(hasFooter(3, true)).toBe(true);
  });
});

describe("the fence", () => {
  it("is longer than any run of backticks in the text", () => {
    expect(fenceFor("plain")).toBe("```");
    expect(fenceFor("a ``` b")).toBe("````");
    expect(fenceFor("`````")).toBe("``````");
    expect(fenced(["const a = `x`;", "```"], "ts")).toBe("````ts\nconst a = `x`;\n```\n````");
  });
});

describe("headLines", () => {
  it("keeps a whole short file", () => {
    expect(headLines("one\ntwo\n", true)).toEqual({ lines: ["one", "two"], more: false });
    expect(headLines("a\r\nb", true)).toEqual({ lines: ["a", "b"], more: false });
  });

  it("drops the cut-off last line of a longer file", () => {
    expect(headLines("one\ntwo\nthr", false)).toEqual({ lines: ["one", "two"], more: true });
  });

  it("keeps at most 200 lines", () => {
    const text = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
    const head = headLines(text, true);
    expect(head.lines).toHaveLength(MAX_LINES);
    expect(head.more).toBe(true);
    expect(moreText(head.lines.length, 1_258_291)).toBe("Showing the first 200 lines of 1.2 MB");
  });
});

describe("the body as a scroll region", () => {
  it("scrolls sideways itself for code, and the keyboard can reach it", () => {
    const body = bodyOf("long.ts");
    expect(body).toMatch(/class="[^"]*overflow-x-auto/);
    expect(body).toContain('tabindex="0"');
    expect(body).toContain('role="region"');
    expect(body).toContain('aria-label="Lines of long.ts"');
  });

  it("never scrolls sideways for wrapped lines, so it is no tab stop collapsed", () => {
    const body = bodyOf("app.log");
    expect(body).toMatch(/class="[^"]*overflow-x-hidden/);
    expect(body).not.toContain("tabindex");
    expect(body).not.toContain("role=");
  });

  it("is a region whenever it can scroll", () => {
    expect(bodyScrolls(true, { tall: false, wide: false })).toBe(true);
    expect(bodyScrolls(false, { tall: false, wide: true })).toBe(true);
    expect(bodyScrolls(false, { tall: true, wide: false })).toBe(false);
  });
});
