// Code blocks that scroll sideways are keyboard regions (packages/ui scroll-region.ts).
import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import {
  applyScrollRegion,
  codeRegionLabel,
  markScrollRegion,
  regionLabelOf,
  scrolls,
  type ScrollMetrics,
  takeOver,
} from "@birdwatch/factory-ui/src/components/scroll-region";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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

  it("names where the block is and counts blocks of one language there, so names differ", () => {
    expect(codeRegionLabel("ts", "This version")).toBe("Code, ts, This version");
    expect(codeRegionLabel("ts", "Before")).toBe("Code, ts, Before");
    expect(codeRegionLabel("ts", "Before", 2)).toBe("Code 2, ts, Before");
    expect(codeRegionLabel(null, "Before")).toBe("Code, Before");
  });
});

/** A page of fake elements, with just what regionLabelOf reads: attributes, closest, the page. */
function page() {
  const all: FakeNode[] = [];
  const doc = {
    querySelectorAll: (selector: string) => all.filter((node) => node.matches(selector)),
  };
  class FakeNode {
    constructor(
      readonly attributes: Record<string, string>,
      readonly parent: FakeNode | null = null,
    ) {
      all.push(this);
    }
    readonly ownerDocument = doc;
    getAttribute(name: string) {
      return this.attributes[name] ?? null;
    }
    matches(selector: string) {
      const [, name, value] = selector.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/)!;
      const key = name!;
      return value === undefined ? key in this.attributes : this.attributes[key] === value;
    }
    closest(selector: string): FakeNode | null {
      return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
    }
  }
  /** A code block of `language` in `place` (or in none), and the pre that scrolls in it. */
  const block = (language: string, place?: FakeNode) => {
    const wrapper = new FakeNode(
      { "data-streamdown": "code-block", "data-language": language },
      place ?? null,
    );
    return new FakeNode({}, wrapper) as unknown as Element;
  };
  const place = (name: string) => new FakeNode({ "data-code-place": name });
  return { block, place };
}

describe("regionLabelOf", () => {
  it("names each code region on the page apart: two replies' blocks by who wrote them", () => {
    const { block, place } = page();
    const first = block("ts", place("Maya, 10:42"));
    const second = block("ts", place("Ana, 10:44"));
    expect(regionLabelOf(first)).toBe("Code, ts, Maya, 10:42");
    expect(regionLabelOf(second)).toBe("Code, ts, Ana, 10:44");
  });

  it("numbers blocks of one language in the same place, or in no place", () => {
    const { block, place } = page();
    const reply = place("Maya, 10:42");
    const again = place("Maya, 10:42");
    const [a, b, c] = [block("ts", reply), block("ts", reply), block("ts", again)];
    expect([a, b, c].map(regionLabelOf)).toEqual([
      "Code 1, ts, Maya, 10:42",
      "Code 2, ts, Maya, 10:42",
      "Code 3, ts, Maya, 10:42",
    ]);
    const [d, e, f] = [block("ts"), block("ts"), block("sh")];
    expect([d, e, f].map(regionLabelOf)).toEqual(["Code 1, ts", "Code 2, ts", "Code, sh"]);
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

/** A code block's body, as Streamdown draws it, with what takeOver reads and writes. */
function body(connected = true) {
  return {
    isConnected: connected,
    scrollLeft: 0,
    scrollTop: 0,
    tabbable: false,
    matches: (selector: string) => selector.includes("code-block-body"),
    hasAttribute(name: string) {
      return name === "tabindex" && this.tabbable;
    },
    focus: vi.fn(),
  };
}

/** A block holding `scroller` (its new body, drawn again with the highlighter's colours). */
function codeBlock(scroller: ReturnType<typeof body>) {
  return { matches: () => false, querySelectorAll: () => [scroller] };
}

describe("a code block drawn again with its colours", () => {
  const page = { tagName: "BODY" };
  type Args = Parameters<typeof takeOver>;

  it("keeps the scroll position the old body had", () => {
    const old = body(false);
    const now = body();
    const block = codeBlock(now) as unknown as Args[0];
    const kept = takeOver(
      block,
      { element: old as unknown as HTMLElement, left: 32, top: 0 },
      null,
      page as unknown as Element,
      page as unknown as Element,
      () => {},
    );
    expect(now.scrollLeft).toBe(32);
    expect(kept.scrolled?.element).toBe(now);
  });

  it("gives the new body keyboard focus when the old one had it", () => {
    const old = body(false);
    const now = body();
    const block = codeBlock(now) as unknown as Args[0];
    const kept = takeOver(
      block,
      undefined,
      { block, element: old as unknown as HTMLElement },
      page as unknown as Element,
      page as unknown as Element,
      () => {
        now.tabbable = true;
      },
    );
    expect(now.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(kept.focused).toBe(now);
  });

  it("leaves focus alone once it has moved somewhere else", () => {
    const old = body(false);
    const now = body();
    const block = codeBlock(now) as unknown as Args[0];
    const elsewhere = { tagName: "BUTTON" } as unknown as Element;
    const kept = takeOver(
      block,
      undefined,
      { block, element: old as unknown as HTMLElement },
      elsewhere,
      page as unknown as Element,
      () => {
        now.tabbable = true;
      },
    );
    expect(now.focus).not.toHaveBeenCalled();
    expect(kept.focused).toBeNull();
  });
});
