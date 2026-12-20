import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PanelScrollPill } from "./panel-scroll-pill";

const scroller = vi.hoisted(() => ({ end: false, scrollToEnd: vi.fn() }));
vi.mock("@birdwatch/factory-ui/src/components/agent/message-scroller", () => ({
  useMessageScrollerScrollable: () => ({ end: scroller.end }),
  useMessageScroller: () => ({ scrollToEnd: scroller.scrollToEnd }),
}));
beforeEach(() => {
  scroller.end = false;
  vi.clearAllMocks();
});

describe("panel scroll pill", () => {
  it("stays hidden when the scroller is at the end", () => {
    expect(PanelScrollPill({ newCount: 2 })).toBeNull();
  });
  it.each([1, 3])("summarizes %i unseen replies only while away from the end", (newCount) => {
    scroller.end = true;
    const html = renderToStaticMarkup(<PanelScrollPill newCount={newCount} />);
    expect(html).toContain(`${newCount} new ${newCount === 1 ? "reply" : "replies"}`);
    expect(html).toContain('data-scroll-to-end="true"');
  });
  it("omits the summary when there are no unseen replies", () => {
    scroller.end = true;
    const element = PanelScrollPill({ newCount: 0 })!;
    expect(element.props.summary).toBeNull();
    expect(renderToStaticMarkup(element)).not.toContain("new repl");
  });
  it("scrolls smoothly on activation", () => {
    scroller.end = true;
    const element = PanelScrollPill({ newCount: 0 })!;
    element.props.onScrollToEnd();
    expect(scroller.scrollToEnd).toHaveBeenCalledWith({ behavior: "smooth" });
  });
  it("shows at the bottom of the loaded replies while newer ones are not loaded, and jumps", () => {
    const onJump = vi.fn();
    const element = PanelScrollPill({ newCount: 4, atLiveEnd: false, onJump })!;
    expect(element).not.toBeNull();
    expect(renderToStaticMarkup(element)).toContain("4 new replies");
    element.props.onScrollToEnd();
    expect(onJump).toHaveBeenCalledTimes(1);
    expect(scroller.scrollToEnd).not.toHaveBeenCalled();
  });
});
