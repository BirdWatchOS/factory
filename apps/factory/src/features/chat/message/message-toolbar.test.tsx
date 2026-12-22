import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MessageView } from "~/lib/board";

import { MessageToolbar } from "./message-toolbar";
import type { ToolbarPlace, ToolbarShape } from "./toolbar-place";

vi.mock("./timeline-actions", () => ({
  useTimelineActions: () => ({
    kind: "thread",
    canReact: () => false,
    reacted: () => false,
    react: () => {},
    linkTo: () => "/board/main?thread=21",
  }),
}));
vi.mock("./message-menu", () => ({ MessageMenu: () => null, QUICK_REACTIONS: [] }));
vi.mock("~/components/emoji-picker", () => ({ EmojiPicker: () => null }));
vi.mock("~/components/copy-button", () => ({ CopyButton: () => null }));
vi.mock("~/lib/router", () => ({ Link: () => null }));

const message = { id: "22", re: "21" } as MessageView;

function toolbarHtml(place?: ToolbarPlace, shape?: ToolbarShape): string {
  return renderToStaticMarkup(
    <MessageToolbar
      message={message}
      onPopupChange={() => {}}
      {...(place === undefined ? {} : { place })}
      {...(shape === undefined ? {} : { shape })}
    />,
  );
}

function toolbarClass(place?: ToolbarPlace): string[] {
  const html = toolbarHtml(place);
  return /role="toolbar"/.test(html)
    ? (/<div aria-label="Message actions" class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [])
    : [];
}

describe("the hover toolbar's place", () => {
  it("rises over the row above, clear of the row's own name line and text", () => {
    const classes = toolbarClass();
    expect(classes).toContain("bottom-[calc(100%-2px)]");
    expect(classes).toContain("end-2");
    // No top offset: a top one hangs its lower half over the row's first line.
    expect(classes.some((name) => /^-?top-/.test(name))).toBe(false);
  });

  it("rises over the gap above the row by a negative offset", () => {
    expect(toolbarHtml(-12)).toContain('style="top:-12px"');
    expect(toolbarClass(-12).some((name) => name.startsWith("bottom-"))).toBe(false);
  });

  it("sits inside the row, under the covered band, for the topmost row on screen", () => {
    const classes = toolbarClass(22);
    expect(classes.some((name) => /^-?top-|^bottom-/.test(name))).toBe(false);
    expect(toolbarHtml(22)).toContain('style="top:22px"');
  });

  it("moves to the row's end beside an opening post's name line, and says what it leaves out", () => {
    const html = toolbarHtml(-6, { end: 0, drop: 1 });
    expect(html).toContain('style="top:-6px;inset-inline-end:0"');
    // This viewer cannot react: no quick reactions to leave out.
    expect(html).toContain('data-reactions="0" data-reactions-left-out="0"');
    expect(toolbarHtml()).not.toContain("style=");
  });
});
