// Code blocks that scroll sideways are keyboard regions (packages/ui scroll-region.ts).
import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import {
  applyScrollRegion,
  codeRegionLabel,
  markScrollRegion,
  scrolls,
  type ScrollMetrics,
} from "@birdwatch/factory-ui/src/components/scroll-region";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const FITS: ScrollMetrics = {
  overflowX: "auto",
  overflowY: "visible",
  scrollWidth: 300,
  clientWidth: 300,
  scrollHeight: 80,
  clientHeight: 80,
};

/** An element with just what markScrollRegion reads and writes. */
function element(sizes: Partial<ScrollMetrics> = {}) {
  const attributes = new Map<string, string>();
  const writes: string[] = [];
  return {
    attributes,
    /** Every attribute set or removed, in order. */
    writes,
    scrollWidth: sizes.scrollWidth ?? 300,
    clientWidth: sizes.clientWidth ?? 300,
    scrollHeight: sizes.scrollHeight ?? 80,
    clientHeight: sizes.clientHeight ?? 80,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      writes.push(`set ${name}`);
      attributes.set(name, value);
    },
    removeAttribute: (name: string) => {
      writes.push(`remove ${name}`);
      attributes.delete(name);
    },
    hasAttribute: (name: string) => attributes.has(name),
  };
}

function mark(target: ReturnType<typeof element>, tabbable = true, overflowX = "auto") {
  markScrollRegion(target as unknown as HTMLElement, "Code, ts", tabbable, {
    overflowX,
    overflowY: "auto",
  });
}

describe("scrolls", () => {
  it("is true for content wider or taller than a box that scrolls", () => {
    expect(scrolls({ ...FITS, scrollWidth: 420 })).toBe(true);
    expect(scrolls({ ...FITS, overflowY: "auto", scrollHeight: 600, clientHeight: 400 })).toBe(
      true,
    );
  });

  it("is false when the content fits, the box does not scroll, or for a pixel of rounding", () => {
    expect(scrolls(FITS)).toBe(false);
    expect(scrolls({ ...FITS, scrollWidth: 301 })).toBe(false);
    expect(scrolls({ ...FITS, overflowX: "hidden", scrollWidth: 420 })).toBe(false);
    expect(scrolls({ ...FITS, overflowX: "visible", scrollWidth: 420 })).toBe(false);
  });
});

describe("codeRegionLabel", () => {
  it("names the region after the code's language", () => {
    expect(codeRegionLabel("ts")).toBe("Code, ts");
    expect(codeRegionLabel("")).toBe("Code");
    expect(codeRegionLabel(null)).toBe("Code");
  });
});

describe("markScrollRegion", () => {
  it("makes a block that scrolls a named region in the tab order", () => {
    const pre = element({ scrollWidth: 420 });
    mark(pre);
    expect(Object.fromEntries(pre.attributes)).toEqual({
      "data-scroll-region": "",
      role: "region",
      "aria-label": "Code, ts",
      tabindex: "0",
    });
  });

  it("keeps it out of the tab order when asked (the editor has focus)", () => {
    const pre = element({ scrollWidth: 420 });
    mark(pre);
    mark(pre, false);
    expect(pre.attributes.has("tabindex")).toBe(false);
    expect(pre.attributes.get("role")).toBe("region");
  });

  it("takes it all away once the block fits", () => {
    const pre = element({ scrollWidth: 420 });
    mark(pre);
    pre.scrollWidth = 300;
    mark(pre);
    expect(pre.attributes.size).toBe(0);
  });

  it("leaves alone a block it did not mark", () => {
    const pre = element();
    pre.attributes.set("role", "presentation");
    mark(pre);
    expect(Object.fromEntries(pre.attributes)).toEqual({ role: "presentation" });
  });
});

describe("applyScrollRegion", () => {
  it("writes nothing when the region is already as it should be", () => {
    const pre = element();
    const target = pre as unknown as HTMLElement;
    applyScrollRegion(target, "Code, ts", true);
    expect(pre.writes).toHaveLength(4);
    pre.writes.length = 0;
    applyScrollRegion(target, "Code, ts", true);
    applyScrollRegion(target, "Code, ts", true);
    expect(pre.writes).toEqual([]);
  });

  it("writes only what changed", () => {
    const pre = element();
    const target = pre as unknown as HTMLElement;
    applyScrollRegion(target, "Code, ts", true);
    pre.writes.length = 0;
    applyScrollRegion(target, "Code, js", true);
    expect(pre.writes).toEqual(["set aria-label"]);
    pre.writes.length = 0;
    applyScrollRegion(target, "Code, js", true, false);
    applyScrollRegion(target, "Code, js", true, false);
    expect(pre.writes).toEqual(["remove tabindex"]);
  });

  it("writes nothing for a block that does not scroll and was never marked", () => {
    const pre = element();
    applyScrollRegion(pre as unknown as HTMLElement, "Code, ts", false);
    expect(pre.writes).toEqual([]);
  });
});

describe("the read-only view's code blocks", () => {
  const renderers = { origin: "https://factory.test", renderMention: (actor: string) => actor };

  it("are found through their Markdown root, which Streamdown gives the data- attribute", () => {
    const html = renderToStaticMarkup(
      <RichMarkdown {...renderers}>{"```ts\nconst a = 1;\n```"}</RichMarkdown>,
    );
    expect(html).toMatch(/^<div data-code-regions="[^"]+" class="[^"]*chat-markdown/);
  });

  it("leave text without code as it was", () => {
    const html = renderToStaticMarkup(<RichMarkdown {...renderers}>{"**bold**"}</RichMarkdown>);
    expect(html).not.toContain("data-code-regions");
  });
});
