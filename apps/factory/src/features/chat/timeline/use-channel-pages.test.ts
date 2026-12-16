import { describe, expect, it } from "vitest";

import { pendingTopicThread } from "~/data/optimistic";
import { type TimelinePage, q } from "~/data/queries";

import { timelineNewestQuery, timelinePageQueries, timelinePageState } from "./use-channel-pages";

function page(newest: number, oldest: number, older: string | null): TimelinePage {
  return {
    threads: Array.from({ length: newest - oldest + 1 }, (_, i) => {
      const id = String(newest - i);
      const thread = pendingTopicThread(
        { board: "main", channel: "eng", title: "Topic", text: "Body", idempotencyKey: id },
        { actor: "user:ana", principal: "user:ana" },
        100,
      );
      return { ...thread, root: { ...thread.root, id } };
    }),
    older,
    cursor: "main:1",
  };
}

const keys = (cursors: string[]) =>
  timelinePageQueries("main", "eng", cursors).map((query) => query.queryKey);

describe("pinned timeline page boundaries", () => {
  it.each([null, "1"])(
    "keeps every loaded root when the live first page moves (older = %s)",
    (older) => {
      const cursors = ["51"];
      const pinned = page(50, 1, older);
      const initialKeys = keys(cursors);
      const initial = timelinePageState(page(100, 51, "51"), undefined, cursors, [pinned]);
      expect(initial.threads.map((t) => Number(t.root.id))).toEqual(
        Array.from({ length: 100 }, (_, i) => i + 1),
      );
      const updated = timelinePageState(page(101, 52, "52"), page(101, 51, null), cursors, [
        pinned,
      ]);
      expect(keys(cursors)).toEqual(initialKeys);
      expect(keys(cursors)).toEqual([q.timeline("main", "eng", "51").queryKey]);
      expect(updated.threads.map((t) => Number(t.root.id))).toEqual(
        Array.from({ length: 101 }, (_, i) => i + 1),
      );
      expect(updated.loaded).toBe(101);
      expect(updated.exhausted).toBe(older === null);
    },
  );

  it("keys the growing newest range with the first pinned boundary", () => {
    const query = timelineNewestQuery("main", "eng", ["51", "1"]);
    expect(query.queryKey).toEqual(q.timeline("main", "eng", undefined, "51").queryKey);
    expect(query.queryKey[2]).toEqual({
      board: "main",
      channel: "eng",
      order: "posted",
      limit: 50,
      from: "51",
    });
    expect(query.enabled).toBe(true);
    expect(timelineNewestQuery("main", "eng", []).enabled).toBe(false);
    expect(keys(["51", "1"])).toEqual([
      q.timeline("main", "eng", "51").queryKey,
      q.timeline("main", "eng", "1").queryKey,
    ]);
  });

  it("takes the next cursor only from the last loaded page", () => {
    const first = page(101, 52, "52");
    const newest = page(101, 51, null);
    expect(timelinePageState(first, newest, [], []).nextCursor).toBe("52");
    expect(timelinePageState(first, newest, ["51"], [page(50, 1, "1")]).nextCursor).toBe("1");
    const pending = timelinePageState(first, newest, ["51", "1"], [page(50, 1, "1"), undefined]);
    expect(pending.nextCursor).toBeNull();
    expect(pending.exhausted).toBe(false);
    const exhausted = timelinePageState(first, newest, ["51"], [page(50, 1, null)]);
    expect(exhausted.nextCursor).toBeNull();
    expect(exhausted.exhausted).toBe(true);
  });

  it("does not request an already pinned cursor", () => {
    expect(
      timelinePageState(page(100, 51, "51"), undefined, ["51"], [page(50, 1, "51")]).nextCursor,
    ).toBeNull();
  });

  it("ignores the disabled newest query and uses first-page exhaustion before paging", () => {
    const first = page(2, 1, null);
    const state = timelinePageState(first, page(3, 1, null), [], []);
    expect(state.threads.map((t) => t.root.id)).toEqual(["1", "2"]);
    expect(state.loaded).toBe(2);
    expect(state.exhausted).toBe(true);
    expect(state.nextCursor).toBeNull();
    expect(keys([])).toEqual([]);
  });

  it("dedupes optimistic cards across the first and newest pages", () => {
    const first = page(100, 51, "51");
    const pending = pendingTopicThread(
      { board: "main", channel: "eng", title: "Pending", text: "Body", idempotencyKey: "pending" },
      { actor: "user:ana", principal: "user:ana" },
      101,
    );
    first.threads.unshift(pending);
    const newest = { ...first, older: null };
    const state = timelinePageState(first, newest, ["51"], [page(50, 1, null)]);
    expect(state.loaded).toBe(101);
    expect(state.threads.filter((t) => t.root.id === pending.root.id)).toHaveLength(1);
  });
});
