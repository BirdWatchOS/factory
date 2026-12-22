// The message fast path: plain text renders the same markup with or without the Markdown parser,
// and the lazy code highlighter matches the real one. No DOM package is installed, so markup is
// compared with react-dom/server.
import { MarkdownCodeBlock } from "@birdwatch/factory-ui/src/components/code-block-frame";
import {
  fileImageHref,
  InlineMarkdown,
  numericColumns,
  isPlainText,
  PlainMarkdown,
  RichMarkdown,
} from "@birdwatch/factory-ui/src/components/markdown";
import {
  CODE_LANGUAGES,
  codeHighlighterReady,
  fencedLanguages,
  highlightNow,
  lazyCodeHighlighter,
  loadCodeHighlighter,
  warmCodeHighlighter,
} from "@birdwatch/factory-ui/src/components/markdown-code";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DescriptionText, MessageText, ThreadLink } from "./message-text";

vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:avery", "Avery Chen"],
      ["user:sofia", "Sofia Alvarez"],
    ]),
}));
vi.stubGlobal("location", { origin: "https://factory.test" });
vi.mock("~/lib/router", () => ({
  Link: ({
    children,
    search,
  }: {
    children: React.ReactNode;
    search: (prev: Record<string, unknown>) => Record<string, unknown>;
  }) => {
    const next = search({ task: 42, message: 43 });
    const params = new URLSearchParams(
      Object.entries(next).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)]],
      ),
    );
    return <a href={`?${params}`}>{children}</a>;
  },
}));

describe("ThreadLink", () => {
  it("clears the selected task and message when opening a thread", () => {
    expect(renderToStaticMarkup(<ThreadLink number={17} />)).toBe('<a href="?thread=17">#17</a>');
  });
});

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

describe("checklists", () => {
  it("name each read-only box after its own item, not its nested items", () => {
    const html = rich("- [x] Ship **it**\n  - [ ] nested");
    expect(html).toContain('aria-label="Ship it"');
    expect(html).toContain('aria-label="nested"');
  });

  it("split a list where its items turn into checklist items, as the editor holds them", () => {
    for (const text of ["- a\n- b\n\n- [ ] c\n- [x] d", "- a\n- [ ] c\n- b"]) {
      const html = rich(text);
      const lists = [...html.matchAll(/<ul([^>]*)>([\s\S]*?)<\/ul>/g)];
      expect(lists.length).toBe(text.includes("- b\n\n") ? 2 : 3);
      for (const [, attributes, items] of lists) {
        const tasks = items?.includes("task-list-item") ?? false;
        // Every item of a list is of one kind, and only a checklist has the checklist class.
        const count = (items?.match(/<li /g) ?? []).length;
        expect((items?.match(/<li [^>]*task-list-item/g) ?? []).length).toBe(tasks ? count : 0);
        expect(attributes?.includes("contains-task-list")).toBe(tasks);
      }
    }
    // A checklist alone stays one list.
    expect(rich("- [ ] a\n- [x] b").match(/<ul/g)).toHaveLength(1);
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
    // GitHub's themes with AA contrast, not the plugin's own github-light and github-dark.
    expect(lazyCodeHighlighter.getThemes()).toEqual([
      "github-light-high-contrast",
      "github-dark-default",
    ]);
    expect(real.getThemes()).toHaveLength(2);
  });

  it("colours every token with 4.5:1 contrast on the code block, light and dark", async () => {
    const code = [
      "// The answer, as a comment",
      "import { thing } from './thing';",
      "export const answer: number = 42;",
      "function add(a: number, b = 'x') {",
      "  return a + b.length + this.total; /* sum */",
      "}",
    ].join("\n");
    type Result = NonNullable<ReturnType<typeof lazyCodeHighlighter.highlight>>;
    const result = await new Promise<Result>((resolve) => {
      const now = lazyCodeHighlighter.highlight(
        { code, language: "ts", themes: lazyCodeHighlighter.getThemes() },
        resolve,
      );
      if (now) resolve(now);
    });
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5]
        .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
      const [high, low] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
      return (high! + 0.05) / (low! + 0.05);
    };
    const tokens = result.tokens.flat().filter((token) => token.content.trim() !== "");
    expect(tokens.length).toBeGreaterThan(10);
    for (const token of tokens) {
      const light = (token.htmlStyle?.color ?? token.color)?.slice(0, 7);
      const dark = token.htmlStyle?.["--shiki-dark"]?.slice(0, 7);
      // zinc-50 (the light code block) and white at 3% on black (the dark one).
      if (light) expect(contrast(light, "#fafafa")).toBeGreaterThanOrEqual(4.5);
      if (dark) expect(contrast(dark, "#080808")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("highlights as the real plugin does", async () => {
    type Result = NonNullable<ReturnType<typeof lazyCodeHighlighter.highlight>>;
    const real = await loadCodeHighlighter();
    for (const [code, language] of [
      ["const answer = 42;\nexport function add(a: number) {\n  return a + 1; // one\n}", "ts"],
      ["SELECT id FROM tasks WHERE done = false;", "sql"],
      ["plain words", "no-such-language"],
    ] as const) {
      const options = {
        code,
        language: language as "ts",
        themes: lazyCodeHighlighter.getThemes(),
      };
      const answer = (plugin: typeof real) =>
        new Promise<Result>((resolve) => {
          const now = plugin.highlight(options, resolve);
          if (now) resolve(now);
        });
      const [ours, theirs] = await Promise.all([answer(lazyCodeHighlighter), answer(real)]);
      expect(ours.tokens).toEqual(theirs.tokens);
      expect([ours.fg, ours.bg, ours.rootStyle]).toEqual([theirs.fg, theirs.bg, theirs.rootStyle]);
    }
  });

  it("highlights at once, once the language and themes have loaded", async () => {
    const themes = lazyCodeHighlighter.getThemes();
    const first = { code: "let warmed = 1;", language: "rust" as const, themes };
    expect(highlightNow(first)).toBeNull();
    await new Promise((resolve) => {
      const now = lazyCodeHighlighter.highlight(first, resolve);
      if (now) resolve(now);
    });
    // Other code in the same language, never asked about before, comes back at once.
    const other = highlightNow({ ...first, code: "fn main() { let x = 2; }" });
    expect(other?.tokens.flat().length).toBeGreaterThan(3);
    expect(lazyCodeHighlighter.highlight({ ...first, code: "struct A;" })).not.toBeNull();
  });

  it("draws a known language in its colours on the first draw", async () => {
    const text = "Before\n\n```go\nvar first = 1\n```";
    expect(rich(text)).not.toContain("--sdm-c:#");
    await new Promise((resolve) => {
      const now = lazyCodeHighlighter.highlight(
        { code: "var other = 2", language: "go", themes: lazyCodeHighlighter.getThemes() },
        resolve,
      );
      if (now) resolve(now);
    });
    // Code it has never seen, in a language it has loaded: coloured in the first markup.
    const html = rich(text);
    expect(html).toContain("--sdm-c:#");
    expect(html).toContain('data-streamdown="code-block-body"');
    expect(html).toContain('data-streamdown="code-block-actions"');
  });

  it("draws a block the highlighter has not loaded as Streamdown does", async () => {
    // Streamdown as the UI package imports it: the web app has no copy of its own.
    const { Streamdown } = (await import(
      /* @vite-ignore */ new URL(
        "../../../../packages/ui/node_modules/streamdown/dist/index.js",
        import.meta.url,
      ).href
    )) as {
      Streamdown: ComponentType<{ mode: "static"; plugins?: object; children: string }>;
    };
    for (const text of [
      "```kotlin\nval a = 1\n\nval b = 2\n```",
      "```kotlin startLine=5\nval a = 1\n```",
      "```kotlin noLineNumbers\nval a = 1\n```",
    ]) {
      const streamdown = renderToStaticMarkup(<Streamdown mode="static">{text}</Streamdown>);
      const ours = renderToStaticMarkup(
        <Streamdown
          mode="static"
          plugins={{
            renderers: [
              {
                language: [...CODE_LANGUAGES],
                component: MarkdownCodeBlock,
              },
            ],
          }}
        >
          {text}
        </Streamdown>,
      );
      // Streamdown also passes the metastring on to the body as an attribute of no use.
      expect(ours).toBe(streamdown.replace(/ metastring="[^"]*"/, ""));
    }
  });

  it("draws a warmed language in its colours on the first draw, with no highlight before", async () => {
    // A language no other test here has loaded.
    const text = 'Intro\n\n```ruby\nputs "warm"\n```';
    const languages = fencedLanguages(text);
    expect(languages).toEqual(["ruby"]);
    expect(codeHighlighterReady(languages)).toBe(false);
    expect(rich(text)).not.toContain("--sdm-c:#");
    const highlight = vi.spyOn(lazyCodeHighlighter, "highlight");
    await warmCodeHighlighter(languages);
    expect(codeHighlighterReady(languages)).toBe(true);
    const html = rich(text);
    expect(html).toContain("--sdm-c:#");
    expect(highlight).not.toHaveBeenCalled();
    highlight.mockRestore();
  });

  it("finds the languages of a text's code blocks", () => {
    expect(
      fencedLanguages("```ts\na\n```\n\n~~~ Python\nb\n~~~\n```\nc\n```\n```nope\n```"),
    ).toEqual(["ts", "python"]);
  });
});

describe("inline message titles", () => {
  it("renders mention chips inside a title link without paragraphs or nested links", () => {
    const html = renderToStaticMarkup(
      <a href="?thread=17">
        <InlineMarkdown {...renderers} renderThreadLink={(number) => `#${number}`}>
          {"@[user:avery] can you approve #17?"}
        </InlineMarkdown>
      </a>,
    );
    expect(html).toContain(
      '<span data-mention="user:avery">@user:avery</span> can you approve #17?',
    );
    expect(html).not.toContain("<p");
    expect(html.match(/<a /g)).toHaveLength(1);
  });
});

describe("Markdown tables", () => {
  it("puts the copy control after the scrollable table", () => {
    const html = rich("| Name | A long last header |\n| --- | --- |\n| Factory | Ready |");
    expect(html).toContain('data-streamdown="table-scroll"');
    expect(html).toContain('data-streamdown="table-controls"');
    expect(html.indexOf("</table>")).toBeLessThan(html.indexOf('data-streamdown="table-controls"'));
    expect(html).toContain('title="Copy table"');
    expect(html).not.toContain('title="Download table"');
  });
});

describe("MessageText inline", () => {
  it.each(["/board/main/c/eng", "https://factory.test/board/main/c/eng"])(
    "keeps internal link %s in the current tab",
    (href) => {
      const html = renderToStaticMarkup(<MessageText inline text={`[channel](${href})`} />);
      expect(html).toContain(`href="${href}"`);
      expect(html).not.toContain("target=");
      expect(html).not.toContain("rel=");
    },
  );

  it("opens external links in a separate tab with opener protection", () => {
    const html = renderToStaticMarkup(<MessageText inline text="[docs](https://example.com)" />);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("keeps Markdown links, emphasis, mentions and thread references without block wrappers", () => {
    const html = renderToStaticMarkup(
      <MessageText inline text={"**Fix** [docs](https://example.com) for @[user:avery] in #17"} />,
    );
    expect(html).toContain("<strong><span>Fix</span></strong>");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('data-slot="mention"');
    expect(html).toContain("@avery");
    expect(html).toContain('href="?thread=17"');
    expect(html).not.toMatch(/<(?:p|div)[ >]/);
  });

  it("renders only the first line and keeps references literal inside code and links", () => {
    const html = renderToStaticMarkup(
      <MessageText inline text={"`#12` [#13](https://example.com)\nBody"} />,
    );
    expect(html).toContain("<code>#12</code>");
    expect(html).not.toContain("?thread=");
    expect(html).not.toContain("Body");
  });

  it("resolves reference links from definitions after the title and body", () => {
    const html = renderToStaticMarkup(
      <MessageText
        inline
        text={
          'Fix [the docs][1] and [guide]\n\nHidden body\n\n[1]: https://example.com "Docs"\n[guide]: https://example.com/guide'
        }
      />,
    );
    expect(html).toContain('href="https://example.com" title="Docs"');
    expect(html).toContain(">the docs</a>");
    expect(html).toContain('href="https://example.com/guide"');
    expect(html).not.toContain("Hidden body");
    expect(html).not.toContain("[1]");
  });

  it("drops a heading marker from the title line", () => {
    const html = renderToStaticMarkup(<MessageText inline text={"## Ship **it**\nBody"} />);
    expect(html).toContain("<strong><span>it</span></strong>");
    expect(html).not.toContain("#");
  });

  it("decodes reference destinations and refuses unsafe reference links", () => {
    const html = renderToStaticMarkup(
      <MessageText
        inline
        text={
          "[safe][1] [unsafe][2] #12\n\n[1]: https://example.com?a=1&amp;b=2\n[2]: javascript&#58;alert"
        }
      />,
    );
    expect(html).toContain('href="https://example.com?a=1&amp;b=2"');
    expect(html).not.toContain("javascript");
    expect(html).not.toContain(">unsafe</a>");
    expect(html).toContain('href="?thread=12"');
  });

  it("does not create links for unsafe destinations or render raw HTML", () => {
    const html = renderToStaticMarkup(
      <MessageText inline text={"[click](javascript:alert) <img src=x onerror=alert(1)>"} />,
    );
    expect(html).not.toContain("href=");
    expect(html).not.toContain("<img");
  });
});

describe("channel description mentions", () => {
  it("reuses message chips for readable handles and stored actor references", () => {
    const html = renderToStaticMarkup(
      <DescriptionText text="Ask @sofia or @[user:avery]." me="user:avery" />,
    );
    expect(html.match(/data-slot="mention"/g)).toHaveLength(2);
    expect(html).toContain("bg-info/10 text-info-foreground");
    expect(html).toContain("bg-warning/20 text-foreground");
    expect(html).toContain("@sofia");
    expect(html).toContain("@avery");
    expect(html).not.toContain("<p");
  });

  it("leaves unknown handles and email addresses as written", () => {
    const html = renderToStaticMarkup(
      <DescriptionText text="Ask @unknown or email help@sofia.example." />,
    );
    expect(html).not.toContain('data-slot="mention"');
    expect(html).toContain("Ask @unknown or email help@sofia.example.");
  });
});

describe("inline entities", () => {
  it("decodes text once and refuses encoded unsafe protocols", () => {
    const html = renderToStaticMarkup(
      <MessageText inline text={"Tom &amp; Jerry [click](javascript&#58;alert)"} />,
    );
    expect(html).toContain("Tom &amp; Jerry");
    expect(html).not.toContain("&amp;amp;");
    expect(html).not.toContain("href=");
  });
});

describe("numeric table columns", () => {
  it("accepts quantities only when every body cell is numeric", () => {
    expect(
      numericColumns([
        ["Paint", "180 ms", "9 kB", "40%", "1.2s"],
        ["Resize", "95 ms", "14 kB", "0%", "2s"],
      ]),
    ).toEqual([false, true, true, true, true]);
  });
  it("rejects blanks, missing cells, mixed text and empty tables", () => {
    expect(
      numericColumns([
        ["1", "2"],
        ["", "Ready"],
      ]),
    ).toEqual([false, false]);
    expect(numericColumns([["1", "2"], ["3"]])).toEqual([true, false]);
    expect(numericColumns([])).toEqual([]);
  });
  it("aligns both headers and quantities but leaves a mixed column alone", () => {
    const html = rich(
      "| Name | Time | Mixed |\n| --- | --- | --- |\n| Paint | 180 ms | 2 |\n| Resize | 6 ms | Ready |",
    );
    expect(html.match(/text-align:right/g)).toHaveLength(3);
    expect(html).not.toContain("font-size:13px");
    expect(html).not.toContain("padding-block:6px");
  });
});

describe("images of the app's own files", () => {
  it("show as plain links, never inline, with their alt text", () => {
    const html = rich("Look: ![screenshot](/api/files/att_aaaaaaaaaaaaaaaa?preview=1) done");
    expect(html).not.toContain("<img");
    expect(html).toContain('href="/api/files/att_aaaaaaaaaaaaaaaa?preview=1"');
    expect(html).toContain(">screenshot</a>");
  });

  it("use the address when there is no alt text, and stay text inside a link", () => {
    expect(rich("![](https://factory.test/api/files/att_aaaaaaaaaaaaaaaa)")).toContain(
      ">/api/files/att_aaaaaaaaaaaaaaaa</a>",
    );
    const linked = rich("[![logo](/api/files/att_aaaaaaaaaaaaaaaa)](https://example.com)");
    expect(linked).not.toContain("<img");
    expect(linked.match(/<a /g)).toHaveLength(1);
    expect(linked).toContain(">logo</a>");
  });

  it("show inline only for the files in inlineFiles (a task description)", () => {
    const html = renderToStaticMarkup(
      <RichMarkdown
        {...renderers}
        inlineFiles={new Set(["att_aaaaaaaaaaaaaaaa"])}
        renderFileImage={(id, alt) => <img alt={alt} data-file={id} />}
      >
        {"![shot](/api/files/att_aaaaaaaaaaaaaaaa) and ![other](/api/files/att_bbbbbbbbbbbbbbbb)"}
      </RichMarkdown>,
    );
    expect(html).toContain('<img alt="shot" data-file="att_aaaaaaaaaaaaaaaa"/>');
    expect(html).toContain('href="/api/files/att_bbbbbbbbbbbbbbbb"');
    expect(html).not.toContain('data-file="att_bbbbbbbbbbbbbbbb"');
  });

  it("leaves other same-origin images alone", () => {
    expect(rich("![x](/emoji/smile.png)")).toContain("<img");
    expect(fileImageHref("https://other.test/api/files/att_x", "https://factory.test")).toBe(null);
    expect(fileImageHref("/api/files/att_x?download=1", "")).toBe("/api/files/att_x?download=1");
  });
});
