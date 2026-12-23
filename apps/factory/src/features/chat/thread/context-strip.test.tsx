import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContextStrip } from "./context-strip";

function strip(showLinked: boolean, task = false, linkCount = 2) {
  return renderToStaticMarkup(
    <ContextStrip
      opening={
        task
          ? { kind: "task", title: "Move the timeline", state: "in_progress" }
          : {
              kind: "thread",
              actor: "user:jonas",
              author: "Jonas Weber",
              preview: "Proposal: move the timeline",
            }
      }
      linkCount={linkCount}
      showLinked={showLinked}
      onOpening={() => {}}
      onLinked={() => {}}
    />,
  );
}

describe("panel context strip", () => {
  it("shows the Linked jump only when requested", () => {
    expect(strip(true)).toContain('Linked · <span class="tabular-nums">2</span>');
    expect(strip(false)).not.toContain("Linked ·");
    expect(strip(false, false, 0)).not.toContain("Linked ·");
    expect(strip(false)).toContain("Back to the opening post");
    expect(strip(false, true)).toContain("Back to the task details");
  });

  it("fades in with reduced motion support while retaining its height", () => {
    const html = strip(true);
    expect(html).toContain("h-9");
    expect(html).toContain(
      "transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none",
    );
  });

  it("tells the browser its buttons are in view, under the list's scroll padding", () => {
    // Without it, Tab onto the strip scrolled the thread up and the strip took focus with it.
    expect(strip(true)).toContain("[&amp;_button]:-scroll-mt-9");
  });

  it("names the opening post and keeps the Linked jump as a sibling button", () => {
    const html = strip(true);
    expect(html).toContain(">Opening post</span>");
    expect(html).toContain('aria-label="Back to the opening post by Jonas Weber"');
    expect(html).not.toContain(">Jonas Weber</span>");
    expect(html).toContain("Proposal: move the timeline");
    expect(html).toContain("lucide-chevron-up");
    expect(html).toContain('data-slot="avatar"');
    expect(html).toMatch(
      /<\/button><button[^>]*>Linked · <span class="tabular-nums">2<\/span><\/button>/,
    );
  });

  it("shows task state and title in place of the author's avatar", () => {
    const html = strip(false, true);
    expect(html).toContain(">Task details</span>");
    expect(html).toContain('aria-label="Back to the task details"');
    expect(html).toContain("Move the timeline");
    expect(html).toContain('aria-label="In Progress"');
    expect(html).not.toContain('data-slot="avatar"');
  });
});
