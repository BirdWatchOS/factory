import { describe, expect, it } from "vitest";

import {
  type InboxData,
  type InboxMention,
  type InboxThread,
  inboxBadgeCount,
  inboxCounts,
  inboxItems,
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

describe("inboxBadgeCount", () => {
  it("counts unread mentions, assigned tasks and run ends, as every badge shows it", () => {
    expect(inboxBadgeCount({ unreadMentions: 2, unreadAssigned: 1, unreadRuns: 3 })).toBe(6);
  });
});
