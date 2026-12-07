import { describe, expect, it } from "vitest";

import { isChunkLoadError, reloadOnceForChunkLoadError } from "~/lib/chunk-reload";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

describe("reloadOnceForChunkLoadError", () => {
  it("reloads once per build", () => {
    const storage = memoryStorage();
    let reloads = 0;
    const reload = () => {
      reloads++;
    };
    expect(reloadOnceForChunkLoadError(() => storage, reload, "build-a")).toBe(true);
    expect(reloadOnceForChunkLoadError(() => storage, reload, "build-a")).toBe(false);
    expect(reloadOnceForChunkLoadError(() => storage, reload, "build-b")).toBe(true);
    expect(reloads).toBe(2);
  });

  it("does not reload without storage", () => {
    let reloads = 0;
    const broken = () => {
      throw new Error("blocked");
    };
    expect(reloadOnceForChunkLoadError(broken, () => reloads++, "b")).toBe(false);
    expect(reloads).toBe(0);
  });

  it("recognises failed code-file loads", () => {
    expect(
      isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /a.js")),
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("board_not_found"))).toBe(false);
    expect(isChunkLoadError("Failed to fetch dynamically imported module")).toBe(false);
  });
});
