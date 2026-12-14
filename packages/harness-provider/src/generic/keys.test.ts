import { describe, expect, it } from "vitest";
import { chatKeys, eventsFromEntries } from "./keys.ts";

const SID = "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f";

const stored = (type: string, extra: Record<string, unknown> = {}) => ({
  v: 1,
  at: "2026-12-14T00:00:00.000Z",
  sessionId: SID,
  type,
  turnId: "t1",
  ...extra,
});

describe("chatKeys", () => {
  it("puts every key of a session under one hash tag", () => {
    expect(chatKeys.events(SID)).toBe(`chat:{${SID}}:events`);
    expect(chatKeys.turn(SID)).toBe(`chat:{${SID}}:turn`);
    expect(chatKeys.beat(SID)).toBe(`chat:{${SID}}:beat`);
    expect(chatKeys.stop(SID)).toBe(`chat:{${SID}}:stop`);
    expect(chatKeys.done(SID, "t1")).toBe(`chat:{${SID}}:done:t1`);
  });
});

describe("eventsFromEntries", () => {
  it("reads the raw XRANGE form and sets seq from the entry ID", () => {
    const entries = [
      ["1-0", ["e", JSON.stringify(stored("turn.requested", { text: "hi", by: "user:ann" }))]],
      ["2-0", ["e", JSON.stringify(stored("runner.started", { attempt: 1, opened: "new" }))]],
    ];
    expect(eventsFromEntries(entries)).toEqual([
      { ...stored("turn.requested", { text: "hi", by: "user:ann" }), seq: 1 },
      { ...stored("runner.started", { attempt: 1, opened: "new" }), seq: 2 },
    ]);
  });

  it("reads the @upstash/redis object form, with values already parsed or still strings", () => {
    const entries = {
      "3-0": { e: stored("turn.ended", { outcome: "completed" }) },
      "4-0": { e: JSON.stringify(stored("notice", { level: "info", code: "x", message: "y" })) },
    };
    const events = eventsFromEntries(entries);
    expect(events.map((event) => [event.seq, event.type])).toEqual([
      [3, "turn.ended"],
      [4, "notice"],
    ]);
  });

  it("finds the e field among other fields, and orders events by seq", () => {
    const entries = [
      ["10-0", ["other", "x", "e", JSON.stringify(stored("notice"))]],
      ["9-0", ["e", JSON.stringify(stored("notice"))]],
    ];
    expect(eventsFromEntries(entries).map((event) => event.seq)).toEqual([9, 10]);
  });

  it("does not let a stored seq override the entry ID", () => {
    const entries = [["5-0", ["e", JSON.stringify({ ...stored("notice"), seq: 99 })]]];
    expect(eventsFromEntries(entries)[0]?.seq).toBe(5);
  });

  it("skips entries that are not events", () => {
    const entries = [
      ["1-0", ["e", "not json"]],
      ["2-0", ["e", JSON.stringify([1, 2])]],
      ["3-0", ["e", JSON.stringify({ no: "type" })]],
      ["4-0", ["x", JSON.stringify(stored("notice"))]],
      ["bad-id", ["e", JSON.stringify(stored("notice"))]],
      ["0-0", ["e", JSON.stringify(stored("notice"))]],
      "junk",
      ["6-0"],
      ["7-0", ["e", JSON.stringify(stored("notice"))]],
    ];
    expect(eventsFromEntries(entries).map((event) => event.seq)).toEqual([7]);
  });

  it("returns nothing for empty or unknown input", () => {
    expect(eventsFromEntries([])).toEqual([]);
    expect(eventsFromEntries({})).toEqual([]);
    expect(eventsFromEntries(null)).toEqual([]);
    expect(eventsFromEntries("x")).toEqual([]);
  });
});
