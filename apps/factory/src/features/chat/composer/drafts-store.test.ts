// Drafts in two tabs: each tab is a fresh copy of the module (its own memory) over one shared
// localStorage. Storage events are delivered by hand, as the browser does to the other tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type DraftsModule = typeof import("./drafts-store");

class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  /** Every write, so a test can deliver it to another tab. */
  log: Array<{ key: string; newValue: string | null }> = [];
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
    this.log.push({ key, newValue: null });
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
    this.log.push({ key, newValue: value });
  }
}

interface Tab {
  drafts: DraftsModule;
  /** Delivers storage writes made since `from` (an index into the log), as storage events. */
  hear: (from: number) => void;
}

let storage: MemoryStorage;
let now = Date.UTC(2026, 11, 7, 12);

async function openTab(): Promise<Tab> {
  const listeners: Array<(event: StorageEvent) => void> = [];
  vi.stubGlobal("window", {
    localStorage: storage,
    addEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === "storage") listeners.push(listener);
    },
    removeEventListener: () => {},
  });
  vi.resetModules();
  const drafts = await import("./drafts-store");
  drafts.ensureDraftsHydrated();
  return {
    drafts,
    hear: (from) => {
      for (const { key, newValue } of storage.log.slice(from)) {
        const event = { key, newValue, storageArea: storage } as unknown as StorageEvent;
        for (const listener of listeners) listener(event);
      }
    },
  };
}

const ENG = "main/c/eng";
const GENERAL = "main/c/general";
const stored = (key: string) => storage.getItem(`factory.draft.${key}`);

beforeEach(() => {
  storage = new MemoryStorage();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 10));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("drafts in two tabs", () => {
  it("one tab's write keeps the other tab's drafts", async () => {
    const a = await openTab();
    const b = await openTab();
    b.drafts.drafts.saveText(ENG, "eng draft");
    // Tab A never heard about #eng and writes #general.
    a.drafts.drafts.saveText(GENERAL, "general draft");
    expect(JSON.parse(stored(ENG)!).markdown).toBe("eng draft");
    expect(JSON.parse(stored(GENERAL)!).markdown).toBe("general draft");
    // When A hears B's write, it has both.
    a.hear(0);
    expect(a.drafts.drafts.get(ENG).markdown).toBe("eng draft");
    expect(a.drafts.drafts.get(GENERAL).markdown).toBe("general draft");
  });

  it("a sent draft does not come back", async () => {
    const a = await openTab();
    a.drafts.drafts.saveText(ENG, "almost sent");
    const b = await openTab();
    expect(b.drafts.drafts.get(ENG).markdown).toBe("almost sent");
    const mark = storage.log.length;
    // B sends it.
    b.drafts.drafts.clearText(ENG);
    expect(JSON.parse(stored(ENG)!)).toMatchObject({ deleted: true });
    // A still holds the old text and writes another draft: #eng stays cleared.
    a.drafts.drafts.saveText(GENERAL, "something else");
    expect(JSON.parse(stored(ENG)!)).toMatchObject({ deleted: true });
    // A hears the send and drops its copy.
    a.hear(mark);
    expect(a.drafts.drafts.get(ENG).markdown).toBe("");
    // A late, older write of the text cannot bring it back.
    const old = {
      markdown: "almost sent",
      mode: "message",
      idempotencyKey: null,
      toolbarOpen: false,
      updatedAt: 1,
    };
    storage.log.push({ key: `factory.draft.${ENG}`, newValue: JSON.stringify(old) });
    b.hear(storage.log.length - 1);
    expect(b.drafts.drafts.get(ENG).markdown).toBe("");
    // A tab opened now does not see it either.
    const c = await openTab();
    expect(c.drafts.drafts.get(ENG).markdown).toBe("");
  });

  it("the newest write wins in every tab", async () => {
    const a = await openTab();
    const b = await openTab();
    const mark = storage.log.length;
    a.drafts.drafts.saveText(ENG, "first");
    b.drafts.drafts.saveText(ENG, "second");
    a.hear(mark);
    b.hear(mark);
    expect(a.drafts.drafts.get(ENG).markdown).toBe("second");
    expect(b.drafts.drafts.get(ENG).markdown).toBe("second");
    expect(a.drafts.useDraftsStore.getState().synced[ENG]).toBe(1);
  });

  it("moves drafts from the old single map", async () => {
    storage.setItem(
      "factory.drafts.v1",
      JSON.stringify({
        state: {
          drafts: {
            [ENG]: {
              markdown: "kept",
              mode: "task",
              idempotencyKey: null,
              toolbarOpen: true,
              updatedAt: now,
            },
            [GENERAL]: {
              markdown: "too old",
              mode: "message",
              idempotencyKey: null,
              toolbarOpen: false,
              updatedAt: now - 31 * 24 * 60 * 60 * 1000,
            },
          },
        },
        version: 1,
      }),
    );
    const a = await openTab();
    expect(a.drafts.drafts.get(ENG)).toMatchObject({
      markdown: "kept",
      mode: "task",
      toolbarOpen: true,
    });
    expect(a.drafts.drafts.get(GENERAL).markdown).toBe("");
    expect(storage.getItem("factory.drafts.v1")).toBeNull();
    expect(JSON.parse(stored(ENG)!).markdown).toBe("kept");
  });
});

describe("parseDraftEntry", () => {
  it("reads drafts and deletions, and drops bad or old ones", async () => {
    const { parseDraftEntry } = await import("./drafts-store");
    expect(parseDraftEntry('{"deleted":true,"updatedAt":5}', 10)).toEqual({
      deleted: true,
      updatedAt: 5,
    });
    expect(parseDraftEntry('{"markdown":"x","updatedAt":5}', 10)).toEqual({
      markdown: "x",
      mode: "message",
      idempotencyKey: null,
      toolbarOpen: false,
      updatedAt: 5,
    });
    expect(parseDraftEntry("not json", 10)).toBeNull();
    expect(parseDraftEntry('{"markdown":"x"}', 10)).toBeNull();
    expect(parseDraftEntry('{"markdown":"x","updatedAt":0}', 31 * 24 * 60 * 60 * 1000)).toBeNull();
  });
});
