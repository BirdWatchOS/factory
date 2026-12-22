import { describe, expect, it } from "vitest";
import { MarkdownManager } from "@tiptap/markdown";

import { pendingTopicThread } from "~/data/optimistic";
import type { TopicThread, Linked } from "~/data/queries";

import {
  EMPTY_LINKED,
  previewMarkdown,
  lastReplyText,
  topicTitle,
  linkChips,
  hiddenLinks,
  moreLinksLabel,
  mergeTimelinePages,
  recentRepliers,
  newRepliesText,
  repliesText,
  titleCounterVisible,
  topicFiles,
} from "./topic-card-model";

function thread(id = "1", overrides: Partial<TopicThread> = {}): TopicThread {
  const pending = pendingTopicThread(
    {
      board: "main",
      channel: "general",
      title: "Topic",
      text: "The body",
      idempotencyKey: `key-${id}`,
    },
    { actor: "user:ana", principal: "user:ana" },
    100,
  );
  return { ...pending, root: { ...pending.root, id }, ...overrides };
}

describe("mergeTimelinePages", () => {
  it("orders roots by number regardless of reply activity, with pending cards last", () => {
    const first = thread("1", { lastActivityAt: 900 });
    const second = thread("2", { lastActivityAt: 100 });
    const pending = thread("pending:new", { root: { ...thread("new").root, id: "pending:new" } });
    expect(
      mergeTimelinePages([
        [second, pending],
        [first, second],
      ]),
    ).toEqual([first, second, pending]);
    expect(
      mergeTimelinePages([[{ ...first, lastActivityAt: 9999 }, second]]).map((t) => t.root.id),
    ).toEqual(["1", "2"]);
  });
  it("prefers the stored copy over pending copies with the same client key in either page", () => {
    const pending = thread("pending:key");
    const stored = { ...pending, root: { ...pending.root, id: "4" } };
    expect(mergeTimelinePages([[pending], [stored]])).toEqual([stored]);
    expect(mergeTimelinePages([[stored], [pending]])).toEqual([stored]);
  });
  it("drops only deleted roots with no replies", () => {
    const deleted = { ...thread().root, deleted: true };
    expect(
      mergeTimelinePages([
        [
          thread("1", { root: deleted }),
          thread("2", { root: { ...deleted, id: "2", clientKey: "other" }, replies: 2 }),
        ],
      ]),
    ).toHaveLength(1);
    expect(mergeTimelinePages([])).toEqual([]);
  });
});

describe("titles and previews", () => {
  it("prefers an explicit title, then derives one, then uses the number", () => {
    expect(topicTitle(thread())).toBe("Topic");
    expect(
      topicTitle(thread("1", { title: undefined, root: { ...thread().root, text: "# Derived" } })),
    ).toBe("Derived");
    expect(topicTitle(thread("12", { title: "", root: { ...thread("12").root, text: "" } }))).toBe(
      "#12",
    );
  });
  it("names a thread of only files after its first file, as the server does", () => {
    const shot = {
      id: "att_a",
      name: "screenshot.png",
      type: "image/png",
      size: 1000,
      width: 64,
      height: 48,
      durationMs: null,
      animated: false,
      hasAlpha: false,
      lines: null,
      placeholder: null,
      preview: "ready" as const,
      scan: "off" as const,
    };
    const root = { ...thread("12").root, text: "", attachments: [shot] };
    expect(topicTitle(thread("12", { title: "", root }))).toBe("screenshot.png");
  });
  it.each([
    ["Topic\n\nA **body**", "A **body**"],
    ["# Topic\n\nA body", "A body"],
    ["**Topic**\nContinued paragraph", "Continued paragraph"],
    ["Topic", ""],
    ["- Topic\n- More", "- More"],
    ["```\nTopic\n```", ""],
    ["A different first line\nBody", "A different first line\nBody"],
    ["Topic\n\nHello @[user:ana]", "Hello @[user:ana]"],
    ["![Topic](image.png)\nThis must survive", "This must survive"],
  ])("does not repeat the title for %s", (text, expected) => {
    expect(previewMarkdown(text, "Topic").markdown).toBe(expected);
  });
  it("removes a title after an image with empty alt text", () => {
    expect(
      previewMarkdown("![](image.png)\nThis is the title line\nBody line", "This is the title line")
        .markdown,
    ).toBe("Body line");
  });
  it("ignores emoji, punctuation, case and spacing when comparing a title", () => {
    expect(
      previewMarkdown("Welcome to **Factory** 👋\n\nGlad you are here.", "Welcome to Factory")
        .markdown,
    ).toBe("Glad you are here.");
    expect(
      previewMarkdown("## WELCOME  to Factory! 👋🏽\n\nBody", "Welcome to Factory").markdown,
    ).toBe("Body");
  });
  it.each(["👋", "!!!"])("never removes a paragraph for an empty normalized title %s", (title) => {
    expect(previewMarkdown(title, title).markdown).toBe(title);
    expect(previewMarkdown(`${title} hi`, title).markdown).toBe(`${title} hi`);
  });
  it("leaves no preview for a deleted root", () => {
    expect(previewMarkdown("", "Topic")).toEqual({
      markdown: "",
      table: null,
      rich: false,
      cut: false,
    });
  });
});

describe("linked metadata", () => {
  const linked: Linked = {
    ...EMPTY_LINKED,
    tasks: [1, 2, 3].map((n) => ({ id: String(n), title: `Task ${n}`, status: "todo" })),
    taskCount: 5,
    threadCount: 2,
    privateCount: 1,
  };
  it("caps links at two, tasks first, and counts all remaining and private links", () => {
    const chips = linked.tasks.slice(0, 2).map((task) => ({ kind: "task", ...task }));
    expect(linkChips(linked)).toEqual({ chips, more: 6 });
    expect(linkChips(linked, 1)).toEqual({ chips: chips.slice(0, 1), more: 7 });
    expect(linkChips(EMPTY_LINKED)).toEqual({ chips: [], more: 0 });
    const task = linked.tasks[0]!;
    const discussion = { id: "12", title: "Related", channel: "eng" };
    expect(
      linkChips({
        ...EMPTY_LINKED,
        tasks: [task],
        threads: [discussion],
        taskCount: 1,
        threadCount: 2,
      }),
    ).toEqual({
      chips: [
        { kind: "task", ...task },
        { kind: "thread", ...discussion },
      ],
      more: 1,
    });
  });
  it("uses future recent actor metadata, falling back to the last reply", () => {
    const row = thread();
    expect(recentRepliers(row)).toEqual([]);
    expect(recentRepliers({ ...row, last: row.root })).toEqual([row.root.author.actor]);
    const withActors = { ...row, replyActors: ["user:a", "user:b"] };
    expect(recentRepliers(withActors)).toEqual(withActors.replyActors);
  });
});

it("uses singular, plural and no reply label", () => {
  expect(repliesText(0)).toBe("");
  expect(repliesText(1)).toBe("1 reply");
  expect(repliesText(6)).toBe("6 replies");
});
it("counts new replies only when there are some", () => {
  expect(newRepliesText(undefined)).toBe("");
  expect(newRepliesText(0)).toBe("");
  expect(newRepliesText(1)).toBe("1 new reply");
  expect(newRepliesText(3)).toBe("3 new replies");
});
it("shows the title counter from 160 through the limit", () => {
  expect(titleCounterVisible(159)).toBe(false);
  expect(titleCounterVisible(160)).toBe(true);
  expect(titleCounterVisible(200)).toBe(true);
});

describe("structural Markdown previews", () => {
  it("keeps three top-level list items and drops nested items", () => {
    const preview = previewMarkdown(
      "- First **bold**\n  - Nested\n- Second\n- Third\n- Fourth",
      "Topic",
    );
    expect(preview.markdown).toBe("- First **bold**\n- Second\n- Third");
    expect(preview.rich).toBe(true);
  });
  it("keeps ordered starts and task markers", () => {
    expect(previewMarkdown("7. One\n8. Two", "Topic").markdown).toBe("7. One\n8. Two");
    expect(previewMarkdown("- [x] Done\n- [ ] Next", "Topic").markdown).toBe(
      "- [x] Done\n- [ ] Next",
    );
    expect(previewMarkdown("7. Topic\n8. Next", "Topic").markdown).toBe("8. Next");
  });
  it("counts a table inside a list item without retaining the table Markdown", () => {
    const preview = previewMarkdown(
      "- First item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n  | 3 | 4 |",
      "Topic",
    );
    expect(preview.table).toEqual({ rows: 2 });
    expect(preview.markdown).toBe("- First item");
    expect(preview.markdown).not.toContain("|");
  });
  it("shortens fenced code inside an ordered item and keeps it in the list", () => {
    const preview = previewMarkdown(
      "1. Run this:\n   ```bash\n   pnpm install\n   pnpm build\n   ```\n2. Then deploy",
      "Topic",
    );
    expect(preview.markdown).toContain("`pnpm install` …");
    expect(preview.markdown).not.toContain("```");
    const tokens = new MarkdownManager().instance.Lexer.lex(preview.markdown).filter(
      (token) => token.type !== "space",
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.type).toBe("list");
  });
  it.each(["<div>hi</div>", "---"])("drops %s inside a list item", (block) => {
    expect(previewMarkdown(`- First item\n\n  ${block}`, "Topic").markdown).toBe("- First item");
  });
  it("keeps one checkbox per loose task item", () => {
    expect(previewMarkdown("- [ ] First\n\n- [x] Second", "Topic").markdown).toBe(
      "- [ ] First\n- [x] Second",
    );
  });
  it.each([
    ["7. First\n\n   Second\n\n8. Next", "7. First\n   \n   Second\n8. Next"],
    ["10. First\n\n    Second\n\n11. Next", "10. First\n    \n    Second\n11. Next"],
  ])("indents continuation paragraphs to the marker width for %s", (text, expected) => {
    const markdown = previewMarkdown(text, "Topic").markdown;
    expect(markdown).toBe(expected);
    const tokens = new MarkdownManager().instance.Lexer.lex(markdown).filter(
      (token) => token.type !== "space",
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.type).toBe("list");
  });
  it("applies the block rules inside a quote nested in a list item", () => {
    const preview = previewMarkdown(
      "- First\n\n  > ```bash\n  > pnpm install\n  > pnpm build\n  > ```\n  >\n  > | a | b |\n  > |---|---|\n  > | 1 | 2 |\n  >\n  > <div>hi</div>\n  >\n  > ---",
      "Topic",
    );
    expect(preview.markdown).toBe("- First\n  \n  > `pnpm install` …");
    expect(preview.table).toEqual({ rows: 1 });
    expect(preview.rich).toBe(true);
  });
  it("turns headings into bold paragraphs and preserves quotes", () => {
    expect(previewMarkdown("## Other heading\n\nA body", "Topic").markdown).toBe(
      "**Other heading**\n\nA body",
    );
    expect(previewMarkdown("> A **quote**", "Topic")).toEqual({
      markdown: "> A **quote**",
      cut: false,
      rich: true,
      table: null,
    });
  });
  it("counts table body rows without including pipes in the preview", () => {
    const preview = previewMarkdown(
      "Before\n\n| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |\n\nAfter",
      "Topic",
    );
    expect(preview.table).toEqual({ rows: 3 });
    expect(preview.markdown).toBe("Before\n\nAfter");
    expect(preview.markdown).not.toContain("|");
  });
  it("shortens code to its first nonempty line, with a safe inline fence", () => {
    expect(previewMarkdown("```js\n\nconst a = 1;\nconst b = 2;\n```", "Topic")).toEqual({
      markdown: "`const a = 1;` …",
      cut: true,
      rich: true,
      table: null,
    });
    expect(previewMarkdown("```\nTopic\nBody\nMore\n```", "Topic").markdown).toBe("`Body` …");
    expect(previewMarkdown("    a `code` span\n    next", "Topic").markdown).toBe(
      "``a `code` span`` …",
    );
    expect(previewMarkdown("~~~\n`code`\n~~~", "Topic").markdown).toBe("`` `code` ``");
  });
  it("shows code typed between fence lines as a code block shows, and keeps the words", () => {
    // What the composer stores for "```ts" typed after Shift+Enter: escaped, with hard breaks.
    const typed =
      "[e2e] code colour check  \n\\`\\`\\`ts  \nconst answer = 42;  \nfunction add() {}  \n\\`\\`\\`";
    expect(previewMarkdown(typed, "Topic")).toEqual({
      markdown: "[e2e] code colour check  \n`const answer = 42;` …",
      cut: true,
      rich: true,
      table: null,
    });
    // The same code in a real block looks the same.
    expect(
      previewMarkdown(
        "[e2e] code colour check\n\n```ts\nconst answer = 42;\nfunction add() {}\n```",
        "Topic",
      ).markdown,
    ).toBe("[e2e] code colour check\n\n`const answer = 42;` …");
    expect(previewMarkdown("Wide:\\\n\\`\\`\\`ts\\\nx = 1\\\n\\`\\`\\`", "Topic").markdown).toBe(
      "Wide:\\\n`x = 1`",
    );
    expect(previewMarkdown("\\`\\`\\`", "Topic").markdown).toBe("");
    // Words after the code start a line of their own; escapes are the composer's, not the code's.
    expect(
      previewMarkdown("Before  \n\\`\\`\\`  \na \\* b  \n\\`\\`\\`  \nAfter", "Topic").markdown,
    ).toBe("Before  \n`a * b`  \nAfter");
    // An info string with a space, and a fence typed in a list item or a quote.
    expect(
      previewMarkdown('x  \n\\`\\`\\`ts title="a.ts"  \ny  \n\\`\\`\\`', "Topic").markdown,
    ).toBe("x  \n`y`");
    expect(previewMarkdown("- \\`\\`\\`ts  \n  const a = 1  \n  \\`\\`\\`", "Topic").markdown).toBe(
      "- `const a = 1`",
    );
    expect(previewMarkdown("> \\`\\`\\`ts  \n> const a = 1  \n> \\`\\`\\`", "Topic").markdown).toBe(
      "> `const a = 1`",
    );
    // Backticks inside a line are the author's words.
    expect(previewMarkdown("Use \\`\\`\\` to fence", "Topic").markdown).toBe(
      "Use \\`\\`\\` to fence",
    );
  });
  it("keeps inline syntax, mentions and thread references but drops images and other blocks", () => {
    const preview = previewMarkdown(
      "![only](image.png)\n\nHello @[user:ana], #12, **bold**, `code`, [link][ref] ![gone](image.png)\n\n---\n\n<div>hidden</div>\n\n[ref]: https://example.com",
      "Topic",
    );
    expect(preview.markdown).toBe(
      "Hello @[user:ana], #12, **bold**, `code`, [link][ref]\n\n[ref]: https://example.com",
    );
    expect(preview.rich).toBe(false);
  });
  it("bounds visible blocks while keeping late reference definitions", () => {
    const text = "One\n\nTwo\n\nThree\n\nFour [ref]\n\nFive\n\n[ref]: https://example.com";
    expect(previewMarkdown(text, "Topic").markdown).toBe(
      "One\n\nTwo\n\nThree\n\nFour [ref]\n\n[ref]: https://example.com",
    );
  });
});

it("formats last replies with compact ages and dates in the reader's zone", () => {
  const now = Date.UTC(2026, 11, 8, 12);
  expect(lastReplyText(now, now, "UTC")).toBe("Last reply just now");
  expect(lastReplyText(now - 4 * 60_000, now, "UTC")).toBe("Last reply 4m ago");
  expect(lastReplyText(now - 2 * 3_600_000, now, "UTC")).toBe("Last reply 2h ago");
  expect(lastReplyText(now - 5 * 86_400_000, now, "UTC")).toBe("Last reply 5d ago");
  expect(lastReplyText(Date.UTC(2026, 11, 1), now, "UTC")).toBe("Last reply Dec 1");
  expect(lastReplyText(Date.UTC(2026, 11, 1), now, "America/Los_Angeles")).toBe(
    "Last reply Nov 30",
  );
});

describe("preview cuts", () => {
  it.each([
    ["- Topic\n  - Hidden child", "Topic\n- Hidden child"],
    ["- Topic\n- More", "Topic"],
  ])("lexes the first list item's text in %s", (text, expected) => {
    const token = new MarkdownManager().instance.Lexer.lex(text)[0];
    expect(token?.type).toBe("list");
    if (token?.type === "list") expect(token.items[0]?.text.trim()).toBe(expected);
  });
  it.each([
    ["A short post.", false],
    ["Topic\n\nA short post.", false],
    ["![image](image.png)", false],
    ["- One\n- Two\n- Three", false],
    ["- One\n- Two\n- Three\n- Four", true],
    ["- Topic\n  - Hidden child", true],
    ["- Topic\n\n  More text", true],
    ["- Topic\n\n  ```\n  code\n  ```", true],
    ["1. Topic\n   - sub a\n   - sub b", true],
    ["- Topic\n- More", false],
    ["| A |\n| - |\n| 1 |", true],
    ["```\none\ntwo\n```", true],
    ["```\nTopic\nbody\n```", false],
    ["One\n\nTwo\n\nThree\n\nFour", false],
    ["One\n\nTwo\n\nThree\n\nFour\n\nFive", true],
    ["One\n\nTwo\n\nThree\n\nFour\n\n![image](image.png)", false],
    ["One\n\nTwo\n\nThree\n\nFour\n\n[ref]: https://example.com", false],
  ])("reports text dropped from %s as %s", (text, cut) => {
    expect(previewMarkdown(text, "Topic").cut).toBe(cut);
  });
  it("counts a table dropped with the repeated title list item", () => {
    expect(
      previewMarkdown("- Topic\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |", "Topic"),
    ).toMatchObject({ cut: true, table: { rows: 1 } });
  });
});

it("lists hidden links by kind, then accounts for unlisted and private links", () => {
  const linked: Linked = {
    tasks: [
      { id: "21", title: "Shown", status: "todo" },
      { id: "22", title: "Title", status: "todo" },
    ],
    threads: [{ id: "12", title: "Other", channel: "eng" }],
    taskCount: 3,
    threadCount: 1,
    privateCount: 1,
  };
  const hidden = hiddenLinks(linked, linkChips(linked, 1).chips);
  expect(hidden).toEqual({
    items: [
      { kind: "task", ...linked.tasks[1] },
      { kind: "thread", ...linked.threads[0] },
    ],
    unlisted: 1,
    privateCount: 1,
  });
  expect(moreLinksLabel(4, hidden)).toBe(
    "4 more linked items: Task #22: Title, Thread: Other, 1 more, 1 private",
  );
  expect(moreLinksLabel(1, { items: [], unlisted: 0, privateCount: 1 })).toBe(
    "1 more linked item: 1 private",
  );
  expect(hiddenLinks(EMPTY_LINKED, linkChips(linked).chips).unlisted).toBe(0);
  // An id can name both a task and a thread; showing one must not hide the other.
  expect(
    hiddenLinks(
      { ...linked, threads: [{ id: "21", title: "Other", channel: "eng" }] },
      linkChips(linked, 1).chips,
    ).items,
  ).toHaveLength(2);
});

describe("topic card files", () => {
  const view = (id: string, name: string, type: string) => ({
    id,
    name,
    type,
    size: 1000,
    width: 64,
    height: 48,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: null,
    placeholder: null,
    preview: (type.startsWith("image/") ? "ready" : "none") as "ready" | "none",
    scan: "off" as const,
  });
  const png = (id: string) => view(id, `${id}.png`, "image/png");
  const pdf = view("p", "report.pdf", "application/pdf");
  const zip = view("z", "archive.zip", "application/zip");

  it("names the badge after what the opening post carries", () => {
    expect(topicFiles(undefined).badge).toBeNull();
    // The thumbnails show the images, so no badge repeats them.
    expect(topicFiles([png("a"), png("b"), png("c")]).badge).toBeNull();
    expect(topicFiles(["a", "b", "c", "d", "e"].map(png)).badge).toEqual({
      icon: "image",
      text: "+2 images",
    });
    expect(topicFiles([pdf]).badge).toEqual({ icon: "file", text: "report.pdf" });
    expect(topicFiles([pdf, zip, pdf, zip]).badge).toEqual({ icon: "file", text: "4 files" });
    expect(topicFiles([png("a"), pdf, png("b")]).badge).toEqual({
      icon: "file",
      text: "report.pdf",
    });
    expect(topicFiles([png("a"), pdf, zip]).badge).toEqual({ icon: "file", text: "2 files" });
    expect(topicFiles([..."abcd"].map(png).concat(pdf)).badge).toEqual({
      icon: "file",
      text: "+1 image, 1 file",
    });
  });

  it("keeps at most 3 thumbnails and every image for the viewer", () => {
    const files = topicFiles(["a", "b", "c", "d", "e"].map(png));
    expect(files.thumbnails.map((f) => f.id)).toEqual(["a", "b", "c"]);
    expect(files.images).toHaveLength(5);
    // The badge opens the viewer at the first image the thumbnails leave out.
    expect(files.firstHidden).toBe(3);
    expect(topicFiles([png("a"), pdf]).firstHidden).toBeNull();
  });
});
