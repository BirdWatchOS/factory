import { describe, expect, it } from "vitest";

import type { ActivityStory } from "./group-events";
import {
  cleanStoryTitle,
  earlierUpdatesLabel,
  isCompactStory,
  previewRepeatsSubject,
  restorePreviewMentions,
  storySentence,
  storyTitle,
} from "./story-text";

const replyStory: ActivityStory = {
  key: "story-1",
  thread: "5",
  message: "6",
  channel: "eng",
  at: 1,
  headline: {
    event: {
      seq: 1,
      type: "message.posted",
      at: 1,
      by: null,
      subject: "6",
      channel: "eng",
      cause: null,
      payload: {},
    },
    message: { id: "6", re: "5", title: "A reply", excerpt: "A reply", deleted: false },
  },
  rows: [],
};

describe("previewRepeatsSubject", () => {
  it("ignores case, markdown, whitespace and leading mentions in either string", () => {
    expect(previewRepeatsSubject("  @[user:avery] **Approve the copy**", "Approve the copy")).toBe(
      true,
    );
    expect(previewRepeatsSubject("Approve the copy", "@avery Approve the copy")).toBe(true);
    expect(previewRepeatsSubject("## APPROVE the copy", "Approve the copy")).toBe(true);
  });
  it("does not repeat a preview after the derived title loses closing punctuation", () => {
    expect(previewRepeatsSubject("Review round:", "Review round")).toBe(true);
    expect(previewRepeatsSubject("Move the timeline.", "Move the timeline")).toBe(true);
  });
  it("keeps a checklist that adds details to the subject", () => {
    expect(previewRepeatsSubject("Plan:\n\n- [x] Ship\n- [ ] Verify", "Plan")).toBe(false);
    expect(previewRepeatsSubject("☑ Ship · ☐ Verify · 1 of 2 done", "Ship")).toBe(false);
  });

  it("matches a subject the server cut short with an ellipsis", () => {
    expect(
      previewRepeatsSubject("Resolved: sign-in was slow for a while", "Resolved: sign-in…"),
    ).toBe(true);
  });
  it("keeps distinct replies and avoids hiding previews with an empty subject", () => {
    expect(previewRepeatsSubject("@avery The PR is ready", "Move the timeline")).toBe(false);
    expect(previewRepeatsSubject("Hello", "")).toBe(false);
  });
  it("keeps previews that add content after the title", () => {
    expect(previewRepeatsSubject("Approve the copy please", "Approve the copy")).toBe(false);
    expect(previewRepeatsSubject("Approve the copy\nThe PR is ready.", "Approve the copy")).toBe(
      false,
    );
    expect(
      previewRepeatsSubject("Resolved: sign-in was slow\nAdded a warm-up.", "Resolved: sign-in…"),
    ).toBe(false);
  });
});

describe("storyTitle", () => {
  it("returns null when the root is missing and never uses a reply title", () => {
    expect(storyTitle(replyStory)).toBeNull();
    expect(storyTitle({ ...replyStory, rows: [replyStory.headline] })).toBeNull();
  });
  it("uses the root title and preserves an empty-title fallback, unless deleted", () => {
    const root = {
      ...replyStory.headline,
      message: { ...replyStory.headline.message!, id: "5", re: null, title: "Root from story" },
    };
    expect(storyTitle({ ...replyStory, rows: [replyStory.headline, root] })).toBe(
      "Root from story",
    );
    expect(
      storyTitle({
        ...replyStory,
        rows: [
          { ...root, message: { ...root.message, title: "", excerpt: "**Root line**\nMore" } },
        ],
      }),
    ).toBe("Untitled thread");
    expect(
      storyTitle({
        ...replyStory,
        rows: [{ ...root, message: { ...root.message, deleted: true } }],
      }),
    ).toBeNull();
  });
  it("keeps the stored root title even when its body has a longer first line", () => {
    const root = {
      ...replyStory.headline,
      message: {
        ...replyStory.headline.message!,
        id: "5",
        re: null,
        title: "Resolved: sign-in…",
        excerpt: "Resolved: sign-in was slow because of a cold action.\nAdded a warm-up.",
      },
    };
    expect(storyTitle({ ...replyStory, rows: [root] })).toBe("Resolved: sign-in…");
  });
});

describe("cleanStoryTitle", () => {
  it.each([
    ["Review round:", "Review round"],
    ["Move the timeline.  ", "Move the timeline"],
    ["What changed?", "What changed?"],
    ["Resolved: sign-in…", "Resolved: sign-in…"],
    ["Version 1.52", "Version 1.52"],
  ])("cleans a derived title %s", (title, expected) => {
    expect(cleanStoryTitle(title)).toBe(expected);
  });
});

describe("restorePreviewMentions", () => {
  it("restores known handles for mention chips without touching stored mentions or emails", () => {
    expect(
      restorePreviewMentions("Thanks @avery! @[user:jonas] avery@example.com", [
        "user:avery",
        "user:jonas",
      ]),
    ).toBe("Thanks @[user:avery]! @[user:jonas] avery@example.com");
  });
  it("leaves unknown or ambiguous agent names alone", () => {
    expect(restorePreviewMentions("@codex @unknown", ["user:a+codex", "user:b+codex"])).toBe(
      "@codex @unknown",
    );
  });
});

describe("storySentence", () => {
  it.each([
    ["task.created", "created a task in #eng/web"],
    ["task.failed", "failed a task in #eng/web"],
    ["task.completed", "completed a task in #eng/web"],
    ["task.blocked", "asked a question about a task in #eng/web"],
  ])("keeps the verb in the headline without repeating the subject id for %s", (type, expected) => {
    const row = {
      ...replyStory.headline,
      event: {
        ...replyStory.headline.event,
        type,
        subject: "22",
        channel: "eng/web",
        payload: { kind: "needs_input" },
      },
    };
    expect(storySentence(row)).toBe(expected);
  });

  it("never adds a channel to standalone tasks or repeats the migration channel", () => {
    const row = replyStory.headline;
    const task = {
      ...row,
      message: { ...row.message!, id: "36", re: null, kind: "task" as const },
      event: { ...row.event, subject: "36", channel: null },
    };
    expect(storySentence({ ...task, event: { ...task.event, type: "task.created" } })).toBe(
      "created a task",
    );
    expect(storySentence({ ...task, event: { ...task.event, type: "link.removed" } })).toBe(
      "unlinked a task",
    );
    expect(
      storySentence({ ...task, event: { ...task.event, type: "task.moved", channel: "eng" } }),
    ).toBe("Moved the task out of #eng");
  });

  it("names posts, replies and reactions, and does not repeat a newly created channel", () => {
    const row = replyStory.headline;
    expect(storySentence(row)).toBe("replied in #eng");
    expect(storySentence({ ...row, message: { ...row.message!, re: null } })).toBe(
      "posted in #eng",
    );
    expect(
      storySentence(
        { ...row, event: { ...row.event, type: "reaction.added", payload: { emoji: "rocket" } } },
        () => "🚀",
      ),
    ).toBe("reacted 🚀 in #eng");
    expect(storySentence({ ...row, event: { ...row.event, type: "channel.created" } })).toBe(
      "created #eng",
    );
  });
});

describe("earlierUpdatesLabel", () => {
  it("names singular, plural and expanded updates", () => {
    expect(earlierUpdatesLabel(1, false)).toBe("1 earlier update");
    expect(earlierUpdatesLabel(3, false)).toBe("3 earlier updates");
    expect(earlierUpdatesLabel(3, true)).toBe("Hide earlier updates");
  });
});

describe("isCompactStory", () => {
  it.each(["reaction.added", "link.added", "link.removed"])(
    "compacts a %s headline even when messages are grouped under it",
    (type) => {
      const headline = { ...replyStory.headline, event: { ...replyStory.headline.event, type } };
      expect(
        isCompactStory({ ...replyStory, headline, rows: [headline, replyStory.headline] }),
      ).toBe(true);
    },
  );
  it.each(["message.posted", "message.edited", "task.created", "task.completed"])(
    "keeps a %s headline full-size even when it contains an earlier reaction",
    (type) => {
      const headline = { ...replyStory.headline, event: { ...replyStory.headline.event, type } };
      const reaction = { ...headline, event: { ...headline.event, type: "reaction.added" } };
      expect(isCompactStory({ ...replyStory, headline, rows: [headline, reaction] })).toBe(false);
    },
  );
});
