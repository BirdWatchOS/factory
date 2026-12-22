// The description editor's code block: a wide line scrolls only the code, and the line numbers
// beside it stay put. No DOM package is installed, so the node view's markup is drawn with
// react-dom/server and its classes are checked. The `.composer-tiptap pre` rule in chat.css also
// makes the pre scroll; a class check cannot see that rule, so a change to it needs a look in a
// browser.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CodeBlockView, skipRegionsOnTab } from "./code-block-view";

const CODE =
  "const a = 1;\nexport function wide() { return 'a line much wider than the block'; }\n";

function draw(): string {
  const editor = { isFocused: false, on() {}, off() {} };
  const props = { node: { attrs: { language: "ts" }, textContent: CODE }, editor, getPos: () => 0 };
  // The view reads only these props when drawn on the server.
  return renderToStaticMarkup(
    <CodeBlockView {...(props as never as Parameters<typeof CodeBlockView>[0])} />,
  );
}

/** The class list of the first element whose opening tag matches `tag`. */
function classesOf(html: string, tag: RegExp): string[] {
  const opening = html.match(new RegExp(`<${tag.source}[^>]*>`))?.[0] ?? "";
  return (opening.match(/class="([^"]*)"/)?.[1] ?? "").split(/\s+/).filter(Boolean);
}

describe("the description editor's code block", () => {
  it("scrolls its code in the pre, and the body around it never scrolls", () => {
    const html = draw();
    const body = classesOf(html, /div[^>]*data-streamdown="code-block-body"/);
    expect(body).toContain("overflow-x-clip");
    expect(body).not.toContain("overflow-x-auto");
    // The pre may shrink below its widest line, so it scrolls instead of widening the row.
    expect(classesOf(html, /pre\b/)).toEqual(
      expect.arrayContaining(["min-w-0", "flex-1", "overflow-x-auto"]),
    );
  });

  it("draws the line numbers beside the pre, not in it, so they never scroll with the code", () => {
    const html = draw();
    const pre = html.slice(html.indexOf("<pre"), html.indexOf("</pre>"));
    expect(pre).not.toContain("text-muted-foreground/50");
    const row = html.match(/<div class="flex">([\s\S]*)<\/div><\/div><\/div>$/)?.[1] ?? "";
    const numbers = row.slice(0, row.indexOf("<pre"));
    expect(numbers).toContain('aria-hidden="true" class="shrink-0');
    // One number for each line, the empty last line too.
    expect([...numbers.matchAll(/>(\d+)<\/span>/g)].map((match) => match[1])).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  it("never spell-checks its code", () => {
    // HTML attribute names have no case: the DOM reads spellCheck as spellcheck.
    expect(draw()).toMatch(/<pre[^>]*spellcheck="false"/i);
  });

  it("takes its tab stops out of the tab order for one Tab press in the editor", () => {
    const stop = () => {
      const attributes = new Map<string, string>();
      return {
        getAttribute: (name: string) => attributes.get(name) ?? null,
        setAttribute: (name: string, value: string) => void attributes.set(name, value),
      };
    };
    const [region, plain] = [stop(), stop()];
    region.setAttribute("tabindex", "0");
    const restore = skipRegionsOnTab([region, plain] as never as HTMLElement[]);
    expect(region.getAttribute("tabindex")).toBe("-1");
    // An element with no tab stop gets none.
    expect(plain.getAttribute("tabindex")).toBeNull();
    restore();
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(plain.getAttribute("tabindex")).toBeNull();
  });
});
