import { describe, expect, it } from "vitest";

import {
  escapeMarkdownText,
  hasUnsupportedMarkdown,
  looksLikeMarkdown,
  tidyMarkdown,
  unsupportedMarkdown,
} from "./markdown";

describe("escapeMarkdownText", () => {
  it("leaves ordinary text alone", () => {
    for (const text of [
      "snake_case_name and a_b",
      "fish & chips",
      "x < y and y > x",
      "2 * 3 = 6",
      "~/projects",
      "about ~5 minutes",
      "see https://example.com/a_b*c_d",
      "a [note] in brackets",
    ]) {
      expect(escapeMarkdownText(text)).toBe(text);
    }
  });

  it("escapes what would turn into formatting", () => {
    expect(escapeMarkdownText("*bold*")).toBe("\\*bold\\*");
    expect(escapeMarkdownText("_word_")).toBe("\\_word\\_");
    expect(escapeMarkdownText("`code`")).toBe("\\`code\\`");
    expect(escapeMarkdownText("~~gone~~")).toContain("\\~");
    // Two single tildes could strike the text between them.
    expect(escapeMarkdownText("~a and ~b")).toBe("\\~a and \\~b");
    expect(escapeMarkdownText("[text](https://x.com)")).toBe("\\[text](https://x.com)");
    expect(escapeMarkdownText("<div>")).toBe("\\<div>");
    expect(escapeMarkdownText("&amp;")).toBe("\\&amp;");
  });

  it("escapes block markers only at the start of a line", () => {
    expect(escapeMarkdownText("# title")).toBe("\\# title");
    expect(escapeMarkdownText("- item")).toBe("\\- item");
    expect(escapeMarkdownText("1. item")).toBe("1\\. item");
    expect(escapeMarkdownText("> quote")).toBe("\\> quote");
    expect(escapeMarkdownText("issue #4 - done")).toBe("issue #4 - done");
  });

  it("escapes a backslash before punctuation", () => {
    expect(escapeMarkdownText("a\\*b")).toBe("a\\\\\\*b");
    expect(escapeMarkdownText("C:\\Users")).toBe("C:\\Users");
  });
});

describe("tidyMarkdown", () => {
  it("collapses runs of blank lines and trims the ends", () => {
    expect(tidyMarkdown("\n\na\n\n\n\nb\n\n")).toBe("a\n\nb");
  });

  it("keeps blank lines inside code fences", () => {
    const fenced = "```\na\n\n\n\nb\n```";
    expect(tidyMarkdown(fenced)).toBe(fenced);
  });

  it("turns a link whose text is its address into the bare address", () => {
    expect(tidyMarkdown("see [https://x.com/a](https://x.com/a)")).toBe("see https://x.com/a");
    expect(tidyMarkdown("[docs](https://x.com)")).toBe("[docs](https://x.com)");
  });

  it("drops line-break spaces at the end of a paragraph, not inside code", () => {
    expect(tidyMarkdown("a  \n  \nb")).toBe("a\n\nb");
    expect(tidyMarkdown("a  \nb  ")).toBe("a  \nb");
    expect(tidyMarkdown("```\nx  \n\ny\n```")).toBe("```\nx  \n\ny\n```");
  });

  it("drops the lines the serializer writes for empty paragraphs", () => {
    expect(tidyMarkdown("a\n\n&nbsp;\n\n&nbsp;\n\nb")).toBe("a\n\nb");
  });
});

describe("looksLikeMarkdown", () => {
  it("spots formatting", () => {
    expect(looksLikeMarkdown("some **bold** text")).toBe(true);
    expect(looksLikeMarkdown("- one\n- two")).toBe(true);
    expect(looksLikeMarkdown("```\ncode\n```")).toBe(true);
  });

  it("ignores plain text", () => {
    expect(looksLikeMarkdown("hello world")).toBe(false);
    expect(looksLikeMarkdown("snake_case_name")).toBe(false);
  });

  it("refuses text the editor cannot hold", () => {
    expect(looksLikeMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe(false);
  });
});

describe("hasUnsupportedMarkdown", () => {
  it("finds checklists", () => {
    expect(hasUnsupportedMarkdown("- [x] done\n- [ ] todo")).toBe(true);
    expect(hasUnsupportedMarkdown("1. [X] shipped")).toBe(true);
    expect(unsupportedMarkdown("| a | b |\n|---|---|\n- [ ] x")).toEqual(["a table", "checkboxes"]);
    expect(hasUnsupportedMarkdown("- [link](https://x.dev)")).toBe(false);
    expect(hasUnsupportedMarkdown("see [x] here")).toBe(false);
  });

  it("finds tables and pictures", () => {
    expect(hasUnsupportedMarkdown("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(true);
    expect(hasUnsupportedMarkdown("look ![diagram](https://x.com/d.png)")).toBe(true);
    expect(hasUnsupportedMarkdown("a | b")).toBe(false);
    expect(hasUnsupportedMarkdown("plain text")).toBe(false);
  });
});
