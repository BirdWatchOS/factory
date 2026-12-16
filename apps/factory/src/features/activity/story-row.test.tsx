import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./activity-time", () => ({ ActivityTime: () => <time>5m</time> }));
vi.mock("~/components/message-text", () => ({
  MessageTitle: ({ text }: { text: string }) => <a href="/preview">{text}</a>,
}));

import { StoryRow } from "./story-row";

function renderStory({ preview, chips = [] }: { preview?: string; chips?: ReactNode[] }) {
  return renderToStaticMarkup(
    <StoryRow
      avatar={<span data-avatar="" />}
      headline="Sofia · replied · #design"
      subject={<a href="/thread">Review the copy</a>}
      title="Review the copy"
      me="user:avery"
      at={0}
      selected
      unread
      inboxRoot="5"
      preview={preview}
      chips={chips}
      disclosure={<button aria-expanded={false}>3 earlier updates</button>}
    >
      <button>Answer</button>
    </StoryRow>,
  );
}

describe("StoryRow", () => {
  it.each([undefined, "Review the copy", "Please review the revised copy"])(
    "keeps the disclosure outside truncation and before chips and task actions (%s)",
    (preview) => {
      const html = renderStory({ preview, chips: [<span key="chip">Linked item</span>] });
      expect(html).toContain('class="min-w-0 truncate [&amp;_a]:relative [&amp;_a]:z-10"');
      expect(html).toMatch(
        /<\/span><span class="flex shrink-0 items-center"><button[^>]*>3 earlier updates<\/button><\/span><\/div>/,
      );
      expect(html.indexOf("Review the copy</a>")).toBeLessThan(html.indexOf("Sofia · replied"));
      expect(html.indexOf("3 earlier updates")).toBeLessThan(html.indexOf("Linked item"));
      expect(html.indexOf("Linked item")).toBeLessThan(html.indexOf("Answer"));
      expect(html).toContain('class="sr-only"> Unread.');
    },
  );

  it("keeps preview links above the stretched row link and preserves row states", () => {
    const html = renderStory({ preview: "Please review the revised copy" });
    expect(html).toContain('<a href="/preview">Please review the revised copy</a>');
    expect(html).toContain("[&amp;_a]:z-10");
    expect(html).toContain("items-start gap-3");
    expect(html).toContain("py-2");
    expect(html).not.toContain("py-3");
    expect(html).toContain("w-9 ps-3");
    expect(html).toContain("bg-(--selection-surface)");
    expect(html).toContain("hover:bg-(--selection-surface)");
    expect(html).not.toContain("opacity-80");
    expect(html).toContain("text-xs text-muted-foreground");
  });
});
