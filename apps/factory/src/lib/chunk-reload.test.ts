import { afterEach, describe, expect, it, vi } from "vitest";

import { isChunkLoadError, loadWhenOnline } from "~/lib/chunk-reload";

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

describe("loadWhenOnline", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function offline() {
    const target = new EventTarget();
    const state = { onLine: false };
    vi.stubGlobal("window", target);
    vi.stubGlobal("navigator", state);
    return {
      backOnline: () => {
        state.onLine = true;
        target.dispatchEvent(new Event("online"));
      },
    };
  }

  it("waits offline, and loads once the browser is back online", async () => {
    const network = offline();
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module: /e.js"))
      .mockResolvedValueOnce("editor");
    let loaded: string | null = null;
    void loadWhenOnline(load).then((value) => {
      loaded = value;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(loaded).toBeNull();
    network.backOnline();
    await vi.waitFor(() => expect(loaded).toBe("editor"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("fails as before while online", async () => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("navigator", { onLine: true });
    await expect(loadWhenOnline(() => Promise.reject(new Error("broken")))).rejects.toThrow(
      "broken",
    );
  });
});
