// Saving a description as you type: the waits, one save at a time, merging on a conflict, pausing
// on an overlap or a refusal, and what is kept on this device.
import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEBOUNCE_MS,
  DescriptionSaver,
  draftKey,
  KEEPALIVE_MAX_BYTES,
  MAX_WAIT_MS,
  offerStoredDraft,
  readStoredDraft,
  type SaveArgs,
  type SaveStatus,
  type SaverOptions,
} from "./use-description-save";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

function conflict(text: string, revision: number) {
  return new BoardError({
    code: "revision_conflict",
    status: 409,
    message: "Someone changed it.",
    current: { id: "12", text, revision, editedBy: "user:maya", editedAt: 1 },
  } as never);
}

function setup(overrides: Partial<SaverOptions> = {}) {
  const sent: SaveArgs[] = [];
  const left: SaveArgs[] = [];
  const statuses: SaveStatus[] = [];
  const replaced: string[] = [];
  const storage = memoryStorage();
  let revision = 1;
  const send = vi.fn(async (args: SaveArgs) => {
    sent.push(args);
    revision += 1;
    return {
      description: { id: "12", text: args.text, revision, editedBy: "user:toan", editedAt: 2 },
      version: "v",
    };
  });
  const saver = new DescriptionSaver({
    board: "main",
    id: "12",
    session: "s1",
    base: { text: "Hello", revision: 1 },
    send,
    sendOnLeave: (args) => left.push(args),
    replaceText: (text) => replaced.push(text),
    onStatus: (status) => statuses.push(status),
    storage,
    ...overrides,
  });
  return { saver, sent, left, statuses, replaced, storage, send };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DescriptionSaver", () => {
  it("saves 800 ms after the last change, once", async () => {
    const { saver, sent } = setup();
    saver.change("Hello w");
    await vi.advanceTimersByTimeAsync(500);
    saver.change("Hello world");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.map((args) => [args.text, args.revision, args.session])).toEqual([
      ["Hello world", 1, "s1"],
    ]);
    expect(saver.revision).toBe(2);
    expect(saver.current.kind).toBe("saved");
  });

  it("saves at least every 5 s while typing goes on", async () => {
    const { saver, sent } = setup();
    for (let at = 0; at < MAX_WAIT_MS; at += 400) {
      saver.change(`Hello ${at}`);
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(sent.length).toBe(1);
  });

  it("saves on flush (blur, Escape) at once", async () => {
    const { saver, sent } = setup();
    saver.change("Hello there");
    await saver.flush();
    expect(sent.map((args) => args.text)).toEqual(["Hello there"]);
  });

  it("keeps one save in flight and sends what changed next", async () => {
    let release: () => void = () => {};
    const { saver, sent } = setup({
      send: (args) => {
        sent.push(args);
        return new Promise((resolve) => {
          release = () =>
            resolve({
              description: {
                id: "12",
                text: args.text,
                revision: sent.length + 1,
                editedBy: null,
                editedAt: null,
              },
              version: "v",
            });
        });
      },
    });
    const sentList = sent;
    saver.change("One");
    const first = saver.flush();
    saver.change("One two");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(sentList.map((args) => args.text)).toEqual(["One"]);
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(sentList.map((args) => [args.text, args.revision])).toEqual([
      ["One", 1],
      ["One two", 2],
    ]);
    release();
    await vi.advanceTimersByTimeAsync(0);
  });

  it("merges a save refused because someone saved meanwhile, with no dialog", async () => {
    const base = "- [ ] Ship it";
    let calls = 0;
    const { saver, sent, replaced } = setup({
      base: { text: base, revision: 1 },
      send: async (args) => {
        sent.push(args);
        calls += 1;
        if (calls === 1) throw conflict("- [x] Ship it", 5);
        return {
          description: { id: "12", text: args.text, revision: 6, editedBy: null, editedAt: null },
          version: "v",
        };
      },
    });
    saver.change(`${base}\n\nNotes`);
    await saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(replaced).toEqual(["- [x] Ship it\n\nNotes"]);
    expect(sent.map((args) => [args.text, args.revision])).toEqual([
      ["- [ ] Ship it\n\nNotes", 1],
      ["- [x] Ship it\n\nNotes", 5],
    ]);
    expect(saver.current.kind).toBe("saved");
  });

  it("pauses on changes to the same lines and asks; Keep mine saves over theirs", async () => {
    let calls = 0;
    const { saver, sent } = setup({
      send: async (args) => {
        sent.push(args);
        calls += 1;
        if (calls === 1) throw conflict("Hello Maya", 4);
        return {
          description: { id: "12", text: args.text, revision: 5, editedBy: null, editedAt: null },
          version: "v",
        };
      },
    });
    saver.change("Hello Toan");
    await saver.flush();
    expect(saver.current).toMatchObject({ kind: "conflict", mine: "Hello Toan" });
    // Autosave is paused: typing sends nothing.
    saver.change("Hello Toan!");
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS * 2);
    expect(sent.length).toBe(1);
    saver.keepMine();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((args) => [args.text, args.revision])).toEqual([
      ["Hello Toan", 1],
      ["Hello Toan!", 4],
    ]);
  });

  it("Use theirs loads their text and saves nothing", async () => {
    const { saver, sent, replaced } = setup({
      send: async (args) => {
        sent.push(args);
        throw conflict("Hello Maya", 4);
      },
    });
    saver.change("Hello Toan");
    await saver.flush();
    saver.useTheirs();
    expect(replaced).toEqual(["Hello Maya"]);
    expect(saver.dirty).toBe(false);
    expect(saver.revision).toBe(4);
  });

  it("stops on a refusal that saving again cannot fix, keeping the draft", async () => {
    const { saver, sent, storage } = setup({
      send: async (args) => {
        sent.push(args);
        throw new BoardError({ code: "forbidden", status: 403, message: "No." } as never);
      },
    });
    saver.change("Hello again");
    await saver.flush();
    expect(saver.current).toMatchObject({ kind: "refused", reason: "forbidden" });
    saver.change("Hello again!");
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(sent.length).toBe(1);
    expect(readStoredDraft("main", "12", storage)?.text).toBe("Hello again!");
  });

  it("goes offline on a network failure and tries again", async () => {
    let calls = 0;
    const { saver, sent } = setup({
      send: async (args) => {
        sent.push(args);
        calls += 1;
        if (calls === 1) throw new TypeError("Failed to fetch");
        return {
          description: { id: "12", text: args.text, revision: 2, editedBy: null, editedAt: null },
          version: "v",
        };
      },
    });
    saver.change("Hello offline");
    await saver.flush();
    expect(saver.current.kind).toBe("offline");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent.length).toBe(2);
    expect(saver.current.kind).toBe("saved");
  });

  it("keeps the unsaved draft on this device until the server confirms it", async () => {
    const { saver, storage } = setup();
    saver.change("Hello draft");
    expect(JSON.parse(storage.items.get(draftKey("main", "12"))!)).toMatchObject({
      text: "Hello draft",
      baseRevision: 1,
      baseText: "Hello",
    });
    await saver.flush();
    expect(storage.items.has(draftKey("main", "12"))).toBe(false);
  });

  it("sends with keepalive on leaving, unless the body is too big for it", () => {
    const { saver, left, storage } = setup();
    saver.change("Short");
    saver.leave();
    expect(left.map((args) => args.text)).toEqual(["Short"]);
    const big = "x".repeat(KEEPALIVE_MAX_BYTES + 1);
    saver.change(big);
    saver.leave();
    expect(left.length).toBe(1);
    expect(readStoredDraft("main", "12", storage)?.text).toBe(big);
  });

  it("takes another person's newer text only when nothing is unsaved", () => {
    const { saver } = setup();
    expect(
      saver.serverChanged({
        id: "12",
        text: "Theirs",
        revision: 2,
        editedBy: null,
        editedAt: null,
      }),
    ).toBe("Theirs");
    saver.change("Mine");
    expect(
      saver.serverChanged({
        id: "12",
        text: "Theirs 2",
        revision: 3,
        editedBy: null,
        editedAt: null,
      }),
    ).toBeNull();
  });

  it("sends a restore with the version it restores", async () => {
    const { saver, sent } = setup();
    await saver.restore("Old text", "version-1");
    expect(sent.map((args) => [args.text, args.restoredFrom])).toEqual([["Old text", "version-1"]]);
  });
});

describe("offerStoredDraft", () => {
  const server = { id: "12", text: "Saved", revision: 3, editedBy: null, editedAt: null };
  it("offers a draft that differs from the server's text", () => {
    expect(
      offerStoredDraft({ text: "Draft", baseRevision: 3, baseText: "Saved", at: 1 }, server),
    ).toBe(true);
    expect(
      offerStoredDraft({ text: "Saved", baseRevision: 3, baseText: "Saved", at: 1 }, server),
    ).toBe(false);
    expect(offerStoredDraft(null, server)).toBe(false);
  });
});
