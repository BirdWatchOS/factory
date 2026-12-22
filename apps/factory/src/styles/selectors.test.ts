// Builds app.css the way the web app's build does (Tailwind's compiler and scanner, as
// @tailwindcss/turbopack runs them) and checks its selectors for one shape that makes Chrome
// restyle the whole app each time an element is added to or taken out of the body.
//
// That shape is a structural pseudo-class (:first-child, :last-child, :only-child, :nth-*(),
// :*-of-type) before a combinator: a test of an element's place among its siblings on an element
// other than the one the rule styles, such as `.a > :last-child > .b`. When such a test can match
// the app's high containers, a change to their siblings restyles all they hold. The app's root is
// the body's last child, so adding a tooltip or any other element to the body restyled the whole
// app: on dev, on a 600-reply thread, 108-143 ms with one of the three composer banner rules that
// app.css leaves out, 0.2 ms without (docs/webapp/styling.md). A test of the styled element itself
// (`.a > :last-child`) is fine.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "../..");

/** The Tailwind packages the app's CSS loader uses, resolved where that loader finds them. */
const loaderRequire = createRequire(
  createRequire(import.meta.url).resolve("@tailwindcss/turbopack"),
);

interface SourceEntry {
  base: string;
  pattern: string;
  negated: boolean;
}
interface TailwindNode {
  compile(
    css: string,
    options: {
      base: string;
      from: string;
      onDependency: (path: string) => void;
      shouldRewriteUrls: boolean;
    },
  ): Promise<{
    root: "none" | null | { base: string; pattern: string };
    sources: SourceEntry[];
    build(candidates: string[]): string;
  }>;
}
interface TailwindOxide {
  Scanner: new (options: { sources: SourceEntry[] }) => { scan(): string[] };
}

async function buildAppCss(): Promise<string> {
  const { compile } = (await import(loaderRequire.resolve("@tailwindcss/node"))) as TailwindNode;
  const { Scanner } = loaderRequire("@tailwindcss/oxide") as TailwindOxide;
  const file = join(here, "app.css");
  const compiler = await compile(readFileSync(file, "utf8"), {
    base: here,
    from: file,
    onDependency: () => {},
    shouldRewriteUrls: true,
  });
  const root =
    compiler.root === "none"
      ? []
      : compiler.root === null
        ? [{ base: appRoot, pattern: "**/*", negated: false }]
        : [{ ...compiler.root, negated: false }];
  const scanner = new Scanner({ sources: [...root, ...compiler.sources] });
  return compiler.build(scanner.scan());
}

/** Every style rule's selector list, without comments, at-rule preludes or declarations. */
function selectorLists(css: string): string[] {
  const lists: string[] = [];
  let start = 0;
  let depth = 0;
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
    } else if (char === '"' || char === "'") {
      const end = text.indexOf(char, i + 1);
      i = end === -1 ? text.length : end;
    } else if (char === "{") {
      const prelude = text.slice(start, i).trim();
      if (prelude && !prelude.startsWith("@") && !/^(from|to|[\d.]+%)(\s*,|$)/.test(prelude)) {
        // A declaration block holds no selectors; a nested block's prelude follows a `;` or `}`.
        lists.push(prelude.slice(prelude.lastIndexOf(";") + 1).trim());
      }
      depth++;
      start = i + 1;
    } else if (char === "}") {
      depth--;
      start = i + 1;
    } else if (char === ";" && depth > 0) {
      start = i + 1;
    }
  }
  return lists;
}

const STRUCTURAL =
  /^:(first-child|last-child|only-child|first-of-type|last-of-type|only-of-type|nth-child\(|nth-last-child\(|nth-of-type\(|nth-last-of-type\()/;

/**
 * The selectors of that shape that app.css may keep, each checked to match only low in the page,
 * never a high container, with why.
 */
const CHECKED_LOW: Record<string, string> = {
  ".\\[\\&\\>\\[data-composer-banner-row\\]\\:first-child\\>\\[data-slot\\=composer-banner-actions\\]\\>\\[data-slot\\=button\\]\\:last-child\\]\\:rounded-se-\\(--composer-banner-corner-top\\) > [data-composer-banner-row]:first-child > [data-slot=composer-banner-actions] > [data-slot=button]:last-child":
    "The copied composer banner's corner: :first-child tests only a banner row (the attribute in the same compound), a child of the banner. With the built CSS, on a 21,700-element test page with the app as the body's last child, adding an element at the body's end or start, or at a list's start, costs the same with it as without (0-0.1 ms).",
  ".\\[\\&\\>\\:first-child\\>\\[data-composer-banner-row\\]\\:first-child\\>\\[data-slot\\=composer-banner-actions\\]\\>\\[data-slot\\=button\\]\\:last-child\\]\\:rounded-se-\\(--composer-banner-corner-top\\) > :first-child > [data-composer-banner-row]:first-child > [data-slot=composer-banner-actions] > [data-slot=button]:last-child":
    "The same corner when the banner wraps its rows: :first-child tests the banner's own first child and a banner row under it. Measured with the rule above.",
};

/**
 * Whether the selector tests an element's place among its siblings on an element that is not
 * the one it styles: a combinator follows that test at its own level or outside it. A :has()
 * argument is skipped (Chrome tracks it on its own), and so is a selector list's other entries.
 */
function testsPlaceAbove(selector: string): boolean {
  for (let i = 0; i < selector.length; i++) {
    if (selector[i] === "\\") {
      i++;
      continue;
    }
    if (selector.startsWith(":has(", i)) {
      i = closingParen(selector, i + 4);
      continue;
    }
    if (
      selector[i] === ":" &&
      STRUCTURAL.test(selector.slice(i)) &&
      combinatorFollows(selector, i)
    ) {
      return true;
    }
  }
  return false;
}

function closingParen(selector: string, open: number): number {
  let depth = 0;
  for (let i = open; i < selector.length; i++) {
    if (selector[i] === "\\") i++;
    else if (selector[i] === "(") depth++;
    else if (selector[i] === ")" && --depth === 0) return i;
  }
  return selector.length;
}

function combinatorFollows(selector: string, from: number): boolean {
  // Depth relative to the test; below 0 means outside the :is()/:not()/:where() it sits in.
  let depth = 0;
  // A comma at this depth or deeper ends this entry of a selector list: later combinators at that
  // depth belong to another entry.
  let skipUntilBelow: number | null = null;
  for (let i = from + 1; i < selector.length; i++) {
    const char = selector[i]!;
    if (char === "\\") {
      i++;
    } else if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
      if (skipUntilBelow !== null && depth < skipUntilBelow) skipUntilBelow = null;
    } else if (depth <= 0 && skipUntilBelow === null) {
      if (char === ",") {
        skipUntilBelow = depth;
      } else if (char === ">" || char === "+" || char === "~") {
        return true;
      } else if (/\s/.test(char)) {
        const next = selector.slice(i).trimStart()[0];
        const previous = selector.slice(0, i).trimEnd().at(-1);
        if (next && !",)>+~".includes(next) && previous && !",(>+~".includes(previous)) return true;
      }
    }
  }
  return false;
}

describe("app.css selectors", () => {
  it("finds a structural test only when it is not on the styled element", () => {
    expect(testsPlaceAbove(".a > :last-child > .b")).toBe(true);
    expect(testsPlaceAbove(".a > [data-row]:only-child > .b:last-child")).toBe(true);
    expect(testsPlaceAbove(".b:is(:last-child > *)")).toBe(true);
    expect(testsPlaceAbove(":is(.a:nth-last-child(2), .c) .b")).toBe(true);
    expect(testsPlaceAbove(".a > :first-child > .b")).toBe(true);
    expect(testsPlaceAbove(":nth-child(odd) .b")).toBe(true);
    expect(testsPlaceAbove("li:first-of-type + li")).toBe(true);
    expect(testsPlaceAbove(".a > :last-child")).toBe(false);
    expect(testsPlaceAbove(".a > :first-child")).toBe(false);
    expect(testsPlaceAbove(":where(.space-y-1 > :not(:last-child))")).toBe(false);
    expect(testsPlaceAbove(".a:last-child:is(.b .c)::before")).toBe(false);
    expect(testsPlaceAbove(":is(.a:last-child, .b > .c)")).toBe(false);
    expect(testsPlaceAbove("section:not(:has( > div:last-child:empty)) ~ .b")).toBe(false);
    expect(testsPlaceAbove(".\\[\\&\\>\\:last-child\\]\\:mb-0 > :last-child")).toBe(false);
  });

  it("tests no element's place among its siblings above the one a rule styles, unless checked", async () => {
    const lists = selectorLists(await buildAppCss());
    expect(lists.length).toBeGreaterThan(1000);
    const found = lists.filter(testsPlaceAbove);
    expect(found.filter((selector) => !(selector in CHECKED_LOW))).toEqual([]);
    // A checked selector that is gone leaves the list.
    expect(Object.keys(CHECKED_LOW).filter((selector) => !found.includes(selector))).toEqual([]);
  });
});
