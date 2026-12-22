import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:maya", "Maya"],
      ["user:toan", "Toan"],
    ]),
}));
vi.mock("~/components/avatar", () => ({
  Avatar: ({ actor }: { actor: string }) => <span data-avatar={actor} />,
}));
vi.mock("~/components/time", () => ({ RelativeTime: () => <time>2h</time> }));

import { convertedWas, historyWords, mergeTaskHistory, type TaskEvent } from "./task-history";
import { TaskHistoryRow } from "./task-history-row";

const names = new Map([
  ["user:maya", "Maya"],
  ["user:toan", "Toan"],
]);
const nameOf = (actor: string) => names.get(actor) ?? actor;
const MIN = 60_000;

let seq = 100;
function event(
  type: string,
  payload: Record<string, unknown>,
  at: number,
  by: string | null = "user:maya",
  cause: string | null = null,
): TaskEvent {
  seq += 1;
  return {
    seq,
    type,
    at,
    by: by ? { actor: by, principal: by, profile: null } : null,
    subject: "12",
    channel: null,
    payload,
    cause,
  };
}

function reply(id: string, createdAt: number) {
  return { key: id, message: { id, createdAt } };
}

describe("historyWords", () => {
  it("words status, assignee and priority changes as Linear does", () => {
    const words = (e: TaskEvent) => historyWords(e, nameOf)?.sentence;
    expect(words(event("task.status_changed", { from: "todo", to: "in_progress" }, 1))).toBe(
      "changed status from Todo to In Progress",
    );
    expect(words(event("task.assigned", { from: null, to: "user:toan" }, 1))).toBe("assigned Toan");
    expect(words(event("task.assigned", { from: "user:toan", to: null }, 1))).toBe(
      "removed the assignee",
    );
    expect(words(event("task.priority_changed", { from: "none", to: "high" }, 1))).toBe(
      "set priority to High",
    );
    expect(words(event("task.priority_changed", { from: "high", to: "none" }, 1))).toBe(
      "removed the priority",
    );
    expect(
      words(event("task.status_changed", { from: null, to: "todo" }, 1, null, "converted")),
    ).toBe("Moved to Todo when tasks got statuses.");
  });

  it("says what a converted task was before tasks got statuses", () => {
    const converted = (was: Record<string, unknown>, to = "todo") =>
      historyWords(
        event("task.status_changed", { from: null, to, was }, 1, null, "converted"),
        nameOf,
      );
    // Task #13 on dev: it was ready, with nobody assigned.
    expect(converted({ state: "ready", hold: null, reason: null, assignee: null })).toEqual({
      sentence: "Moved to Todo when tasks got statuses. It was ready.",
      system: true,
    });
    expect(
      converted({ state: "failed", hold: null, reason: "The build broke", assignee: "user:maya" })
        ?.sentence,
    ).toBe(
      "Moved to Todo when tasks got statuses. It was failed: The build broke, assigned to Maya.",
    );
    expect(
      converted(
        {
          state: "blocked",
          hold: { kind: "awaiting_approval", reason: "Check the plan", by: "user:toan" },
          reason: null,
          assignee: null,
        },
        "in_review",
      )?.sentence,
    ).toBe(
      "Moved to In Review when tasks got statuses. It was waiting for approval: Check the plan.",
    );
    expect(converted({ state: "waiting" })?.sentence).toBe(
      "Moved to Todo when tasks got statuses. It was waiting for its blockers.",
    );
    expect(convertedWas({ state: "failed", reason: "x".repeat(300) }, nameOf)).toHaveLength(
      "failed: ".length + 120,
    );
    expect(convertedWas(null, nameOf)).toBeNull();
  });

  it("leaves out the task's creation, which the opening post shows", () => {
    expect(historyWords(event("task.created", { status: "todo" }, 1), nameOf)).toBeNull();
  });

  it("words label changes, as the labels show", () => {
    const words = (payload: Record<string, unknown>, by: string | null = "user:maya") =>
      historyWords(event("labels.changed", payload, 1, by), nameOf);
    expect(words({ set: { e2e: "recheck" }, unset: [] })?.sentence).toBe(
      "added the label e2e: recheck",
    );
    expect(words({ set: {}, unset: ["kind", "area"] })?.sentence).toBe(
      "removed the labels kind, area",
    );
    expect(words({ set: { urgent: "" }, unset: ["kind"] })?.sentence).toBe(
      "added the label urgent and removed the label kind",
    );
    expect(words({ set: { e2e: "x" } }, null)).toEqual({
      sentence: "Added the label e2e: x",
      system: true,
    });
    // The board's own labels stay hidden.
    expect(words({ set: { "board.task": "todo" }, unset: [] })).toBeNull();
  });
});

describe("task run history", () => {
  const words = (e: TaskEvent) => historyWords(e, nameOf)?.sentence;
  const agent = "user:maya+task-run";

  it("says who sent the task to Claude, on which machine and model", () => {
    expect(
      words(event("task.run_started", { run: "r1", machine: "maya-box", model: "sonnet" }, 1)),
    ).toBe("sent this to Claude (maya-box, Claude Sonnet)");
    expect(words(event("task.run_started", { run: "r1" }, 1))).toBe("sent this to Claude");
  });

  it("says who the run waits for", () => {
    expect(words(event("task.run_asked", { run: "r1", asked: "user:toan" }, 1, agent))).toBe(
      "is waiting for Toan",
    );
  });

  it("says how the run ended", () => {
    const ended = (payload: Record<string, unknown>) =>
      words(event("task.run_ended", { run: "r1", ...payload }, 1, agent));
    expect(ended({ outcome: "completed" })).toBe("finished");
    expect(ended({ outcome: "stopped", stoppedBy: "user:toan" })).toBe("was stopped by Toan");
    expect(ended({ outcome: "failed", error: "The runner could not start." })).toBe(
      "failed: The runner could not start.",
    );
    expect(ended({ outcome: "expired" })).toBe("stopped: no reply in 7 days");
  });
});

describe("mergeTaskHistory", () => {
  it("puts history rows between the replies by time", () => {
    const items = mergeTaskHistory(
      [reply("20", 10 * MIN), reply("21", 30 * MIN)],
      // Newest first, as getThread returns them.
      [
        event("task.priority_changed", { to: "high" }, 40 * MIN),
        event("task.status_changed", { from: "todo", to: "in_progress" }, 20 * MIN),
      ],
      { from: null, to: null },
    );
    expect(
      items.map((item) => (item.kind === "message" ? item.row.key : item.entry.events[0]!.type)),
    ).toEqual(["20", "task.status_changed", "21", "task.priority_changed"]);
  });

  it("shows only the history inside the loaded replies' span", () => {
    const items = mergeTaskHistory(
      [reply("20", 10 * MIN), reply("21", 30 * MIN)],
      [
        event("task.priority_changed", { to: "high" }, 40 * MIN),
        event("task.status_changed", { from: "todo", to: "in_progress" }, 5 * MIN),
      ],
      { from: 10 * MIN, to: 30 * MIN },
    );
    expect(items.every((item) => item.kind === "message")).toBe(true);
  });

  it("collapses more than 3 status changes in a row by one person within 5 minutes", () => {
    const changes = ["todo", "in_progress", "in_review", "done"].map((to, i) =>
      event("task.status_changed", { to }, MIN + i * 30_000),
    );
    const items = mergeTaskHistory([], [...changes].reverse(), { from: null, to: null });
    expect(items).toHaveLength(1);
    const [only] = items;
    expect(only?.kind === "history" && only.entry.events).toHaveLength(4);
    // Three stay as rows of their own.
    expect(mergeTaskHistory([], changes.slice(0, 3), { from: null, to: null })).toHaveLength(3);
  });
});

describe("TaskHistoryRow", () => {
  it("renders a quiet line with the person's avatar, name and the change", () => {
    const html = renderToStaticMarkup(
      <TaskHistoryRow
        entry={{
          key: "event:1",
          at: MIN,
          by: "user:maya",
          events: [event("task.priority_changed", { from: "none", to: "high" }, MIN)],
        }}
      />,
    );
    expect(html).toContain('data-avatar="user:maya"');
    expect(html).toContain("text-[13px]");
    expect(html.replace(/<[^>]+>/g, "")).toBe("Maya set priority to High · 2h");
  });

  it("renders a collapsed run as one row that opens to list the changes", () => {
    const events = ["todo", "in_progress", "in_review", "done"].map((to, i) =>
      event("task.status_changed", { to }, MIN + i),
    );
    const html = renderToStaticMarkup(
      <TaskHistoryRow entry={{ key: "event:2+4", at: MIN + 3, by: "user:maya", events }} />,
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html.replace(/<[^>]+>/g, "")).toContain("Maya changed status 4 times");
  });
});
