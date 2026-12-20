import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { UnreadAboveBar, unreadAboveLabel } from "./unread-above-bar";

describe("unread replies above bar", () => {
  it("counts the unread replies above the loaded ones", () => {
    expect(unreadAboveLabel(1)).toBe("1 unread reply above");
    expect(unreadAboveLabel(1204)).toBe("1,204 unread replies above");
    const html = renderToStaticMarkup(<UnreadAboveBar count={3} onJump={() => {}} top={36} />);
    expect(html).toContain("3 unread replies above");
    expect(html).toContain("Jump");
    expect(html).toContain("top:36px");
  });
  it("hides when nothing unread is above", () => {
    expect(renderToStaticMarkup(<UnreadAboveBar count={0} onJump={() => {}} top={0} />)).toBe("");
  });
  it("jumps to the first unread reply", () => {
    const onJump = vi.fn();
    const element = UnreadAboveBar({ count: 2, onJump, top: 0 })!;
    const button = element.props.children;
    button.props.onClick();
    expect(onJump).toHaveBeenCalledTimes(1);
  });
});
