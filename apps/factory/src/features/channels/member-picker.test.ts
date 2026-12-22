import { describe, expect, it } from "vitest";

import { typedText } from "./member-picker";

const key = (k: string, mods: Partial<Record<"ctrlKey" | "altKey" | "metaKey", boolean>> = {}) => ({
  key: k,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe("typing on the To: button", () => {
  it("starts the search with a typed letter, digit or symbol", () => {
    expect(typedText(key("m"))).toBe("m");
    expect(typedText(key("M"))).toBe("M");
    expect(typedText(key("7"))).toBe("7");
    expect(typedText(key("@"))).toBe("@");
    expect(typedText(key("é"))).toBe("é");
    // Option on a Mac, and AltGr (Ctrl with Alt) elsewhere, type characters too.
    expect(typedText(key("ø", { altKey: true }))).toBe("ø");
    expect(typedText(key("@", { ctrlKey: true, altKey: true }))).toBe("@");
  });

  it("leaves Space, named keys and shortcuts to the button and the page", () => {
    expect(typedText(key(" "))).toBeNull();
    expect(typedText(key("Enter"))).toBeNull();
    expect(typedText(key("ArrowDown"))).toBeNull();
    expect(typedText(key("Tab"))).toBeNull();
    expect(typedText(key("k", { metaKey: true }))).toBeNull();
    expect(typedText(key("k", { ctrlKey: true }))).toBeNull();
  });
});
