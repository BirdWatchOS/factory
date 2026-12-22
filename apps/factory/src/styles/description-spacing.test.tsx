// The task description editor draws every block with the read-only view's margins, so nothing
// moves when the editor takes over (chat.css, "The task description editor"). The read-only view's
// margins come from three places: Streamdown's classes on each block, markdown.tsx's root classes
// (MARKDOWN_RHYTHM) and the .chat-markdown rules in chat.css. This test reads all three, and the
// editor's rules in chat.css, and compares the margins each kind of block gets in each place: at
// the top level, in a quote and in a list item. It follows the cascade by hand, rule by rule in
// the order they win, since the tests run without a browser.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "chat.css"), "utf8");

/** The style rules outside at-rules, by selector (whitespace collapsed). */
function styleRules(text: string): Map<string, Record<string, string>> {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = new Map<string, Record<string, string>>();
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf("{", at);
    if (open === -1) break;
    const prelude = source.slice(at, open).trim();
    let depth = 1;
    let end = open + 1;
    for (; end < source.length && depth > 0; end++) {
      if (source[end] === "{") depth++;
      else if (source[end] === "}") depth--;
    }
    const body = source.slice(open + 1, end - 1);
    if (!prelude.startsWith("@")) {
      // Declarations at the rule's own level: nested blocks (@variant dark) left out.
      const own = body.replace(/[^{};]*\{[^}]*\}/g, "");
      const declarations: Record<string, string> = {};
      for (const part of own.split(";")) {
        const colon = part.indexOf(":");
        if (colon === -1) continue;
        declarations[part.slice(0, colon).trim()] = part.slice(colon + 1).trim();
      }
      for (const selector of splitSelectors(prelude)) rules.set(selector, declarations);
    }
    at = end;
  }
  return rules;
}

/** A selector list's selectors, split at its top-level commas, whitespace collapsed. */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    const char = list[index];
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) {
      out.push(list.slice(start, index));
      start = index + 1;
    }
  }
  out.push(list.slice(start));
  return out.map((selector) => selector.replace(/\s+/g, " ").trim());
}

const rules = styleRules(css);

interface Margins {
  top?: number;
  bottom?: number;
}

function px(value: string): number {
  if (value === "0") return 0;
  const match = /^(-?[\d.]+)(px|rem)$/.exec(value);
  if (!match) throw new Error(`Not a length: ${value}`);
  return Number(match[1]) * (match[2] === "rem" ? 16 : 1);
}

/** The margins a chat.css rule sets. */
function cssMargins(selector: string): Margins {
  const declarations = rules.get(selector.replace(/\s+/g, " ").trim());
  if (!declarations) throw new Error(`chat.css has no rule for ${selector}`);
  const out: Margins = {};
  for (const [property, value] of Object.entries(declarations)) {
    const parts = value.split(/\s+/);
    if (property === "margin") {
      out.top = px(parts[0]!);
      out.bottom = px(parts[2] ?? parts[0]!);
    } else if (property === "margin-block") {
      out.top = px(parts[0]!);
      out.bottom = px(parts[1] ?? parts[0]!);
    } else if (property === "margin-top" || property === "margin-block-start") {
      out.top = px(value);
    } else if (property === "margin-bottom" || property === "margin-block-end") {
      out.bottom = px(value);
    }
  }
  return out;
}

/** The margins Tailwind margin classes set (my-4, mt-6, mb-2!), on Tailwind's 4px spacing. */
function classMargins(classes: readonly string[]): Margins {
  const out: Margins = {};
  for (const name of classes) {
    const match = /^m([ytb])-(\d+(?:\.\d+)?)!?$/.exec(name);
    if (!match) continue;
    const size = Number(match[2]) * 4;
    if (match[1] !== "b") out.top = size;
    if (match[1] !== "t") out.bottom = size;
  }
  return out;
}

/** The margins that win: each later rule overrides what it sets. */
function cascade(...layers: Margins[]): Required<Margins> {
  const out = { top: 0, bottom: 0 };
  for (const layer of layers) {
    if (layer.top !== undefined) out.top = layer.top;
    if (layer.bottom !== undefined) out.bottom = layer.bottom;
  }
  return out;
}

// ---------- the read-only view ----------

const SAMPLE = `# Heading 1

## Heading 2

### Heading 3

#### Heading 4

##### Heading 5

###### Heading 6

A paragraph.

> A quote.

---

- An item

| a | b |
| - | - |
| x | y |

\`\`\`ts
const a = 1;
\`\`\`
`;

const html = renderToStaticMarkup(
  <RichMarkdown origin="https://factory.test" renderMention={(actor) => actor}>
    {SAMPLE}
  </RichMarkdown>,
);

function decode(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<");
}

/** The classes of the first element Streamdown draws that matches `opening` (its tag's start). */
function classesOf(opening: RegExp): string[] {
  const tag = new RegExp(`${opening.source}[^>]*>`).exec(html)?.[0];
  if (!tag) throw new Error(`The read-only view has no ${opening.source}`);
  const value = /class="([^"]*)"/.exec(tag)?.[1] ?? "";
  return decode(value).split(/\s+/).filter(Boolean);
}

const root = classesOf(/<div[^>]*class="[^"]*chat-markdown/);

/** A margin class on the read-only view's root, by its variant ("[&_p]"), as margins. */
function rootRule(variant: string): Margins {
  const names = root.filter((name) => name.startsWith(`${variant}:`));
  if (names.length === 0) throw new Error(`The read-only view's root has no ${variant}: class`);
  return classMargins(names.map((name) => name.slice(variant.length + 1)));
}

const streamdown = {
  heading: [1, 2, 3, 4, 5, 6].map((level) => classMargins(classesOf(new RegExp(`<h${level}`)))),
  blockquote: classMargins(classesOf(/<blockquote/)),
  rule: classMargins(classesOf(/<hr/)),
  code: classMargins(classesOf(/<div[^>]*data-streamdown="code-block"/)),
  list: classMargins(classesOf(/<ul/)),
  item: classesOf(/<li/),
};

const readOnly = {
  top: cascade(cssMargins(".chat-markdown > *"), cssMargins(".chat-markdown > * + *")),
  first: rootRule("[&>:first-child]"),
  last: rootRule("[&>:last-child]"),
  paragraph: rootRule("[&_p]"),
  table: rootRule("[&_[data-streamdown=table-wrapper]]"),
  after: cssMargins(
    ".chat-markdown :is(li, blockquote) > * + :is(p, pre, blockquote, table, div, h1, h2, h3, h4, h5, h6, hr)",
  ),
  nestedList: cssMargins(":is(.chat-markdown, .composer-tiptap) li > :is(ul, ol)"),
  itemFirst: rootRule("[&_li>:first-child]"),
  itemLast: rootRule("[&_li>:last-child]"),
  betweenItems: rootRule("[&_li+li]"),
};

// ---------- the editor ----------

const EDITOR = ".description-editor.composer-tiptap";
const INSIDE = ":is(blockquote, li:not([data-checked]), li[data-checked] > div)";
const ITEM = ":is(li:not([data-checked]), li[data-checked] > div)";

const editor = {
  top: cssMargins(`${EDITOR} > *`),
  topParagraph: cssMargins(`${EDITOR} > p`),
  topRaw: cssMargins(`${EDITOR} > .description-raw`),
  first: cssMargins(`${EDITOR} > :first-child`),
  last: cssMargins(`${EDITOR} > :last-child`),
  inside: cssMargins(
    `${EDITOR} :where(blockquote, li:not([data-checked]), li[data-checked] > div) > *`,
  ),
  heading: cssMargins(`${EDITOR} ${INSIDE} > :is(h1, h2, h3, h4, h5, h6)`),
  blockquoteOrCode: cssMargins(`${EDITOR} ${INSIDE} > :is(blockquote, .description-code-block)`),
  rule: cssMargins(`${EDITOR} ${INSIDE} > hr`),
  raw: cssMargins(`${EDITOR} ${INSIDE} > .description-raw`),
  after: cssMargins(
    `${EDITOR} ${INSIDE} > * + :is(h1, h2, h3, h4, h5, h6, blockquote, .description-code-block, hr)`,
  ),
  quoteParagraph: cssMargins(`${EDITOR} blockquote > p`),
  nestedList: cssMargins(`${EDITOR} ${ITEM} > :is(ul, ol)`),
  itemFirst: cssMargins(`${EDITOR} ${ITEM} > :first-child`),
  itemLast: cssMargins(`${EDITOR} ${ITEM} > :last-child`),
  betweenItems: cssMargins(`${EDITOR} li + li`),
};

/** The editor's rules this test compares, and the few that set a margin for another reason. */
const COMPARED = new Set(
  [
    `${EDITOR} > *`,
    `${EDITOR} > p`,
    `${EDITOR} > .description-raw`,
    `${EDITOR} > :first-child`,
    `${EDITOR} > :last-child`,
    `${EDITOR} :where(blockquote, li:not([data-checked]), li[data-checked] > div) > *`,
    `${EDITOR} ${INSIDE} > :is(h1, h2, h3, h4, h5, h6)`,
    `${EDITOR} ${INSIDE} > :is(blockquote, .description-code-block)`,
    `${EDITOR} ${INSIDE} > hr`,
    `${EDITOR} ${INSIDE} > .description-raw`,
    `${EDITOR} ${INSIDE} > * + :is(h1, h2, h3, h4, h5, h6, blockquote, .description-code-block, hr)`,
    `${EDITOR} blockquote > p`,
    `${EDITOR} ${ITEM} > :is(ul, ol)`,
    `${EDITOR} ${ITEM} > :first-child`,
    `${EDITOR} ${ITEM} > :last-child`,
    `${EDITOR} li + li`,
    // The code block's frame inside its node view's wrapper, which takes the block's margins.
    `.description-editor [data-streamdown="code-block"]`,
    `:is(.chat-markdown, .description-editor) [data-streamdown="code-block"] pre`,
    // The checklist's real checkbox, unseen over the drawn one, and the drawn tick.
    `.description-editor ul[data-type="taskList"] li > label > input`,
    `.description-editor ul[data-type="taskList"] li[data-checked="true"] > label::after`,
  ].map((selector) => selector.replace(/\s+/g, " ")),
);

describe("the description editor's block margins", () => {
  it("are the read-only view's at the top level", () => {
    // Headings, lists, checklists, quotes, code blocks and rules.
    expect(cascade(editor.top)).toEqual(readOnly.top);
    expect(cascade(editor.top, editor.topParagraph)).toEqual(
      cascade(readOnly.top, readOnly.paragraph),
    );
    expect(cascade(editor.top, editor.topRaw)).toEqual(cascade(readOnly.top, readOnly.table));
    expect(editor.first.top).toBe(readOnly.first.top);
    expect(editor.last.bottom).toBe(readOnly.last.bottom);
    // The gap the trace caught: a checklist, then a code block (margins merge into the larger).
    const gap = (margins: Required<Margins>) => Math.max(margins.bottom, margins.top);
    expect(gap(cascade(editor.top))).toBe(gap(readOnly.top));
  });

  it("are the read-only view's in a quote", () => {
    for (const heading of streamdown.heading) {
      expect(cascade(editor.inside, editor.heading)).toEqual(cascade(heading));
      expect(cascade(editor.inside, editor.heading, editor.after)).toEqual(
        cascade(heading, readOnly.after),
      );
    }
    for (const block of [streamdown.blockquote, streamdown.code]) {
      expect(cascade(editor.inside, editor.blockquoteOrCode)).toEqual(cascade(block));
      expect(cascade(editor.inside, editor.blockquoteOrCode, editor.after)).toEqual(
        cascade(block, readOnly.after),
      );
    }
    expect(cascade(editor.inside, editor.rule)).toEqual(cascade(streamdown.rule));
    expect(cascade(editor.inside, editor.rule, editor.after)).toEqual(
      cascade(streamdown.rule, readOnly.after),
    );
    expect(cascade(editor.inside, editor.quoteParagraph)).toEqual(cascade(readOnly.paragraph));
    expect(cascade(editor.inside, editor.raw)).toEqual(cascade(readOnly.table));
    expect(cascade(editor.inside)).toEqual(cascade(streamdown.list));
  });

  it("are the read-only view's in a list item", () => {
    // A list item's paragraphs are inline in the read-only view, so they have no margin.
    expect(streamdown.item).toContain("[&>p]:inline");
    expect(cascade(editor.inside)).toEqual({ top: 0, bottom: 0 });
    expect(cascade(editor.inside, editor.nestedList)).toEqual(cascade(readOnly.nestedList));
    const heading = streamdown.heading[1]!;
    expect(cascade(editor.inside, editor.heading, editor.after, editor.itemLast)).toEqual(
      cascade(heading, readOnly.after, readOnly.itemLast),
    );
    expect(cascade(editor.inside, editor.blockquoteOrCode, editor.itemFirst)).toEqual(
      cascade(streamdown.code, readOnly.itemFirst),
    );
    expect(cascade(editor.inside, editor.rule, editor.after)).toEqual(
      cascade(streamdown.rule, readOnly.after),
    );
    expect(editor.betweenItems.top).toBe(readOnly.betweenItems.top);
  });

  it("are all compared here", () => {
    const margins = [...rules].filter(
      ([selector, declarations]) =>
        selector.includes(".description-editor") &&
        Object.keys(declarations).some((property) =>
          /^margin(?:$|-top|-bottom|-block)/.test(property),
        ),
    );
    expect(margins.map(([selector]) => selector).filter((s) => !COMPARED.has(s))).toEqual([]);
  });
});
