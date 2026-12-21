// Saving a description as you type: the waits, one save at a time, merging on a conflict, pausing
// on an overlap or a refusal, what is kept on this device, and unsaved text never dropped by
// Restore or Use theirs.
import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEBOUNCE_MS,
  DescriptionSaver,
  draftKey,
  KEEPALIVE_MAX_BYTES,
  MAX_WAIT_MS,
  offerStoredDraft,
  pruneStoredDrafts,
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

  it("Use theirs keeps the draft, with what was typed since, in history, then loads theirs", async () => {
    let session = 1;
    const { saver, sent, replaced } = setup({
      newSession: () => `s${++session}`,
      send: async (args) => {
        sent.push(args);
        throw conflict("Hello Maya", 4);
      },
    });
    saver.change("Hello Toan");
    await saver.flush();
    // Typed while the conflict bar shows: part of the draft that is kept.
    saver.change("Hello Toan, more");
    expect(saver.text).toBe("Hello Toan, more");
    await saver.useTheirs();
    expect(sent.map((args) => [args.text, args.revision, args.session])).toEqual([
      ["Hello Toan", 1, "s1"],
      ["Hello Toan, more", 1, "s1"],
    ]);
    expect(replaced).toEqual(["Hello Maya"]);
    expect(saver.dirty).toBe(false);
    expect(saver.revision).toBe(4);
    // A new session, so a later save never clears that draft from history.
    saver.change("Hello Maya!");
    await saver.flush();
    expect(sent.at(-1)?.session).toBe("s2");
  });

  it("Use theirs changes nothing when the draft cannot be kept", async () => {
    let calls = 0;
    const { saver, replaced } = setup({
      send: async () => {
        calls += 1;
        if (calls === 1) throw conflict("Hello Maya", 4);
        throw new TypeError("Failed to fetch");
      },
    });
    saver.change("Hello Toan");
    await saver.flush();
    await expect(saver.useTheirs()).rejects.toThrow();
    expect(replaced).toEqual([]);
    expect(saver.current.kind).toBe("conflict");
    expect(saver.text).toBe("Hello Toan");
  });

  it("saves unsaved text before a restore, so it stays in history", async () => {
    const { saver, sent } = setup();
    saver.change("Two new paragraphs");
    await saver.restore("Old text", "version-1");
    expect(sent.map((args) => [args.text, args.restoredFrom])).toEqual([
      ["Two new paragraphs", undefined],
      ["Old text", "version-1"],
    ]);
  });

  it("restores nothing when the unsaved text cannot be saved first", async () => {
    const { saver, sent, replaced, storage } = setup({
      send: async (args) => {
        sent.push(args);
        throw new TypeError("Failed to fetch");
      },
    });
    saver.change("Typed offline");
    await expect(saver.restore("Old text", "version-1")).rejects.toThrow(/nothing was restored/);
    expect(replaced).toEqual([]);
    expect(sent.map((args) => args.restoredFrom)).toEqual([undefined]);
    expect(readStoredDraft("main", "12", storage)?.text).toBe("Typed offline");
  });

  it("keeps the draft in history before a restore during a conflict", async () => {
    let calls = 0;
    const { saver, sent } = setup({
      send: async (args) => {
        sent.push(args);
        calls += 1;
        if (calls <= 2) throw conflict("Hello Maya", 4);
        return {
          description: { id: "12", text: args.text, revision: 5, editedBy: null, editedAt: null },
          version: "v",
        };
      },
    });
    saver.change("Hello Toan");
    await saver.flush();
    saver.change("Hello Toan, more");
    await saver.restore("Old text", "version-1");
    expect(sent.map((args) => [args.text, args.revision, args.restoredFrom])).toEqual([
      ["Hello Toan", 1, undefined],
      ["Hello Toan, more", 1, undefined],
      ["Old text", 4, "version-1"],
    ]);
  });

  it("stops on an out-of-date tab instead of retrying as offline", async () => {
    const { saver, sent } = setup({
      send: async (args) => {
        sent.push(args);
        throw new BoardError({ code: "stale_client", status: 409, message: "Reload." } as never);
      },
    });
    saver.change("Hello stale");
    await saver.flush();
    expect(saver.current).toMatchObject({ kind: "refused", reason: "stale" });
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS * 3);
    expect(sent.length).toBe(1);
  });

  it("drops files past the task's limit and saves the text anyway", async () => {
    let added: string[] = ["att_aaaaaaaaaaaaaaaa"];
    const refused: string[] = [];
    let calls = 0;
    const { saver, sent } = setup({
      addFiles: () => (added.length > 0 ? added : undefined),
      onFilesRefused: (message) => {
        refused.push(message);
        added = [];
      },
      send: async (args) => {
        sent.push(args);
        calls += 1;
        if (calls === 1) {
          throw new BoardError({
            code: "too_large",
            status: 413,
            message: "A message can carry up to 10 files.",
          } as never);
        }
        return {
          description: { id: "12", text: args.text, revision: 2, editedBy: null, editedAt: null },
          version: "v",
        };
      },
    });
    saver.change("Hello ![shot](/api/files/att_aaaaaaaaaaaaaaaa)");
    await saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(refused).toEqual(["A message can carry up to 10 files."]);
    expect(sent.map((args) => args.addAttachments)).toEqual([["att_aaaaaaaaaaaaaaaa"], undefined]);
    expect(saver.current.kind).toBe("saved");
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
    const { saver, storage } = setup({ send: () => new Promise(() => {}) });
    saver.change("Hello draft");
    // Written at most once a second while typing goes on, not on every key.
    expect(storage.items.has(draftKey("main", "12"))).toBe(false);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(JSON.parse(storage.items.get(draftKey("main", "12"))!)).toMatchObject({
      text: "Hello draft",
      baseRevision: 1,
      baseText: "Hello",
    });
  });

  it("forgets the draft on this device once the server confirms it", async () => {
    const { saver, storage } = setup();
    saver.change("Hello draft");
    await saver.flush();
    expect(storage.items.has(draftKey("main", "12"))).toBe(false);
  });

  it("reads the editor's text only when a save needs it", async () => {
    let text = "Hello";
    const read = vi.fn(() => text);
    const { saver, sent } = setup({ read });
    for (const next of ["Hello w", "Hello wo", "Hello world"]) {
      text = next;
      saver.change();
    }
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(read).toHaveBeenCalledTimes(1);
    expect(sent.map((args) => args.text)).toEqual(["Hello world"]);
  });

  it("sends with keepalive on leaving, unless the body is too big for it", async () => {
    const { saver, left, sent, storage } = setup();
    saver.change("Short");
    saver.leave();
    expect(left.map((args) => args.text)).toEqual(["Short"]);
    // The waiting save is not sent as well.
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(sent).toEqual([]);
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

describe("pruneStoredDrafts", () => {
  it("forgets description drafts older than a month, and nothing else", () => {
    const items = new Map<string, string>([
      ["factory.desc.main.1", JSON.stringify({ text: "old", baseRevision: 1, at: 0 })],
      ["factory.desc.main.2", JSON.stringify({ text: "new", baseRevision: 1, at: 40 * DAY })],
      ["factory.composer.x", "keep"],
    ]);
    const storage = {
      get length() {
        return items.size;
      },
      key: (i: number) => [...items.keys()][i] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      removeItem: (key: string) => void items.delete(key),
    };
    pruneStoredDrafts(41 * DAY, undefined, storage);
    expect([...items.keys()]).toEqual(["factory.desc.main.2", "factory.composer.x"]);
  });
});

const DAY = 24 * 60 * 60_000;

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
