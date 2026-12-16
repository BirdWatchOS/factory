import type { HarnessEvent, HarnessEventBody } from "@birdwatch/factory-harness-provider";
import { describe, expect, it } from "vitest";

import {
  activeTurn,
  buildChatRows,
  mergeEvents,
  NEW_CONVERSATION_NOTICE,
  pendingArrived,
  toolInputText,
  toolSummary,
  type ToolItem,
} from "./rows";

/** Events numbered 1, 2, 3, ... in the order given. */
function log(...bodies: HarnessEventBody[]): HarnessEvent[] {
  return bodies.map(
    (body, index) =>
      ({
        v: 1,
        seq: index + 1,
        at: `2026-12-14T10:00:${String(index).padStart(2, "0")}.000Z`,
        sessionId: "s1",
        ...body,
      }) as HarnessEvent,
  );
}

function tool(id: string, status: ToolItem["status"], input = '{"command":"ls -la"}'): ToolItem {
  return {
    id,
    kind: "tool",
    tool: "command",
    name: "Bash",
    input: { text: input, truncated: false },
    status,
    ...(status === "running" ? {} : { output: { text: "a\nb", truncated: false } }),
  };
}

describe("buildChatRows", () => {
  it("draws the person, the harness's messages and tool calls in order", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "List files", by: "user:toan" },
        { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
        {
          type: "item.completed",
          turnId: "t1",
          item: { id: "m1:0", kind: "message", text: "Sure." },
        },
        { type: "item.started", turnId: "t1", item: tool("tool1", "running") },
        { type: "item.completed", turnId: "t1", item: tool("tool1", "done") },
        {
          type: "item.completed",
          turnId: "t1",
          item: { id: "m2:0", kind: "message", text: "Done." },
        },
        { type: "turn.ended", turnId: "t1", outcome: "completed", finalText: "Done." },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["person", "assistant", "tool", "assistant"]);
    expect(rows[0]).toMatchObject({ kind: "person", text: "List files", turnId: "t1" });
    // The completed call replaces the started one in place.
    expect(rows[2]).toMatchObject({ kind: "tool", item: { id: "tool1", status: "done" } });
  });

  it("skips empty messages and the first runner start", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "Hi", by: "user:toan" },
        { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
        { type: "item.completed", turnId: "t1", item: { id: "m1:0", kind: "message", text: "  " } },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["person"]);
  });

  it("says so when a later chat turn opens a new conversation, not when it resumes", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "One", by: "user:toan" },
        { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
        { type: "turn.ended", turnId: "t1", outcome: "completed" },
        { type: "turn.requested", turnId: "t2", text: "Two", by: "user:toan" },
        { type: "runner.started", turnId: "t2", attempt: 1, opened: "resumed" },
        { type: "turn.ended", turnId: "t2", outcome: "completed" },
        { type: "turn.requested", turnId: "t3", text: "Three", by: "user:toan" },
        { type: "runner.started", turnId: "t3", attempt: 1, opened: "new" },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["person", "person", "person", "notice"]);
    expect(rows[3]).toMatchObject({ message: NEW_CONVERSATION_NOTICE });
  });

  it("marks the chat turn's running tool calls and shows how it ended", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "Build", by: "user:toan" },
        { type: "item.started", turnId: "t1", item: tool("tool1", "running") },
        {
          type: "notice",
          turnId: "t1",
          level: "warning",
          code: "runner_restarted",
          message: "Starting it again (attempt 2 of 3).",
        },
        {
          type: "turn.ended",
          turnId: "t1",
          outcome: "lost",
          error: { code: "unknown", message: "The runner stopped 3 times." },
        },
        { type: "turn.requested", turnId: "t2", text: "Again", by: "user:toan" },
        { type: "turn.ended", turnId: "t2", outcome: "interrupted" },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual([
      "person",
      "tool",
      "notice",
      "ended",
      "person",
      "ended",
    ]);
    expect(rows[1]).toMatchObject({ item: { status: "interrupted" } });
    expect(rows[2]).toMatchObject({
      level: "warning",
      message: "Starting it again (attempt 2 of 3).",
    });
    expect(rows[3]).toMatchObject({ outcome: "lost", message: "The runner stopped 3 times." });
    expect(rows[5]).toMatchObject({ outcome: "interrupted", message: null });
  });

  it("marks a tool call cut off by a runner restart as interrupted, and keeps the new runner's calls", () => {
    const events = log(
      { type: "turn.requested", turnId: "t1", text: "Test", by: "user:toan" },
      { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
      { type: "item.started", turnId: "t1", item: tool("tool1", "running") },
      {
        type: "notice",
        turnId: "t1",
        level: "warning",
        code: "runner_restarted",
        message: "Starting it again (attempt 2 of 3).",
      },
      { type: "runner.started", turnId: "t1", attempt: 2, opened: "resumed" },
      { type: "item.started", turnId: "t1", item: tool("tool2", "running") },
      { type: "item.completed", turnId: "t1", item: tool("tool2", "done") },
      { type: "turn.ended", turnId: "t1", outcome: "completed" },
    );
    expect(buildChatRows(events.slice(0, 3))[1]).toMatchObject({
      item: { id: "tool1", status: "running" },
    });
    // The restart notice ends the cut-off call at once; the next runner's call runs as usual.
    expect(buildChatRows(events.slice(0, 4))[1]).toMatchObject({
      item: { id: "tool1", status: "interrupted" },
    });
    expect(buildChatRows(events.slice(0, 6))[3]).toMatchObject({
      item: { id: "tool2", status: "running" },
    });
    const rows = buildChatRows(events);
    expect(rows.map((row) => row.kind)).toEqual(["person", "tool", "notice", "tool"]);
    expect(rows[1]).toMatchObject({ item: { id: "tool1", status: "interrupted" } });
    expect(rows[3]).toMatchObject({ item: { id: "tool2", status: "done" } });
  });

  it("marks running tool calls as interrupted when a later runner starts without a notice", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "Test", by: "user:toan" },
        { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
        { type: "item.started", turnId: "t1", item: tool("tool1", "running") },
        { type: "runner.started", turnId: "t1", attempt: 2, opened: "resumed" },
      ),
    );
    expect(rows[1]).toMatchObject({ item: { id: "tool1", status: "interrupted" } });
  });

  it("never shows a call still running at the end of a completed chat turn as done", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "Test", by: "user:toan" },
        { type: "item.started", turnId: "t1", item: tool("tool1", "running") },
        { type: "item.completed", turnId: "t1", item: tool("tool1", "done") },
        { type: "item.started", turnId: "t1", item: tool("tool2", "running") },
        { type: "turn.ended", turnId: "t1", outcome: "completed" },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["person", "tool", "tool"]);
    expect(rows[1]).toMatchObject({ item: { id: "tool1", status: "done" } });
    expect(rows[2]).toMatchObject({ item: { id: "tool2", status: "interrupted" } });
  });

  it("marks an auto-continue message after the chat turn time limit, with n of N", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "Port the app", by: "user:toan" },
        {
          type: "turn.ended",
          turnId: "t1",
          outcome: "failed",
          error: { code: "unknown", message: "The chat turn reached its time limit." },
        },
        {
          type: "turn.requested",
          turnId: "t2",
          text: "Continue where you left off.",
          by: "user:toan",
          auto: { n: 1, of: 3 },
        },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["person", "ended", "person"]);
    expect(rows[0]).toMatchObject({ kind: "person", auto: null });
    expect(rows[2]).toMatchObject({
      kind: "person",
      turnId: "t2",
      text: "Continue where you left off.",
      auto: { n: 1, of: 3 },
    });
  });

  it("draws the machine's starting and install notices as info lines", () => {
    const rows = buildChatRows(
      log(
        { type: "turn.requested", turnId: "t1", text: "Build", by: "user:toan" },
        {
          type: "notice",
          turnId: "t1",
          level: "info",
          code: "machine_starting",
          message: "Starting the machine. This can take a few minutes.",
        },
        {
          type: "notice",
          turnId: "t1",
          level: "warning",
          code: "runner_installing",
          message: "Installing the runner on the machine.",
        },
        { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["person", "notice", "notice"]);
    expect(rows[1]).toMatchObject({
      level: "info",
      message: "Starting the machine. This can take a few minutes.",
    });
    expect(rows[2]).toMatchObject({
      level: "info",
      message: "Installing the runner on the machine.",
    });
  });

  describe("pointing a failed sign-in to Settings → Machines", () => {
    const failed = (code: "auth" | "startup", outcome: "failed" | "lost" = "failed") =>
      log(
        { type: "turn.requested", turnId: "t1", text: "Build", by: "user:toan" },
        {
          type: "turn.ended",
          turnId: "t1",
          outcome,
          error: { code, message: "Claude Code's subscription login on this machine has ended." },
        },
      );

    it("does so for a subscription session's chat turn that failed with an auth error", () => {
      const rows = buildChatRows(failed("auth"), { authMethod: "subscription" });
      expect(rows[1]).toMatchObject({ kind: "ended", outcome: "failed", signInAgain: true });
    });

    it("does not for the API key auth method, another error, or a chat turn that was lost", () => {
      expect(buildChatRows(failed("auth"), { authMethod: "api_key" })[1]).toMatchObject({
        signInAgain: false,
      });
      expect(buildChatRows(failed("auth"))[1]).toMatchObject({ signInAgain: false });
      expect(buildChatRows(failed("startup"), { authMethod: "subscription" })[1]).toMatchObject({
        signInAgain: false,
      });
      expect(
        buildChatRows(failed("auth", "lost"), { authMethod: "subscription" })[1],
      ).toMatchObject({ signInAgain: false });
    });
  });
});

describe("mergeEvents", () => {
  const all = log(
    { type: "turn.requested", turnId: "t1", text: "a", by: "user:toan" },
    { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
    { type: "turn.ended", turnId: "t1", outcome: "completed" },
  );

  it("appends new events and keeps the same array when nothing is new", () => {
    const first = mergeEvents([], all.slice(0, 2));
    expect(first.map((event) => event.seq)).toEqual([1, 2]);
    expect(mergeEvents(first, [])).toBe(first);
    expect(mergeEvents(first, all.slice(0, 2))).toBe(first);
    expect(mergeEvents(first, all.slice(1)).map((event) => event.seq)).toEqual([1, 2, 3]);
  });

  it("keeps events unique by seq and in order when they arrive out of order", () => {
    const merged = mergeEvents([all[0]!, all[2]!], [all[2]!, all[1]!]);
    expect(merged.map((event) => event.seq)).toEqual([1, 2, 3]);
  });
});

describe("activeTurn", () => {
  it("is starting until the runner starts, and ends with turn.ended", () => {
    const events = log(
      { type: "turn.requested", turnId: "t1", text: "a", by: "user:toan" },
      { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
      {
        type: "notice",
        turnId: "t1",
        level: "warning",
        code: "runner_restarted",
        message: "Restarting.",
      },
      { type: "runner.started", turnId: "t1", attempt: 2, opened: "resumed" },
      { type: "turn.ended", turnId: "t1", outcome: "completed" },
    );
    expect(activeTurn(events.slice(0, 1), "t1")).toEqual({
      turnId: "t1",
      phase: "starting",
      since: "2026-12-14T10:00:00.000Z",
    });
    expect(activeTurn(events.slice(0, 2), "t1")?.phase).toBe("working");
    expect(activeTurn(events.slice(0, 3), "t1")?.phase).toBe("starting");
    expect(activeTurn(events.slice(0, 4), "t1")?.phase).toBe("working");
    expect(activeTurn(events, "t1")).toBeNull();
    expect(activeTurn(events, null)).toBeNull();
    // The server knows the chat turn before its first event arrives.
    expect(activeTurn([], "t9")).toEqual({ turnId: "t9", phase: "starting", since: null });
  });

  it("is starting while the machine starts or installs the runner", () => {
    const events = log(
      { type: "turn.requested", turnId: "t1", text: "a", by: "user:toan" },
      {
        type: "notice",
        turnId: "t1",
        level: "info",
        code: "machine_starting",
        message: "Starting the machine. This can take a few minutes.",
      },
      { type: "runner.started", turnId: "t1", attempt: 1, opened: "new" },
      {
        type: "notice",
        turnId: "t1",
        level: "warning",
        code: "runner_restarted",
        message: "Restarting.",
      },
      { type: "runner.started", turnId: "t1", attempt: 2, opened: "resumed" },
      {
        type: "notice",
        turnId: "t1",
        level: "info",
        code: "runner_installing",
        message: "Installing the runner on the machine.",
      },
    );
    expect(activeTurn(events.slice(0, 2), "t1")?.phase).toBe("starting");
    expect(activeTurn(events.slice(0, 3), "t1")?.phase).toBe("working");
    expect(activeTurn(events.slice(0, 5), "t1")?.phase).toBe("working");
    // A notice that comes after a runner started puts the chat turn back to starting.
    expect(activeTurn(events, "t1")?.phase).toBe("starting");
  });
});

describe("pendingArrived", () => {
  const events = log(
    { type: "turn.requested", turnId: "t1", text: "same", by: "user:toan" },
    { type: "turn.ended", turnId: "t1", outcome: "completed" },
    { type: "turn.requested", turnId: "t2", text: "same", by: "user:toan" },
  );

  it("matches by turnId once the send has answered", () => {
    expect(pendingArrived({ text: "same", turnId: "t2", afterSeq: 2 }, events)).toBe(true);
    expect(pendingArrived({ text: "same", turnId: "t3", afterSeq: 2 }, events)).toBe(false);
  });

  it("matches by text after the seq it was sent at, before the send answers", () => {
    expect(pendingArrived({ text: "same", turnId: null, afterSeq: 2 }, events)).toBe(true);
    expect(pendingArrived({ text: "same", turnId: null, afterSeq: 3 }, events)).toBe(false);
    expect(pendingArrived({ text: "other", turnId: null, afterSeq: 0 }, events)).toBe(false);
  });
});

describe("toolSummary", () => {
  it("picks the field that says most", () => {
    expect(toolSummary(tool("a", "done", '{"command":"pnpm  test\\n--run","timeout":5}'))).toBe(
      "pnpm test --run",
    );
    expect(toolSummary(tool("a", "done", '{"file_path":"/w/a.ts","old_string":"x"}'))).toBe(
      "/w/a.ts",
    );
    expect(toolSummary(tool("a", "done", '{"other":"first","n":1}'))).toBe("first");
    expect(toolSummary(tool("a", "done", "{}"))).toBe("");
  });

  it("uses the raw text when the input is cut or not JSON", () => {
    const cut = tool("a", "done", '{"command":"echo');
    expect(toolSummary(cut)).toBe('{"command":"echo');
    expect(toolSummary(tool("a", "done", "x".repeat(300)))).toHaveLength(200);
  });

  it("indents JSON input for the expanded row", () => {
    expect(toolInputText(tool("a", "done", '{"command":"ls"}'))).toBe('{\n  "command": "ls"\n}');
    expect(toolInputText(tool("a", "done", "not json"))).toBe("not json");
  });
});
