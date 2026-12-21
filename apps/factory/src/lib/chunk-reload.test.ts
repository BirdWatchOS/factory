import { describe, expect, it } from "vitest";

import { isChunkLoadError } from "~/lib/chunk-reload";

describe("isChunkLoadError", () => {
  it("recognises failed code-file loads", () => {
    expect(
      isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /a.js")),
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("board_not_found"))).toBe(false);
    expect(isChunkLoadError("Failed to fetch dynamically imported module")).toBe(false);
  });
});
