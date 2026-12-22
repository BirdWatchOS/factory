import type { HarnessEvent } from "@birdwatch/factory-harness-provider";
import { describe, expect, it } from "vitest";

import {
  type CheckFacts,
  type ContinueFacts,
  IDLE_STOP_MS,
  type IdleFacts,
  MAX_TURN_MS,
  STARTUP_GRACE_MS,
  TIME_LIMIT_MESSAGE,
  type TurnEnding,
  checkDelayMs,
  currentToolIn,
  decideCheck,
  decideContinue,
  decideIdleStop,
} from "./turn-check";

const T0 = 1_700_000_000_000;

function facts(overrides: Partial<CheckFacts> = {}): CheckFacts {
  return {
    turnId: "turn-a",
    attempt: 1,
    seenAlive: false,
    done: false,
    beat: null,
    stop: null,
    now: T0 + 60_000,
    launchedAt: T0,
    startedAt: T0,
    ...overrides,
  };
}

describe("decideCheck", () => {
  it("is done once the done key exists, whatever else it sees", () => {
    expect(decideCheck(facts({ done: true, beat: "turn-a:1", stop: "turn-a" }))).toBe("done");
    expect(decideCheck(facts({ done: true, now: T0 + MAX_TURN_MS + 1 }))).toBe("done");
  });

  it("is alive while this attempt's runner beats", () => {
    expect(decideCheck(facts({ beat: "turn-a:1", now: T0 + 3_600_000 }))).toBe("alive");
    expect(decideCheck(facts({ attempt: 2, beat: "turn-a:2" }))).toBe("alive");
  });

  it("does not count a beat from another attempt or another chat turn", () => {
    const late = T0 + STARTUP_GRACE_MS + 1;
    expect(decideCheck(facts({ attempt: 2, beat: "turn-a:1", now: late }))).toBe("lost");
    expect(decideCheck(facts({ beat: "turn-b:1", now: late }))).toBe("lost");
  });

  it("waits for a new runner's first beat during the grace period", () => {
    expect(decideCheck(facts({ now: T0 + STARTUP_GRACE_MS - 1 }))).toBe("starting");
    expect(decideCheck(facts({ now: T0 + STARTUP_GRACE_MS - 1, stop: "turn-a" }))).toBe("starting");
  });

  it("is lost when no runner beats after the grace period", () => {
    expect(decideCheck(facts({ now: T0 + STARTUP_GRACE_MS }))).toBe("lost");
  });

  it("ends a stopped chat turn whose runner is gone instead of starting it again", () => {
    const late = T0 + STARTUP_GRACE_MS + 1;
    expect(decideCheck(facts({ now: late, stop: "turn-a" }))).toBe("stop_requested");
    expect(decideCheck(facts({ now: late, stop: "turn-b" }))).toBe("lost");
  });

  it("stops a chat turn that ran too long, even while it beats", () => {
    const now = T0 + MAX_TURN_MS + 1;
    expect(decideCheck(facts({ now, launchedAt: now - 1_000, beat: "turn-a:3", attempt: 3 }))).toBe(
      "too_long",
    );
    expect(decideCheck(facts({ now: T0 + MAX_TURN_MS, beat: "turn-a:1" }))).toBe("alive");
  });

  it("ends the grace period once this attempt's runner has beaten", () => {
    const soon = T0 + 40_000;
    expect(decideCheck(facts({ now: soon, seenAlive: true }))).toBe("lost");
    expect(decideCheck(facts({ now: soon, seenAlive: true, stop: "turn-a" }))).toBe(
      "stop_requested",
    );
    expect(decideCheck(facts({ now: soon, seenAlive: true, beat: "turn-a:1" }))).toBe("alive");
    expect(decideCheck(facts({ now: soon, seenAlive: true, done: true }))).toBe("done");
  });

  it("measures the grace period from this attempt's launch", () => {
    const relaunch = T0 + 600_000;
    expect(decideCheck(facts({ attempt: 2, launchedAt: relaunch, now: relaunch + 5_000 }))).toBe(
      "starting",
    );
  });
});

describe("checkDelayMs", () => {
  it("checks every 10 s for the first 5 minutes, then every 30 s", () => {
    expect(checkDelayMs(0)).toBe(10_000);
    expect(checkDelayMs(29)).toBe(10_000);
    expect(checkDelayMs(30)).toBe(30_000);
    expect(checkDelayMs(500)).toBe(30_000);
  });
});

describe("decideIdleStop", () => {
  const ended = new Date(T0).toISOString();

  function idle(overrides: Partial<IdleFacts> = {}): IdleFacts {
    return {
      turnId: "turn-a",
      running: null,
      latest: { turnId: "turn-a", at: ended },
      now: T0 + IDLE_STOP_MS + 5_000,
      ...overrides,
    };
  }

  it("stops when this chat turn wrote the session's latest event and no chat turn runs", () => {
    expect(decideIdleStop(idle())).toEqual({ kind: "stop" });
  });

  it("leaves the stop to a running chat turn's own run", () => {
    expect(decideIdleStop(idle({ running: "turn-b" }))).toEqual({ kind: "leave" });
    expect(decideIdleStop(idle({ running: "turn-a", latest: null }))).toEqual({ kind: "leave" });
  });

  it("waits until a newer chat turn's latest event is IDLE_STOP_MS old", () => {
    // turn-a's wait is over, but turn-b ended 37 s ago: check again when it is 10 minutes old.
    const at = T0 + IDLE_STOP_MS - 32_000;
    const newer = { turnId: "turn-b", at: new Date(at).toISOString() };
    expect(decideIdleStop(idle({ latest: newer }))).toEqual({
      kind: "wait",
      ms: at + IDLE_STOP_MS - (T0 + IDLE_STOP_MS + 5_000),
    });
  });

  it("stops once a newer chat turn's latest event is IDLE_STOP_MS old", () => {
    const newer = { turnId: "turn-b", at: new Date(T0 + 1_000).toISOString() };
    expect(decideIdleStop(idle({ latest: newer, now: T0 + 1_000 + IDLE_STOP_MS }))).toEqual({
      kind: "stop",
    });
    expect(decideIdleStop(idle({ latest: newer, now: T0 + IDLE_STOP_MS }))).toEqual({
      kind: "wait",
      ms: 1_000,
    });
  });

  it("treats an event without a chat turn by its age", () => {
    const notice = { at: new Date(T0 + 60_000).toISOString() };
    expect(decideIdleStop(idle({ latest: notice, now: T0 + 90_000 }))).toEqual({
      kind: "wait",
      ms: IDLE_STOP_MS - 30_000,
    });
    expect(decideIdleStop(idle({ latest: notice, now: T0 + 60_000 + IDLE_STOP_MS }))).toEqual({
      kind: "stop",
    });
  });

  it("stops when the stream is empty or the latest time cannot be read", () => {
    expect(decideIdleStop(idle({ latest: null }))).toEqual({ kind: "stop" });
    expect(decideIdleStop(idle({ latest: { turnId: "turn-b", at: "not a time" } }))).toEqual({
      kind: "stop",
    });
  });
});

describe("decideContinue", () => {
  function after(overrides: Partial<ContinueFacts> = {}): ContinueFacts {
    return { ending: "too_long", continues: 0, limit: 3, ...overrides };
  }

  it("continues a chat turn the person sent that reached the time limit, as 1 of the limit", () => {
    expect(decideContinue(after())).toEqual({ kind: "continue", n: 1, of: 3 });
  });

  it("counts automatic continues in a row up to the limit, then stops", () => {
    expect(decideContinue(after({ continues: 1 }))).toEqual({ kind: "continue", n: 2, of: 3 });
    expect(decideContinue(after({ continues: 2 }))).toEqual({ kind: "continue", n: 3, of: 3 });
    expect(decideContinue(after({ continues: 3 }))).toEqual({ kind: "none" });
    expect(decideContinue(after({ continues: 10, limit: 10 }))).toEqual({ kind: "none" });
  });

  it("follows the limit as it is now: lowered stops the chain, 0 is off", () => {
    expect(decideContinue(after({ continues: 2, limit: 1 }))).toEqual({ kind: "none" });
    expect(decideContinue(after({ limit: 0 }))).toEqual({ kind: "none" });
    expect(decideContinue(after({ continues: 3, limit: 5 }))).toEqual({
      kind: "continue",
      n: 4,
      of: 5,
    });
  });

  it("never continues any other ending, a Stop included", () => {
    const others: TurnEnding[] = ["done", "stop_requested", "lost", "unknown", "start_failed"];
    for (const ending of others) {
      expect(decideContinue(after({ ending }))).toEqual({ kind: "none" });
    }
  });

  it("does not continue a session that is gone", () => {
    expect(decideContinue(after({ limit: null }))).toEqual({ kind: "none" });
  });
});

describe("TIME_LIMIT_MESSAGE", () => {
  it("names the chat turn time limit", () => {
    expect(MAX_TURN_MS).toBe((5 * 60 + 50) * 60_000);
    expect(TIME_LIMIT_MESSAGE).toBe(
      "The chat turn reached its time limit of 5 h 50 min and was stopped.",
    );
  });
});

describe("currentToolIn", () => {
  const base = { v: 1 as const, at: "2026-12-21T00:00:00.000Z", sessionId: "s" };
  const tool = (id: string, name: string) => ({
    id,
    kind: "tool" as const,
    tool: "command" as const,
    name,
    input: { text: "", truncated: false },
    status: "running" as const,
  });
  const events = (bodies: Array<Record<string, unknown>>): HarnessEvent[] =>
    bodies.map((body, i) => ({ ...base, seq: i + 1, ...body }) as HarnessEvent);

  it("names the newest tool call of the chat turn that has not finished", () => {
    const list = events([
      { type: "turn.requested", turnId: "t1", text: "go", by: "user:maya" },
      { type: "item.started", turnId: "t1", item: tool("a", "Read") },
      { type: "item.completed", turnId: "t1", item: tool("a", "Read") },
      { type: "item.started", turnId: "t1", item: tool("b", "Bash") },
    ]);
    expect(currentToolIn(list, "t1")).toBe("Bash");
    // Any order: the page is sorted by seq.
    expect(currentToolIn([...list].reverse(), "t1")).toBe("Bash");
  });

  it("is null when every tool call finished, and ignores other chat turns", () => {
    const list = events([
      { type: "item.started", turnId: "t0", item: tool("z", "Edit") },
      { type: "turn.requested", turnId: "t1", text: "go", by: "user:maya" },
      { type: "item.started", turnId: "t1", item: tool("a", "Read") },
      { type: "item.completed", turnId: "t1", item: tool("a", "Read") },
      { type: "item.started", turnId: "t1", item: { id: "m", kind: "message", text: "Done" } },
    ]);
    expect(currentToolIn(list, "t1")).toBe(null);
    expect(currentToolIn(list, "t2")).toBe(null);
  });
});
