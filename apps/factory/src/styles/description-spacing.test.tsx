// The task description editor draws every block with the read-only view's margins, so nothing
// moves when the editor takes over (chat.css, "The task description editor"). The read-only view's
// margins come from three places: Streamdown's classes on each block, markdown.tsx's root classes
// (MARKDOWN_RHYTHM) and the .chat-markdown rules in chat.css. This test reads all three, and the
// editor's rules in chat.css, and compares the margins each kind of block gets in each place: at
// the top level, in a quote and in a list item. The tests run without a browser, so it follows
// the cascade itself: where two editor rules set the same margin, it checks that the later one
// wins by its real specificity (or, at equal specificity, by coming later in chat.css). It also
// checks that every other rule that reaches into the editor (the chat composer's .composer-tiptap
// rules, Tiptap's own CSS) loses to the editor's rules wherever it applies.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "chat.css"), "utf8");

/** Whether a rule sets a block margin. */
function setsMargin(declarations: Record<string, string>): boolean {
  return Object.keys(declarations).some((property) =>
    /^margin(?:$|-top|-bottom|-block)/.test(property),
  );
}

/**
 * The style rules outside at-rules, by selector (whitespace collapsed). Rules with the same
 * selector merge, a later one's declarations over an earlier one's. `positions` gets each
 * selector's place in the file: its last rule that sets a margin, else its first.
 */
function styleRules(
  text: string,
  positions = new Map<string, number>(),
): Map<string, Record<string, string>> {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = new Map<string, Record<string, string>>();
  let at = 0;
  let index = 0;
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
      for (const selector of splitSelectors(prelude)) {
        rules.set(selector, { ...rules.get(selector), ...declarations });
        if (!positions.has(selector) || setsMargin(declarations)) positions.set(selector, index);
      }
      index++;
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

/** Each chat.css selector's place in the file: a later rule wins at equal specificity. */
const order = new Map<string, number>();
const rules = styleRules(css, order);

type Specificity = readonly [number, number, number];

/** The end of the name that starts at `at` (a class, a type, a pseudo-class). */
function nameEnd(selector: string, at: number): number {
  let end = at;
  while (end < selector.length && /[\w-]/.test(selector[end]!)) end++;
  return end;
}

/** The index of the ")" that closes the "(" at `at`. */
function closing(selector: string, at: number): number {
  let depth = 0;
  for (let index = at; index < selector.length; index++) {
    if (selector[index] === "(") depth++;
    else if (selector[index] === ")" && --depth === 0) return index;
  }
  throw new Error(`Unbalanced parentheses in ${selector}`);
}

function compare(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

const PSEUDO_ELEMENTS = new Set(["before", "after", "marker", "first-line", "first-letter"]);

/**
 * A selector's specificity, as Selectors Level 4 counts it: ids; classes, attributes and
 * pseudo-classes; types and pseudo-elements. :is(), :not() and :has() count their most specific
 * argument, :where() counts nothing.
 */
function specificity(selector: string): Specificity {
  const count = [0, 0, 0];
  let at = 0;
  while (at < selector.length) {
    const char = selector[at]!;
    if (char === "#") {
      count[0]!++;
      at = nameEnd(selector, at + 1);
    } else if (char === ".") {
      count[1]!++;
      at = nameEnd(selector, at + 1);
    } else if (char === "[") {
      count[1]!++;
      at = selector.indexOf("]", at) + 1;
    } else if (char === ":" && selector[at + 1] === ":") {
      count[2]!++;
      at = nameEnd(selector, at + 2);
    } else if (char === ":") {
      const end = nameEnd(selector, at + 1);
      const name = selector.slice(at + 1, end);
      if (selector[end] === "(") {
        const close = closing(selector, end);
        const inner = selector.slice(end + 1, close);
        at = close + 1;
        if (name === "where") continue;
        if (name === "is" || name === "not" || name === "has") {
          const best = splitSelectors(inner)
            .map(specificity)
            .reduce((a, b) => (compare(a, b) >= 0 ? a : b));
          best.forEach((value, index) => (count[index]! += value));
        } else {
          count[1]!++;
        }
      } else {
        count[PSEUDO_ELEMENTS.has(name) ? 2 : 1]!++;
        at = end;
      }
    } else if (/[a-zA-Z]/.test(char)) {
      count[2]!++;
      at = nameEnd(selector, at);
    } else {
      at++;
    }
  }
  return [count[0]!, count[1]!, count[2]!];
}

/** Whether chat.css rule `a` wins over rule `b` where both match: specificity, then order. */
function outranks(a: string, b: string): boolean {
  const by = compare(specificity(a), specificity(b));
  if (by !== 0) return by > 0;
  return (order.get(a) ?? -1) > (order.get(b) ?? -1);
}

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

/** A chat.css rule's margins, with the rule's selector. */
interface Layer extends Margins {
  selector: string;
}

/** The margins a chat.css rule sets. */
function cssMargins(selector: string): Layer {
  const key = selector.replace(/\s+/g, " ").trim();
  const declarations = rules.get(key);
  if (!declarations) throw new Error(`chat.css has no rule for ${selector}`);
  const out: Layer = { selector: key };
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

/**
 * The editor's margins from its rules, given in the order the test says they win: each rule that
 * sets a margin an earlier one set must really win over it in chat.css.
 */
function editorCascade(...layers: Layer[]): Required<Margins> {
  layers.forEach((later, index) => {
    for (const earlier of layers.slice(0, index)) {
      const overlap =
        (later.top !== undefined && earlier.top !== undefined) ||
        (later.bottom !== undefined && earlier.bottom !== undefined);
      if (overlap && !outranks(later.selector, earlier.selector)) {
        throw new Error(`${later.selector} does not win over ${earlier.selector}`);
      }
    }
  });
  return cascade(...layers);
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

// The chat.css rules for the chat composer (.composer-tiptap) that also reach into the editor, and
// the editor rules that win over each of them in every place it can match there. A block in the
// editor is either a top-level block or a child of a quote, a list item or a checklist item's
// text; a pre can also be the code in a code block's frame.
const TOP = `${EDITOR} > *`;
const IN = `${EDITOR} :where(blockquote, li:not([data-checked]), li[data-checked] > div) > *`;
const CODE_PRE = `:is(.chat-markdown, .description-editor) [data-streamdown="code-block"] pre`;
const COMPOSER: Record<string, string[]> = {
  ".composer-tiptap ul": [TOP, IN],
  ".composer-tiptap ol": [TOP, IN],
  ".composer-tiptap blockquote": [TOP, IN],
  ".composer-tiptap pre": [TOP, IN, CODE_PRE],
  ".composer-tiptap :is(h1, h2, h3, h4, h5, h6)": [TOP, IN],
  ".composer-tiptap hr": [TOP, IN],
  ".composer-tiptap p": [TOP, IN],
  ".composer-tiptap > :first-child": [`${EDITOR} > :first-child`],
  ".composer-tiptap :is(h1, h2, h3, h4, h5, h6):first-child": [
    `${EDITOR} > :first-child`,
    `${EDITOR} ${INSIDE} > :is(h1, h2, h3, h4, h5, h6)`,
  ],
  ".composer-tiptap > :last-child": [`${EDITOR} > :last-child`],
  ":is(.chat-markdown, .composer-tiptap) li > :is(ul, ol)": [`${EDITOR} ${ITEM} > :is(ul, ol)`],
};

describe("specificity", () => {
  it("counts as Selectors Level 4 does", () => {
    expect(specificity(".composer-tiptap ul")).toEqual([0, 1, 1]);
    expect(specificity(".composer-tiptap :is(h1, h2):first-child")).toEqual([0, 2, 1]);
    expect(specificity(`${EDITOR} :where(blockquote, li:not([data-checked])) > *`)).toEqual([
      0, 2, 0,
    ]);
    expect(specificity(`${EDITOR} ${INSIDE} > hr`)).toEqual([0, 3, 3]);
    expect(specificity('.x ul[data-type="taskList"] li > label::after')).toEqual([0, 2, 4]);
  });
});

describe("the description editor's block margins", () => {
  it("are the read-only view's at the top level", () => {
    // Headings, lists, checklists, quotes, code blocks and rules.
    expect(editorCascade(editor.top)).toEqual(readOnly.top);
    expect(editorCascade(editor.top, editor.topParagraph)).toEqual(
      cascade(readOnly.top, readOnly.paragraph),
    );
    expect(editorCascade(editor.top, editor.topRaw)).toEqual(cascade(readOnly.top, readOnly.table));
    expect(editor.first.top).toBe(readOnly.first.top);
    expect(editor.last.bottom).toBe(readOnly.last.bottom);
    // The gap the trace caught: a checklist, then a code block (margins merge into the larger).
    const gap = (margins: Required<Margins>) => Math.max(margins.bottom, margins.top);
    expect(gap(editorCascade(editor.top))).toBe(gap(readOnly.top));
  });

  it("are the read-only view's in a quote", () => {
    for (const heading of streamdown.heading) {
      expect(editorCascade(editor.inside, editor.heading)).toEqual(cascade(heading));
      expect(editorCascade(editor.inside, editor.heading, editor.after)).toEqual(
        cascade(heading, readOnly.after),
      );
    }
    for (const block of [streamdown.blockquote, streamdown.code]) {
      expect(editorCascade(editor.inside, editor.blockquoteOrCode)).toEqual(cascade(block));
      expect(editorCascade(editor.inside, editor.blockquoteOrCode, editor.after)).toEqual(
        cascade(block, readOnly.after),
      );
    }
    expect(editorCascade(editor.inside, editor.rule)).toEqual(cascade(streamdown.rule));
    expect(editorCascade(editor.inside, editor.rule, editor.after)).toEqual(
      cascade(streamdown.rule, readOnly.after),
    );
    expect(editorCascade(editor.inside, editor.quoteParagraph)).toEqual(
      cascade(readOnly.paragraph),
    );
    expect(editorCascade(editor.inside, editor.raw)).toEqual(cascade(readOnly.table));
    expect(editorCascade(editor.inside)).toEqual(cascade(streamdown.list));
  });

  it("are the read-only view's in a list item", () => {
    // A list item's paragraphs are inline in the read-only view, so they have no margin.
    expect(streamdown.item).toContain("[&>p]:inline");
    expect(editorCascade(editor.inside)).toEqual({ top: 0, bottom: 0 });
    expect(editorCascade(editor.inside, editor.nestedList)).toEqual(cascade(readOnly.nestedList));
    const heading = streamdown.heading[1]!;
    expect(editorCascade(editor.inside, editor.heading, editor.after, editor.itemLast)).toEqual(
      cascade(heading, readOnly.after, readOnly.itemLast),
    );
    expect(editorCascade(editor.inside, editor.blockquoteOrCode, editor.itemFirst)).toEqual(
      cascade(streamdown.code, readOnly.itemFirst),
    );
    expect(editorCascade(editor.inside, editor.rule, editor.after)).toEqual(
      cascade(streamdown.rule, readOnly.after),
    );
    expect(editor.betweenItems.top).toBe(readOnly.betweenItems.top);
  });

  it("are all compared here", () => {
    const margins = [...rules].filter(
      ([selector, declarations]) =>
        selector.includes(".description-editor") && setsMargin(declarations),
    );
    expect(margins.map(([selector]) => selector).filter((s) => !COMPARED.has(s))).toEqual([]);
  });

  it("win over the chat composer's rules wherever those reach into the editor", () => {
    const reaching = [...rules]
      .filter(
        ([selector, declarations]) =>
          selector.includes(".composer-tiptap") &&
          !selector.includes(".description-editor") &&
          setsMargin(declarations),
      )
      .map(([selector]) => selector);
    // A new composer rule that sets a margin needs its winners listed above.
    expect(reaching.toSorted()).toEqual(Object.keys(COMPOSER).toSorted());
    for (const [selector, winners] of Object.entries(COMPOSER)) {
      const theirs = cssMargins(selector);
      for (const winner of winners) {
        const ours = cssMargins(winner);
        // The winner sets every margin the composer rule sets, and wins over it.
        if (theirs.top !== undefined) expect(ours.top, `${winner} sets margin-top`).toBeDefined();
        if (theirs.bottom !== undefined) {
          expect(ours.bottom, `${winner} sets margin-bottom`).toBeDefined();
        }
        expect(outranks(winner, selector), `${winner} wins over ${selector}`).toBe(true);
      }
    }
  });

  it("are set nowhere else: no other style sheet and no Tiptap CSS spaces the editor's blocks", () => {
    const sheets = [
      ...readdirSync(here).map((name) => join(here, name)),
      ...readdirSync(join(here, "../../../../packages/ui/src/styles")).map((name) =>
        join(here, "../../../../packages/ui/src/styles", name),
      ),
    ].filter((path) => path.endsWith(".css") && !path.endsWith("/chat.css"));
    expect(sheets.length).toBeGreaterThan(0);
    for (const path of sheets) {
      for (const [selector, declarations] of styleRules(readFileSync(path, "utf8"))) {
        if (!setsMargin(declarations)) continue;
        expect(selector, path).not.toMatch(/composer-tiptap|description-editor|ProseMirror/);
      }
    }
    // Tiptap injects its own CSS into the page; its margins are for its own markers only.
    const tiptap = readFileSync(
      join(here, "../../node_modules/@tiptap/core/dist/index.js"),
      "utf8",
    );
    const injected = /const style = `([^`]*)`/.exec(tiptap)?.[1];
    expect(injected).toBeDefined();
    const spaced = [...styleRules(injected!)]
      .filter(([, declarations]) => setsMargin(declarations))
      .map(([selector]) => selector);
    expect(spaced.toSorted()).toEqual([".ProseMirror-gapcursor", "img.ProseMirror-separator"]);
  });
});
