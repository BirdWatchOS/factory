import { describe, expect, it } from "vitest";

import type { HarnessEvent } from "@birdwatch/factory-harness-provider";

import { TIME_LIMIT_MESSAGE, turnEndIn, turnEndOf } from "~/workflows/turn-check";

import { NOTE_MAX, matchRoute, parseTaskRunBody } from "./chat-request";
import {
  boardMcpUrl,
  laterTurnPrompt,
  sentAgainPrompt,
  taskRunHosts,
  taskRunPrompt,
  taskRunRules,
} from "./task-run";

const ID = "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f";

describe("the first message of a task run", () => {
  const base = {
    task: "12",
    board: "main",
    senderName: "Maya Chen",
    sender: "user:maya",
    links: [],
    hasNote: false,
  };

  it("names the task, the sender and the tools, within 4000 characters", () => {
    const text = taskRunPrompt(base);
    expect(text).toContain('You are working on task #12 on the Factory board "main".');
    expect(text).toContain("Maya Chen (@[user:maya]) sent it to you.");
    expect(text).toContain("read_thread (id 12)");
    expect(text).toContain('update_task with status "in_review"');
    expect(text).toContain("ask_for_input");
    expect(text).not.toContain("Note for Claude");
    expect(text.length).toBeLessThanOrEqual(4000);
  });

  it("lists readable linked items with titles and unreadable ones by number only", () => {
    const text = taskRunPrompt({
      ...base,
      hasNote: true,
      links: [
        { id: "40", kind: "thread", title: "Pricing notes", relation: "related", readable: true },
        { id: "9", kind: "task", title: "Copy brief", relation: "blocks", readable: true },
        { id: "41", kind: "thread", relation: "related", readable: false },
      ],
    });
    expect(text).toContain(
      'You may also read these linked items: thread #40 "Pricing notes"; task #9 "Copy brief", which blocks this task.',
    );
    expect(text).toContain("You cannot read #41 (private or out of reach)");
    expect(text).toContain('Maya\'s note is the reply "Note for Claude" in the chat.');
  });

  it("stays within 4000 characters with many long links", () => {
    const links = Array.from({ length: 60 }, (_, i) => ({
      id: String(i + 100),
      kind: "thread" as const,
      title: "x".repeat(500),
      relation: "related" as const,
      readable: i % 2 === 0,
    }));
    expect(taskRunPrompt({ ...base, links }).length).toBeLessThanOrEqual(4000);
  });
});

describe("later turns", () => {
  it("quote the new replies, newest kept when they are long", () => {
    const text = laterTurnPrompt("12", [
      { name: "Ana", text: "old ".repeat(2000) },
      { name: "Maya", text: "Friendly, please." },
    ]);
    expect(text.startsWith("New replies in task #12 since your last turn:")).toBe(true);
    expect(text).toContain("Maya: Friendly, please.");
    expect(text).toContain("… (read_thread for the rest)");
    expect(text.length).toBeLessThanOrEqual(4400);
  });

  it("say when the task was sent again in the same folder", () => {
    expect(sentAgainPrompt("12", "Maya Chen", [])).toContain(
      "Task #12 was sent to you again by Maya Chen. Your earlier work is in this folder",
    );
  });

  it("keep the fixed rules: one task, no secrets, the board's tools", () => {
    const rules = taskRunRules("12");
    expect(rules).toContain("task #12 only");
    expect(rules).toContain("never post keys, tokens, passwords");
    expect(rules).toContain("ask_for_input");
  });
});

describe("hosts and addresses", () => {
  it("offers the sender's machines only: no sandbox (O80)", () => {
    expect(taskRunHosts([{ machineId: ID, name: "Box" }])).toEqual([
      { kind: "machine", machineId: ID, name: "Box" },
    ]);
    expect(taskRunHosts([])).toEqual([]);
  });

  it("reaches the board's MCP server at <SITE_URL>/mcp over https", () => {
    expect(boardMcpUrl("https://factory.test")).toBe("https://factory.test/mcp");
    expect(boardMcpUrl("http://factory.test")).toBe(null);
    expect(boardMcpUrl(undefined)).toBe(null);
    expect(boardMcpUrl("not a url")).toBe(null);
  });
});

describe("the task run routes", () => {
  it("match start, options, availability, stop and events", () => {
    expect(matchRoute("POST", "/api/chat/task-runs")).toEqual({ kind: "taskRun" });
    expect(matchRoute("GET", "/api/chat/task-runs/options")).toEqual({ kind: "taskRunOptions" });
    expect(matchRoute("GET", "/api/chat/task-runs/availability")).toEqual({
      kind: "taskRunAvailability",
    });
    expect(matchRoute("POST", "/api/chat/task-runs/availability")).toBe(null);
    expect(matchRoute("POST", `/api/chat/task-runs/${ID}/stop`)).toEqual({
      kind: "taskRunStop",
      run: ID,
    });
    expect(matchRoute("GET", `/api/chat/task-runs/${ID}/events`)).toEqual({
      kind: "taskRunEvents",
      run: ID,
    });
    expect(matchRoute("GET", "/api/chat/task-runs")).toBe(null);
    expect(matchRoute("POST", "/api/chat/task-runs/x/stop")).toBe(null);
    expect(matchRoute("POST", `/api/chat/task-runs/${ID}/stop/more`)).toBe(null);
  });

  it("read the start body: machines and the subscription only", () => {
    expect(parseTaskRunBody({ board: "main", task: "#12", machineId: ID, note: " Hi " })).toEqual({
      board: "main",
      task: "12",
      machineId: ID,
      model: null,
      note: "Hi",
    });
    expect(parseTaskRunBody({ board: "main", task: 12 })).toMatchObject({ task: "12" });
    expect(parseTaskRunBody({ board: "main", task: "12", host: "sandbox" })).toEqual({
      error: "Task runs run on one of your machines.",
    });
    expect(parseTaskRunBody({ board: "main", task: "12", authMethod: "api_key" })).toEqual({
      error: "Task runs use your Claude subscription.",
    });
    expect(parseTaskRunBody({ board: "main", task: "x" })).toHaveProperty("error");
    expect(parseTaskRunBody({ board: "main", task: "12", machineId: "x" })).toHaveProperty("error");
    expect(
      parseTaskRunBody({ board: "main", task: "12", note: "x".repeat(NOTE_MAX + 1) }),
    ).toHaveProperty("error");
    expect(parseTaskRunBody([])).toHaveProperty("error");
  });
});

describe("a chat turn's end, as the task run reads it", () => {
  it("is none when no turn.ended event was found", () => {
    expect(turnEndOf(null, false)).toEqual({ outcome: "none" });
  });

  it("marks the time limit, and whether auto-continue started the next turn", () => {
    expect(turnEndOf({ outcome: "failed", message: TIME_LIMIT_MESSAGE }, true)).toEqual({
      outcome: "failed",
      message: TIME_LIMIT_MESSAGE,
      timeLimit: true,
      continued: true,
    });
    expect(turnEndOf({ outcome: "completed", costUsd: 0.2 }, false)).toEqual({
      outcome: "completed",
      costUsd: 0.2,
    });
  });
});

describe("finding a chat turn's own end among the session's events", () => {
  const event = (seq: number, body: Record<string, unknown>) =>
    ({ v: 1, at: "2026-12-21T00:00:00.000Z", sessionId: ID, seq, ...body }) as HarnessEvent;

  it("finds the turn's turn.ended under newer chat turns' events", () => {
    const events = [
      event(1, { type: "turn.requested", turnId: "a", text: "go", by: "user:maya" }),
      event(2, {
        type: "turn.ended",
        turnId: "a",
        outcome: "failed",
        error: { code: "unknown", message: TIME_LIMIT_MESSAGE },
        usage: { costUsd: 0.4 },
      }),
      event(3, { type: "turn.requested", turnId: "b", text: "go on", by: "user:maya" }),
      event(4, { type: "turn.ended", turnId: "b", outcome: "completed" }),
    ];
    expect(turnEndIn(events, "a")).toEqual({
      kind: "ended",
      ending: { outcome: "failed", message: TIME_LIMIT_MESSAGE, costUsd: 0.4 },
    });
    expect(turnEndIn(events, "b")).toEqual({ kind: "ended", ending: { outcome: "completed" } });
  });

  it("stops at the turn's own turn.requested, and asks for older events otherwise", () => {
    const events = [
      event(7, { type: "turn.requested", turnId: "c", text: "go", by: "user:maya" }),
      event(8, { type: "turn.ended", turnId: "d", outcome: "completed" }),
    ];
    expect(turnEndIn(events, "c")).toEqual({ kind: "requested" });
    expect(turnEndIn(events, "e")).toEqual({ kind: "more" });
  });
});
