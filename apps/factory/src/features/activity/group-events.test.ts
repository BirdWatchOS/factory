import { describe, expect, it } from "vitest";

import type { ActivityRow } from "~/lib/board";

import { groupEvents, mergePages, STORY_GAP_MS, storiesByDay } from "./group-events";
import { eventWords, numberList } from "./verbs";

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

let seq = 1000;
function row(
  type: string,
  options: {
    at?: number;
    by?: string | null;
    subject?: string | null;
    re?: string | null;
    task?: boolean;
    payload?: Record<string, unknown>;
    cause?: string | null;
  } = {},
): ActivityRow {
  seq -= 1;
  const subject = options.subject === undefined ? "12" : options.subject;
  const by = options.by === undefined ? "user:toan" : options.by;
  return {
    event: {
      seq,
      type,
      at: options.at ?? T0,
      by: by === null ? null : { actor: by, principal: by.split("+")[0]!, profile: null },
      subject,
      channel: "eng",
      payload: options.payload ?? {},
      cause: options.cause ?? null,
    },
    message:
      subject === null
        ? null
        : {
            id: subject,
            re: options.re ?? null,
            title: "Fix the login page",
            excerpt: "Fix the **login** page",
            deleted: false,
            ...(options.task
              ? {
                  task: {
                    status: "done" as const,
                    assignee: null,
                    blockedBy: [],
                    priority: "none",
                    blocking: 0,
                    run: null,
                    statusChangedAt: null,
                    completedAt: null,
                    canceledAt: null,
                    createdBy: "user:toan",
                    updatedAt: T0,
                  },
                }
              : {}),
          },
  };
}

describe("groupEvents", () => {
  it("folds a task's story into one row headed by the newest thing a person did", () => {
    // Newest first, as the server sends them.
    const rows = [
      row("task.ready", { by: null, task: true, at: T0, cause: "needs_changed" }),
      row("task.completed", { by: "user:toan+claude", task: true, at: T0 - MINUTE }),
      row("message.posted", { subject: "13", re: "12", at: T0 - 2 * MINUTE }),
      row("task.claimed", { by: "user:toan+claude", task: true, at: T0 - 3 * MINUTE }),
      row("task.created", { task: true, at: T0 - 4 * MINUTE }),
      row("message.posted", { task: true, at: T0 - 4 * MINUTE }),
    ];
    const stories = groupEvents(rows, dayOf);
    expect(stories).toHaveLength(1);
    const [story] = stories;
    expect(story!.thread).toBe("12");
    expect(story!.headline.event.type).toBe("task.completed");
    expect(story!.rows).toHaveLength(6);
  });

  it.each(["message.posted", "task.created", "task.completed", "task.blocked"])(
    "prefers %s over newer reactions and links",
    (type) => {
      const update = row(type, { task: type.startsWith("task."), at: T0 - 2 * MINUTE });
      const stories = groupEvents(
        [
          row("reaction.added", { payload: { emoji: "rocket" } }),
          row("link.added", { at: T0 - MINUTE }),
          update,
        ],
        dayOf,
      );
      expect(stories).toHaveLength(1);
      expect(stories[0]!.headline).toBe(update);
      expect(stories[0]!.at).toBe(T0);
    },
  );

  it("prefers a reply and opens it even when a newer link leads the story", () => {
    const reply = row("message.posted", { subject: "20", re: "12", at: T0 - MINUTE });
    const [story] = groupEvents([row("link.added"), reply], dayOf);
    expect(story!.headline).toBe(reply);
    expect(story!.message).toBe("20");
  });

  it("prefers a substantive system state change over a personal reaction", () => {
    const update = row("task.expired", { by: null, task: true, at: T0 - MINUTE });
    const [story] = groupEvents([row("reaction.added"), update], dayOf);
    expect(story!.headline).toBe(update);
  });

  it("keeps reaction-only stories and never merges across an intervening subject", () => {
    const reaction = row("reaction.added");
    const [story] = groupEvents([reaction, row("reaction.added", { at: T0 - MINUTE })], dayOf);
    expect(story!.headline).toBe(reaction);
    expect(story!.rows).toHaveLength(2);
    expect(
      groupEvents(
        [reaction, row("message.posted", { subject: "40" }), row("message.posted")],
        dayOf,
      ),
    ).toHaveLength(3);
  });

  it("heads migrated tasks with the move", () => {
    const rows = [
      row("link.added", { by: null, task: true, payload: { from: "12", to: "5" } }),
      row("task.moved", { by: null, task: true, payload: { from: "5", to: "12" } }),
    ];
    const stories = groupEvents(rows, dayOf);
    expect(stories).toHaveLength(1);
    expect(stories[0]!.headline.event.type).toBe("task.moved");
  });

  it("opens the newest reply when the news is a reply", () => {
    const stories = groupEvents(
      [row("message.posted", { subject: "20", re: "12" }), row("task.claimed", { task: true })],
      dayOf,
    );
    expect(stories[0]!.thread).toBe("12");
    expect(stories[0]!.message).toBe("20");
  });

  it("starts a new story for another thread, a long gap or a new day", () => {
    const other = groupEvents(
      [row("message.posted"), row("message.posted", { subject: "40" })],
      dayOf,
    );
    expect(other).toHaveLength(2);
    const gap = groupEvents(
      [
        row("message.posted", { at: T0 }),
        row("message.posted", { at: T0 - STORY_GAP_MS - MINUTE }),
      ],
      dayOf,
    );
    expect(gap).toHaveLength(2);
    const lateNight = Date.UTC(2026, 11, 6, 23, 59, 0);
    const nextDay = groupEvents(
      [
        row("message.posted", { at: Date.UTC(2026, 11, 7, 0, 1, 0) }),
        row("message.posted", { at: lateNight }),
      ],
      dayOf,
    );
    expect(nextDay).toHaveLength(2);
  });

  it("never folds board events that have no thread", () => {
    const stories = groupEvents(
      [row("channel.created", { subject: null }), row("channel.created", { subject: null })],
      dayOf,
    );
    expect(stories).toHaveLength(2);
    expect(stories[0]!.thread).toBeNull();
  });

  it("puts stories under their day", () => {
    const stories = groupEvents(
      [
        row("message.posted", { subject: "1", at: T0 }),
        row("message.posted", { subject: "2", at: T0 - 30 * MINUTE }),
        row("message.posted", { subject: "3", at: T0 - 24 * 60 * MINUTE }),
      ],
      dayOf,
    );
    const days = storiesByDay(stories, dayOf);
    expect(days.map((day) => day.stories.length)).toEqual([2, 1]);
  });
});

describe("mergePages", () => {
  it("keeps each event once, newest first", () => {
    const a = row("message.posted", { subject: "1" });
    const b = row("message.posted", { subject: "2" });
    const c = row("message.posted", { subject: "3" });
    expect(
      mergePages([
        [a, b],
        [b, c],
      ]).map((r) => r.event.seq),
    ).toEqual([a.event.seq, b.event.seq, c.event.seq]);
  });
});

describe("eventWords", () => {
  it("reads like a sentence", () => {
    expect(eventWords(row("task.claimed", { task: true })).sentence).toBe("started task #12");
    expect(eventWords(row("message.posted", { re: "3", subject: "9" })).sentence).toBe("replied");
    expect(
      eventWords(
        row("task.blocked", { task: true, payload: { kind: "needs_input", reason: "Which DB?" } }),
      ),
    ).toMatchObject({ sentence: "asked a question about task #12", detail: "Which DB?" });
    expect(
      eventWords(row("task.assigned", { task: true, payload: { for: "user:toan+claude" } }))
        .sentence,
    ).toBe("assigned task #12 to claude via toan");
    expect(eventWords(row("task.expired", { by: null, task: true })).system).toBe(true);
  });

  it("words status, priority, assignee and blocker changes", () => {
    const words = (type: string, payload: Record<string, unknown>, cause?: string) =>
      eventWords(row(type, { task: true, payload, ...(cause ? { cause } : {}) })).sentence;
    expect(words("task.status_changed", { from: "todo", to: "in_review" })).toBe(
      "moved task #12 to In Review",
    );
    expect(words("task.priority_changed", { from: "none", to: "urgent" })).toBe(
      "set the priority of task #12 to Urgent",
    );
    expect(words("task.priority_changed", { from: "high", to: "none" })).toBe(
      "removed the priority of task #12",
    );
    expect(words("task.assigned", { from: null, to: "user:avery" })).toBe(
      "assigned task #12 to avery",
    );
    expect(words("task.assigned", { from: "user:avery", to: null })).toBe(
      "removed the assignee from task #12",
    );
    expect(words("task.blockers_changed", { added: ["3", "5"], removed: [] })).toBe(
      "marked task #12 as blocked by #3 and #5",
    );
    expect(words("task.blockers_changed", { added: [], removed: ["3"] })).toBe(
      "removed #3 from the blockers of task #12",
    );
    expect(
      eventWords(
        row("task.canceled", { by: null, task: true, payload: { from: "todo" }, cause: "deleted" }),
      ),
    ).toMatchObject({ sentence: "task #12 moved to Canceled: it was deleted", system: true });
  });

  it("never words an event with claims or leases", () => {
    for (const type of [
      "task.claimed",
      "task.renewed",
      "task.released",
      "task.failed",
      "task.expired",
      "task.ready",
      "task.blocked",
    ]) {
      expect(eventWords(row(type, { task: true })).sentence).not.toMatch(/claim|lease|hold/i);
    }
  });

  it("names personal link changes by the subject's kind and migration events as system news", () => {
    expect(eventWords(row("link.added", { task: true }))).toMatchObject({
      sentence: "linked a task",
      quiet: false,
    });
    expect(eventWords(row("link.added")).sentence).toBe("linked a thread");
    expect(eventWords(row("link.removed", { task: true })).sentence).toBe("unlinked a task");
    expect(eventWords(row("link.removed")).sentence).toBe("unlinked a thread");
    expect(eventWords(row("link.added", { by: null, task: true }))).toMatchObject({
      sentence: "Linked to its original thread",
      quiet: true,
      system: true,
    });
    expect(eventWords(row("task.moved", { by: null, task: true }))).toMatchObject({
      sentence: "Moved the task out of #eng",
      system: true,
    });
    expect(eventWords(row("task.moved", { task: true })).sentence).toBe(
      "moved the task out of #eng",
    );
    const typed = row("link.added");
    expect(eventWords({ ...typed, message: { ...typed.message!, kind: "task" } }).sentence).toBe(
      "linked a task",
    );
  });

  it("shows a reaction's emoji when it is known, else its name", () => {
    const reaction = row("reaction.added", { payload: { emoji: "thumbsup" } });
    expect(eventWords(reaction).sentence).toBe("reacted :thumbsup:");
    expect(eventWords(reaction, () => "👍").sentence).toBe("reacted 👍");
  });

  it("lists task numbers in plain English", () => {
    expect(numberList(["3"])).toBe("#3");
    expect(numberList(["3", "5", "8"])).toBe("#3, #5 and #8");
  });
});
