// Builds app.css the way the web app's build does (Tailwind's compiler and scanner, as
// @tailwindcss/turbopack runs them) and checks its selectors for one shape that makes Chrome
// restyle the whole page each time an element is added to or taken out of the body.
//
// That shape is a test of an element's place from the end of its parent (:last-child, :only-child,
// :last-of-type, :nth-last-child(...)) on an element other than the one the rule styles, such as
// `.a > :last-child > .b`. Chrome then restyles every child of a parent whose last child changes,
// with all they hold. Tooltips, menus and popovers add their popup to the end of the body, so on a
// 600-reply thread each one that opened or closed cost 50-60 ms. A test of the styled element itself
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

const FROM_END =
  /^:(last-child|only-child|last-of-type|only-of-type|nth-last-child\(|nth-last-of-type\()/;

/**
 * Whether the selector tests an element's place from the end of its parent on an element that is
 * not the one it styles: a combinator follows that test at its own level or outside it. A :has()
 * argument is skipped (Chrome tracks it on its own), and so is a selector list's other entries.
 */
function testsPlaceFromEndAbove(selector: string): boolean {
  for (let i = 0; i < selector.length; i++) {
    if (selector[i] === "\\") {
      i++;
      continue;
    }
    if (selector.startsWith(":has(", i)) {
      i = closingParen(selector, i + 4);
      continue;
    }
    if (selector[i] === ":" && FROM_END.test(selector.slice(i)) && combinatorFollows(selector, i)) {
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
  it("finds a test of the place from the end only when it is not on the styled element", () => {
    expect(testsPlaceFromEndAbove(".a > :last-child > .b")).toBe(true);
    expect(testsPlaceFromEndAbove(".a > [data-row]:only-child > .b:last-child")).toBe(true);
    expect(testsPlaceFromEndAbove(".b:is(:last-child > *)")).toBe(true);
    expect(testsPlaceFromEndAbove(":is(.a:nth-last-child(2), .c) .b")).toBe(true);
    expect(testsPlaceFromEndAbove(".a > :last-child")).toBe(false);
    expect(testsPlaceFromEndAbove(":where(.space-y-1 > :not(:last-child))")).toBe(false);
    expect(testsPlaceFromEndAbove(".a:last-child:is(.b .c)::before")).toBe(false);
    expect(testsPlaceFromEndAbove(":is(.a:last-child, .b > .c)")).toBe(false);
    expect(testsPlaceFromEndAbove("section:not(:has( > div:last-child:empty)) ~ .b")).toBe(false);
    expect(testsPlaceFromEndAbove(".\\[\\&\\>\\:last-child\\]\\:mb-0 > :last-child")).toBe(false);
  });

  it("never tests the place from the end of an element above the one a rule styles", async () => {
    const lists = selectorLists(await buildAppCss());
    expect(lists.length).toBeGreaterThan(1000);
    expect(lists.filter(testsPlaceFromEndAbove)).toEqual([]);
  });
});
