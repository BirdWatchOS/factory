import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock("~/lib/router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: () => null,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", async (original) => ({
  ...(await original<
    typeof import("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button")
  >()),
  Button: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));
vi.mock("~/components/actor-name", () => ({
  ActorName: ({ actor }: { actor: string }) => <span>{actor}</span>,
}));
vi.mock("~/components/avatar", () => ({
  Avatar: ({ actor, className }: { actor: string; className?: string }) => (
    <span data-avatar={actor} className={className} />
  ),
}));
vi.mock("~/components/message-text", () => ({
  MessageTitle: ({ text }: { text: string }) => <span>{text}</span>,
  ThreadLink: ({ number }: { number: number }) => <a>#{number}</a>,
}));
vi.mock("~/components/time", () => ({ RelativeTime: () => <time>now</time> }));
vi.mock("./activity-time", () => ({ ActivityTime: () => <time>now</time> }));
vi.mock("~/components/task-status", () => ({
  TaskStatusGlyph: () => <span>state-glyph</span>,
  AssigneeChip: () => <span>assignee-chip</span>,
}));

import { ActivityStoryRow } from "./activity-row";
import type { ActivityRow } from "~/lib/board";
import type { ActivityStory } from "./group-events";
import { StoryLinkChip } from "./story-link-chip";

function taskStory(type: string): ActivityStory {
  const headline: ActivityRow = {
    event: {
      seq: 1,
      type,
      at: 1,
      by: { actor: "user:kenji", principal: "user:kenji", profile: null },
      subject: "36",
      channel: null,
      cause: null,
      payload: {},
    },
    message: {
      id: "36",
      re: null,
      kind: "task" as const,
      title: "Security checklist",
      excerpt: "Security checklist",
      deleted: false,
      task: {
        status: "todo" as const,
        assignee: "user:avery",
        blockedBy: ["4", "5"].map((id) => ({ id, status: "todo" as const })),
        priority: "none",
        blocking: 0,
        run: null,
        statusChangedAt: null,
        completedAt: null,
        canceledAt: null,
        createdBy: "user:kenji",
        updatedAt: 1,
      },
    },
  };
  return {
    key: "story-1",
    thread: "36",
    message: null,
    channel: null,
    at: 1,
    headline,
    rows: [headline],
  };
}
function renderStory(story: ActivityStory) {
  return renderToStaticMarkup(
    <ActivityStoryRow
      board="main"
      story={story}
      knownRoots={new Map()}
      me="user:avery"
      selected={false}
      glyph={() => "🚀"}
      mentionActors={[]}
    />,
  );
}

describe("Activity story presentation", () => {
  it("visibly distinguishes removed links from added links to the same task", () => {
    const known = taskStory("task.created").headline.message!;
    const renderLink = (removed: boolean) =>
      renderToStaticMarkup(
        <StoryLinkChip board="main" link={{ id: known.id, removed }} known={known} />,
      );
    const added = renderLink(false);
    const removed = renderLink(true);
    expect(added).toContain('class="sr-only">Linked to</span>');
    expect(added).not.toContain("Unlinked from");
    expect(added).not.toContain("line-through");
    expect(removed).toContain(">Unlinked from</span>");
    expect(removed).toMatch(/<svg(?=[^>]*class="[^"]*lucide-unlink)[^>]*aria-hidden="true"/);
    expect(removed).toContain("line-through decoration-muted-foreground/60");
    for (const html of [added, removed]) {
      expect(html).toContain("Security checklist");
      expect(html).toContain("state-glyph");
    }
  });
  it("keeps the title glyph and limits chips to two plus the remaining count", () => {
    const html = renderStory(taskStory("task.created"));
    expect(html).toContain("Security checklist");
    expect(html).toContain("state-glyph");
    expect(html).toContain("assignee-chip");
    expect(html).not.toContain("lease-chip");
    expect(html).toContain(">Blocked by ");
    expect(html).toContain("+1");
  });
  it("names the hidden chips on the overflow button", () => {
    const html = renderStory(taskStory("task.created"));
    expect(html).toMatch(/<button\b[^>]*aria-label="1 more: Blocked by #5"/);
  });
  it("shows the state once, as the glyph before the title, for later state changes too", () => {
    const html = renderStory(taskStory("task.completed"));
    expect(html).toContain("state-glyph");
  });
  it("retains the earlier-updates disclosure and reaction emoji on reaction stories", () => {
    const story = taskStory("reaction.added");
    story.headline.event.payload = { emoji: "rocket" };
    story.rows.push({
      ...story.headline,
      event: { ...story.headline.event, seq: 0, type: "message.posted" },
      message: { ...story.headline.message!, id: "37", re: "36" },
    });
    const html = renderStory(story);
    expect(html).toContain("reacted 🚀");
    expect(html).toContain("1 earlier update");
    expect(html).toContain("Security checklist");
  });
});
