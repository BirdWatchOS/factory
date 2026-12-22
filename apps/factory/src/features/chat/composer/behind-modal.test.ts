import { describe, expect, it } from "vitest";

import { behindModal } from "./editor";

// The tests run without a DOM: a page is a tree of fake elements that answer the few questions
// behindModal asks, for selectors of one attribute ("[data-open]").
class FakeElement {
  parent: FakeElement | null = null;
  children: FakeElement[] = [];
  ownerDocument = { body: this as FakeElement };
  isConnected = true;

  constructor(
    private readonly attributes: string[] = [],
    children: FakeElement[] = [],
  ) {
    for (const child of children) this.append(child);
  }

  append(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
    child.adopt(this.ownerDocument);
  }

  private adopt(document: { body: FakeElement }) {
    this.ownerDocument = document;
    for (const child of this.children) child.adopt(document);
  }

  hasAttribute(name: string): boolean {
    return this.attributes.includes(name);
  }

  matches(selector: string): boolean {
    return selector.split(",").some((one) => this.hasAttribute(one.trim().replace(/^\[|\]$/g, "")));
  }

  closest(selector: string): FakeElement | null {
    for (let node: FakeElement | null = this; node; node = node.parent) {
      if (node.matches(selector)) return node;
    }
    return null;
  }

  querySelector(selector: string): FakeElement | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
}

const asElement = (element: FakeElement) => element as unknown as Element;

/** Puts `children` on a page of their own: the body of a document. */
function mount(...children: FakeElement[]): FakeElement {
  return new FakeElement([], children);
}

/** A page: the app (holding the composer) and, beside it, a popup's portal. */
function page({ marked, popup }: { marked: boolean; popup: "open" | "closing" | "gone" }) {
  const composer = new FakeElement();
  const app = new FakeElement(marked ? ["data-base-ui-inert"] : [], [composer]);
  const portal = new FakeElement(
    [],
    popup === "gone" ? [] : [new FakeElement([popup === "open" ? "data-open" : "data-closed"])],
  );
  mount(app, portal);
  return composer;
}

describe("behindModal", () => {
  it("keeps focus out of the page behind an open popup", () => {
    expect(behindModal(asElement(page({ marked: true, popup: "open" })))).toBe(true);
  });

  it("lets focus in when no popup is open, even if a mark was left behind", () => {
    expect(behindModal(asElement(page({ marked: false, popup: "gone" })))).toBe(false);
    expect(behindModal(asElement(page({ marked: true, popup: "gone" })))).toBe(false);
    expect(behindModal(asElement(page({ marked: true, popup: "closing" })))).toBe(false);
  });

  it("keeps focus out of anything inert", () => {
    const composer = new FakeElement();
    mount(new FakeElement(["inert"], [composer]));
    expect(behindModal(asElement(composer))).toBe(true);
  });

  it("answers false for an element no longer on the page", () => {
    const composer = page({ marked: true, popup: "open" });
    composer.isConnected = false;
    expect(behindModal(asElement(composer))).toBe(false);
  });
});
