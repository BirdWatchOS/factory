import { describe, expect, it } from "vitest";

import { sameSitePath } from "./same-site-path";

describe("sameSitePath", () => {
  it("keeps a page on this site with its search and hash", () => {
    expect(sameSitePath("/board")).toBe("/board");
    expect(sameSitePath("/board/main/c/general?thread=5&message=7")).toBe(
      "/board/main/c/general?thread=5&message=7",
    );
    expect(sameSitePath("/chat/abc#end")).toBe("/chat/abc#end");
  });

  it("refuses addresses a browser opens on another site", () => {
    expect(sameSitePath("//evil.example")).toBeUndefined();
    expect(sameSitePath("/\\evil.example")).toBeUndefined();
    expect(sameSitePath("/\\/evil.example")).toBeUndefined();
    expect(sameSitePath("/\t/evil.example")).toBeUndefined();
    expect(sameSitePath("/\n/evil.example")).toBeUndefined();
    expect(sameSitePath("\\/evil.example")).toBeUndefined();
    expect(sameSitePath("https://evil.example/")).toBeUndefined();
    expect(sameSitePath("javascript:alert(1)")).toBeUndefined();
  });

  it("refuses nothing at all", () => {
    expect(sameSitePath(undefined)).toBeUndefined();
    expect(sameSitePath(null)).toBeUndefined();
    expect(sameSitePath("")).toBeUndefined();
  });
});
