import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MessageView } from "~/lib/board";

import { MessageToolbar, TOOLBAR_PLACE_CLASS } from "./message-toolbar";
import type { ToolbarPlace } from "./toolbar-place";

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

function toolbarHtml(place?: ToolbarPlace): string {
  return renderToStaticMarkup(
    <MessageToolbar
      message={message}
      onPopupChange={() => {}}
      {...(place === undefined ? {} : { place })}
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

  it("stays on the list's top padding for the first row, with no row above", () => {
    const classes = toolbarClass("top");
    expect(classes).toContain(TOOLBAR_PLACE_CLASS.top);
    expect(classes.some((name) => name.startsWith("bottom-"))).toBe(false);
  });

  it("sits inside the row, under the covered band, for the topmost row on screen", () => {
    const classes = toolbarClass(22);
    expect(classes.some((name) => /^-?top-|^bottom-/.test(name))).toBe(false);
    expect(toolbarHtml(22)).toContain('style="top:22px"');
  });
});
