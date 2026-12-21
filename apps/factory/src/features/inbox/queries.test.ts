import { describe, expect, it } from "vitest";

import {
  type InboxData,
  type InboxMention,
  type InboxThread,
  clearsOnReply,
  inboxBadgeCount,
  inboxCounts,
  inboxItems,
  markableCount,
  newestInThread,
  validateInboxSearch,
} from "./queries";

function thread(id: string, unread: boolean): InboxThread {
  return {
    root: {
      id,
      board: "main",
      channel: "eng",
      re: null,
      replyTo: null,
      text: `Task ${id}`,
      author: { actor: "user:avery", principal: "user:avery", profile: null },
      labels: {},
      reactions: {},
      mentions: [],
      createdAt: 1,
      editedAt: null,
      deleted: false,
      revision: 1,
      version: 1,
    },
    last: null,
    replies: 0,
    lastActivityAt: 1,
    unread,
  };
}

function mention(summary: InboxThread, id: string, unread: boolean): InboxMention {
  return {
    thread: summary,
    message: id,
    messageId: id,
    by: "user:sofia",
    at: 2,
    excerpt: "Hello",
    unread,
  };
}

const a = thread("10", true);
const b = thread("20", false);
const c = thread("30", true);
const inbox: InboxData = {
  runs: [],
  assigned: [b, c],
  mentions: [mention(a, "11", true), mention(b, "21", false), mention(a, "12", true)],
  cursor: "cursor",
  unreadCount: 2,
};

describe("inboxCounts", () => {
  it("counts only unread items per tab and deduplicates threads in All", () => {
    expect(inboxCounts(inbox)).toMatchObject({ mentions: 2, assigned: 1, unread: 2 });
    expect(inboxItems(inbox, undefined).map((item) => item.root)).toEqual(["10", "20", "30"]);
    expect(inboxItems(inbox, "mentions")).toHaveLength(3);
  });

  it("uses an explicit server unread total, including zero", () => {
    expect(inboxCounts({ ...inbox, unreadCount: 0 }).unread).toBe(0);
    expect(inboxCounts({ ...inbox, unreadCount: 4 }).unread).toBe(4);
  });

  it("returns zero for tabs with read items and for an empty inbox", () => {
    expect(
      inboxCounts({
        runs: [],
        assigned: [b],
        mentions: [mention(b, "21", false)],
        cursor: "cursor",
        unreadCount: 0,
      }),
    ).toMatchObject({ mentions: 0, assigned: 0, unread: 0 });
    expect(
      inboxCounts({ runs: [], assigned: [], mentions: [], cursor: "cursor", unreadCount: 0 })
        .unread,
    ).toBe(0);
  });
});

it("marks through a mention newer than the thread's cached last reply", () => {
  const item = inboxItems(inbox, "mentions").find(
    (row) => row.kind === "mention" && row.mention.message === "12",
  )!;
  expect(newestInThread(item)).toBe(12);
});

it("filters the deduplicated All list to unread items and accepts its URL tab", () => {
  expect(inboxItems(inbox, "unread").map((item) => item.root)).toEqual(["10", "30"]);
  expect(inboxItems({ ...inbox, runs: [], assigned: [], mentions: [] }, "unread")).toEqual([]);
  expect(validateInboxSearch({ tab: "unread" })).toEqual({ tab: "unread" });
  expect(validateInboxSearch({ tab: "unknown" })).toEqual({});
});

describe("run items", () => {
  const ended = {
    thread: thread("30", true),
    run: {
      id: "r1",
      state: "ended",
      outcome: "failed",
      sender: "user:maya",
      actor: "user:maya+task-run",
      host: "machine",
      startedAt: 3,
      endedAt: 5,
      seenAt: null,
    },
    reason: "run_ended",
    unread: true,
  } as InboxData["runs"][number];
  const waiting = {
    ...ended,
    thread: thread("40", true),
    run: { ...ended.run, id: "r2", state: "waiting", outcome: null, endedAt: null },
    reason: "waiting",
  } as InboxData["runs"][number];
  const withRuns: InboxData = { ...inbox, runs: [ended, waiting] };

  it("stand for their task in All and Unread, newest first", () => {
    const all = inboxItems(withRuns, undefined);
    expect(all.map((item) => item.root)).toEqual(["30", "40", "10", "20"]);
    expect(all.find((item) => item.root === "30")?.kind).toBe("run");
    expect(inboxItems(withRuns, "unread").map((item) => item.root)).toEqual(["30", "40", "10"]);
  });

  it("stay out of the Mentions and Assigned tabs", () => {
    expect(inboxItems(withRuns, "mentions").every((item) => item.kind === "mention")).toBe(true);
    expect(inboxItems(withRuns, "assigned").every((item) => item.kind === "assigned")).toBe(true);
  });

  it("leave a Waiting for you item out of what marking read clears", () => {
    const all = inboxItems(withRuns, undefined);
    expect(all.filter(clearsOnReply).map((item) => item.root)).toEqual(["40"]);
    expect(markableCount(withRuns, 3)).toBe(2);
    expect(markableCount({ ...withRuns, runs: [waiting], mentions: [], assigned: [] }, 1)).toBe(0);
  });

  it("count once per thread when the server sends no total", () => {
    const { unreadCount: _, ...rest } = withRuns;
    expect(inboxCounts(rest as InboxData).unread).toBe(3);
  });
});

describe("inboxBadgeCount", () => {
  it("counts unread mentions, assigned tasks and run ends, as every badge shows it", () => {
    expect(inboxBadgeCount({ unreadMentions: 2, unreadAssigned: 1, unreadRuns: 3 })).toBe(6);
  });
});
