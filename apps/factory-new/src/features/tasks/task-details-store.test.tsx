import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const key = "factory:task-details-open";
let values: Map<string, string>;
beforeEach(() => {
  vi.resetModules();
  values = new Map();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => values.set(name, value),
      removeItem: (name: string) => values.delete(name),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("task Details browser preference", () => {
  it("starts closed and persists both toggle directions", async () => {
    const { useTaskDetailsStore: store } = await import("./task-details-store");
    expect(store.getState().open).toBe(false);
    store.getState().toggle();
    expect(JSON.parse(values.get(key)!).state.open).toBe(true);
    store.getState().toggle();
    expect(JSON.parse(values.get(key)!).state.open).toBe(false);
  });

  it("restores the saved value only on rehydrate and keeps the server snapshot closed", async () => {
    values.set(key, JSON.stringify({ state: { open: true }, version: 0 }));
    const { useTaskDetailsStore: store } = await import("./task-details-store");
    expect(store.getState().open).toBe(false);
    await store.persist.rehydrate();
    expect(store.getState().open).toBe(true);
    function Snapshot() {
      const open = store((state) => state.open);
      return <button aria-expanded={open}>Details</button>;
    }
    expect(renderToStaticMarkup(<Snapshot />)).toContain('aria-expanded="false"');
  });
});
