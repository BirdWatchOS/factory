// The message fast path: plain text renders the same markup with or without the Markdown parser,
// and the lazy code highlighter matches the real one. No DOM package is installed, so markup is
// compared with react-dom/server.
import {
  isPlainText,
  PlainMarkdown,
  RichMarkdown,
} from "@birdwatch/factory-ui/src/components/markdown";
import {
  CODE_LANGUAGES,
  lazyCodeHighlighter,
  loadCodeHighlighter,
} from "@birdwatch/factory-ui/src/components/markdown-code";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const renderers = {
  origin: "https://factory.test",
  renderMention: (actor: string) => <span data-mention={actor}>@{actor}</span>,
  renderThreadLink: (number: number) => <a href={`?thread=${number}`}>#{number}</a>,
  className: "min-w-0 text-sm leading-relaxed",
};

const rich = (text: string) =>
  renderToStaticMarkup(<RichMarkdown {...renderers}>{text}</RichMarkdown>);
const plain = (text: string) =>
  renderToStaticMarkup(<PlainMarkdown {...renderers}>{text}</PlainMarkdown>);

const PLAIN = [
  "hello world",
  "line one\nline two",
  "para one\n\npara two",
  "a\n\n\n\nb",
  "\nleading newline",
  "trailing newline\n",
  "hi @[user:toan] see #12",
  "@[user:toan+claude] can you look at #3, #4 and #5?",
  "#12 is done",
  "C#12 and /docs#12 and #12px stay text",
  "#0 is not a thread",
  "Tom & Jerry: 5 > 3, is it? yes: 2 = 2",
  "emoji 🎉 time, and a 👍🏽",
  "שלום עולם",
  "price: 5$ (about 4€)",
  "email-like @toan but no domain",
  "",
];

const NOT_PLAIN = [
  "**bold**",
  "*italic*",
  "snake_case",
  "~~gone~~",
  "`code`",
  "[link](https://x.test)",
  "<b>html</b>",
  "2 < 4",
  "a | b",
  "a\\b",
  "AT&amp;T",
  "- item",
  "+ item",
  "* item",
  "1. one",
  "2) two",
  "> quote",
  "# Heading",
  "Title\n===",
  "Title\n---",
  "    indented code",
  "a  \nb",
  "trailing space ",
  "see https://x.test",
  "see http://x.test",
  "www.example.com",
  "mail a@b.co",
  "@[user:a_b] hi",
  "@[*x*] hi",
  "windows\r\nline",
];

describe("isPlainText", () => {
  it.each(PLAIN)("plain: %j", (text) => {
    expect(isPlainText(text)).toBe(true);
  });
  it.each(NOT_PLAIN)("Markdown: %j", (text) => {
    expect(isPlainText(text)).toBe(false);
  });
});

describe("PlainMarkdown", () => {
  it.each(PLAIN)("renders the markup Streamdown renders: %j", (text) => {
    expect(plain(text)).toBe(rich(text));
  });

  it("renders mentions and thread links", () => {
    expect(plain("hi @[user:toan] see #12")).toContain(
      '<p>hi <span data-mention="user:toan">@user:toan</span> see <a href="?thread=12">#12</a></p>',
    );
  });
});

describe("line breaks", () => {
  it("keeps a single newline inside the paragraph (chat.css shows it with pre-line)", () => {
    expect(rich("line1\nline2")).toContain("<p>line1\nline2</p>");
  });

  it("drops the newline after a hard break, so it is one break, not two", () => {
    expect(rich("line1  \nline2")).toContain("<p>line1<br/>line2</p>");
    expect(rich("**a**  \n#12")).toContain('<br/><a href="?thread=12">#12</a>');
  });
});

describe("code blocks", () => {
  it("render the same block before the highlighter loads", () => {
    const html = rich("```ts\nconst a = 1\n```");
    expect(html).toContain('data-streamdown="code-block"');
    expect(html).toContain("const a = 1");
  });

  it("answers supportsLanguage like the real plugin, without loading it", () => {
    expect(lazyCodeHighlighter.supportsLanguage("ts")).toBe(true);
    expect(lazyCodeHighlighter.supportsLanguage(" JavaScript ")).toBe(true);
    expect(lazyCodeHighlighter.supportsLanguage("no-such-language" as "ts")).toBe(false);
  });

  it("lists the languages the real plugin highlights", async () => {
    const real = await loadCodeHighlighter();
    expect([...CODE_LANGUAGES].toSorted()).toEqual(real.getSupportedLanguages().toSorted());
    expect(lazyCodeHighlighter.getThemes()).toEqual(real.getThemes());
  });

  it("hands highlighting to the real plugin and calls back with tokens", async () => {
    const options = {
      code: "const answer = 42;",
      language: "js" as const,
      themes: lazyCodeHighlighter.getThemes(),
    };
    const tokens = await new Promise<unknown>((resolve) => {
      const now = lazyCodeHighlighter.highlight(options, resolve);
      if (now) resolve(now);
    });
    expect(tokens).toMatchObject({ tokens: expect.any(Array) });
  });
});
