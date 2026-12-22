import { describe, expect, it } from "vitest";

import {
  buildTimeline,
  type TimelineMessage,
  continuesGroup,
  countNew,
  firstNewIndex,
  highestNumberIn,
  messageNumber,
  newAfterMark,
  newestNumber,
  orderMessages,
  showChannelIntro,
} from "./timeline-model";

const MINUTE = 60_000;
// 2026-12-07 10:00 UTC, which is 17:00 in Ho Chi Minh City (UTC+7).
const T0 = Date.UTC(2026, 11, 7, 10, 0, 0);

function msg(
  id: string,
  actor: string,
  at: number,
  extra: Partial<TimelineMessage> = {},
): TimelineMessage {
  return {
    id,
    createdAt: at,
    author: { actor },
    deleted: false,
    thread: { replies: 0 },
    ...extra,
  };
}

function pending(key: string, actor: string, at: number): TimelineMessage {
  return msg(`pending:${key}`, actor, at, { clientKey: key });
}

const options = { timeZone: "UTC", newAfter: null, me: "user:toan" };

describe("messageNumber", () => {
  it("reads stored numbers and gives null for pending sends", () => {
    expect(messageNumber({ id: "42" })).toBe(42);
    expect(messageNumber({ id: "pending:abc" })).toBeNull();
    expect(messageNumber({ id: "nope" })).toBeNull();
    expect(messageNumber({ id: "0" })).toBeNull();
  });
});

describe("orderMessages", () => {
  it("sorts by number, not by time", () => {
    const out = orderMessages([msg("9", "a", T0), msg("8", "a", T0 + MINUTE)]);
    expect(out.map((m) => m.id)).toEqual(["8", "9"]);
  });
});

describe("continuesGroup", () => {
  it("groups the same author within five minutes", () => {
    const a = msg("1", "user:ana", T0);
    expect(continuesGroup(a, msg("2", "user:ana", T0 + 4 * MINUTE + 59_000), "UTC")).toBe(true);
    expect(continuesGroup(a, msg("2", "user:ana", T0 + 5 * MINUTE), "UTC")).toBe(false);
  });

  it("never groups different authors, task roots or deleted rows", () => {
    const a = msg("1", "user:ana", T0);
    expect(continuesGroup(a, msg("2", "user:ana+claude", T0 + MINUTE), "UTC")).toBe(false);
    expect(continuesGroup(a, msg("2", "user:ana", T0 + MINUTE, { task: {} }), "UTC")).toBe(false);
    expect(continuesGroup(msg("1", "user:ana", T0, { task: {} }), a, "UTC")).toBe(false);
    expect(continuesGroup(a, msg("2", "user:ana", T0 + MINUTE, { deleted: true }), "UTC")).toBe(
      false,
    );
  });

  it("breaks at midnight in the reader's zone", () => {
    // 16:58 and 17:01 UTC are 23:58 and 00:01 in Ho Chi Minh City.
    const before = msg("1", "user:ana", Date.UTC(2026, 11, 7, 16, 58));
    const after = msg("2", "user:ana", Date.UTC(2026, 11, 7, 17, 1));
    expect(continuesGroup(before, after, "UTC")).toBe(true);
    expect(continuesGroup(before, after, "Asia/Ho_Chi_Minh")).toBe(false);
  });
});

describe("buildTimeline", () => {
  it("marks groups, group ends and the first day", () => {
    const rows = buildTimeline(
      [
        msg("1", "user:ana", T0),
        msg("2", "user:ana", T0 + MINUTE),
        msg("3", "user:bo", T0 + 2 * MINUTE),
        msg("4", "user:bo", T0 + 30 * MINUTE),
      ],
      options,
    );
    expect(rows.map((r) => [r.message.id, r.grouped, r.groupEnd])).toEqual([
      ["1", false, false],
      ["2", true, true],
      ["3", false, true],
      ["4", false, true],
    ]);
    expect(rows.map((r) => r.day)).toEqual(["2026-12-07", null, null, null]);
  });

  it("starts a new day with a divider and a new group", () => {
    const rows = buildTimeline(
      [
        msg("1", "user:ana", Date.UTC(2026, 11, 7, 23, 58)),
        msg("2", "user:ana", Date.UTC(2026, 11, 8, 0, 1)),
      ],
      options,
    );
    expect(rows.map((r) => r.day)).toEqual(["2026-12-07", "2026-12-08"]);
    expect(rows[1]!.grouped).toBe(false);
    expect(rows[0]!.groupEnd).toBe(true);
  });

  it("puts the New divider above the first new row from someone else", () => {
    const messages = [
      msg("10", "user:ana", T0),
      msg("11", "user:toan", T0 + MINUTE),
      msg("12", "user:ana", T0 + 2 * MINUTE),
      msg("13", "user:ana", T0 + 3 * MINUTE),
    ];
    const rows = buildTimeline(messages, { ...options, newAfter: 10 });
    expect(rows.map((r) => r.unread)).toEqual([false, false, true, false]);
    expect(rows[2]!.grouped).toBe(false);
    expect(rows[3]!.grouped).toBe(true);
    expect(rows[1]!.groupEnd).toBe(true);
  });

  it("splits a group at the New divider", () => {
    const rows = buildTimeline([msg("10", "user:ana", T0), msg("11", "user:ana", T0 + MINUTE)], {
      ...options,
      newAfter: 10,
    });
    expect(rows.map((r) => [r.grouped, r.unread, r.groupEnd])).toEqual([
      [false, false, true],
      [false, true, true],
    ]);
  });

  it("shows no New divider without a mark, for your own rows or for pending sends", () => {
    const mine = [msg("10", "user:toan", T0), pending("k", "user:toan", T0 + MINUTE)];
    expect(buildTimeline(mine, { ...options, newAfter: 1 }).some((r) => r.unread)).toBe(false);
    const theirs = [msg("10", "user:ana", T0)];
    expect(buildTimeline(theirs, options).some((r) => r.unread)).toBe(false);
  });

  it("keys pending and stored rows by their client key", () => {
    const rows = buildTimeline(
      [msg("9", "user:toan", T0, { clientKey: "k1" }), pending("k2", "user:toan", T0 + MINUTE)],
      options,
    );
    expect(rows.map((r) => r.key)).toEqual(["k1", "k2"]);
    expect(rows[1]!.grouped).toBe(true);
  });

  it("returns nothing for no messages", () => {
    expect(buildTimeline([], options)).toEqual([]);
  });
});

describe("counting and marks", () => {
  const messages = [
    msg("10", "user:ana", T0),
    msg("12", "user:toan", T0 + MINUTE),
    msg("15", "user:ana", T0 + 2 * MINUTE),
    pending("k", "user:toan", T0 + 3 * MINUTE),
  ];

  it("counts new rows from others", () => {
    expect(countNew(messages, 10, "user:toan")).toBe(1);
    expect(countNew(messages, null, "user:toan")).toBe(0);
    expect(firstNewIndex(messages, 10, "user:toan")).toBe(2);
    expect(firstNewIndex(messages, 15, "user:toan")).toBe(-1);
  });

  it("puts the line above your own row when you marked unread from it, but not a later send", () => {
    // Marked unread from #12 (yours): the mark is 11, and rows through 15 were there.
    expect(firstNewIndex(messages, 11, "user:toan", 15)).toBe(1);
    // A reply you send after that (#16) never counts under the line by itself.
    const later = [msg("10", "user:ana", T0), msg("16", "user:toan", T0 + MINUTE)];
    expect(firstNewIndex(later, 15, "user:toan", 15)).toBe(-1);
    const rows = buildTimeline(messages, {
      timeZone: "UTC",
      newAfter: 11,
      me: "user:toan",
      ownNewThrough: 15,
    });
    expect(rows.map((row) => row.unread)).toEqual([false, true, false, false]);
  });

  it("finds the newest stored number", () => {
    expect(newestNumber(messages)).toBe(15);
    expect(newestNumber([pending("k", "user:toan", T0)])).toBeNull();
  });

  it("counts only new rows below what was already seen", () => {
    // Frozen at 10, then rows up to 15 were on screen: only rows above 15 are still unseen.
    const more = [...messages, msg("18", "user:ana", T0 + 4 * MINUTE)];
    expect(countNew(more, Math.max(10, 15), "user:toan")).toBe(1);
    expect(countNew(more, 10, "user:toan")).toBe(2);
  });

  it("reads the highest stored number among the rows on screen", () => {
    const byKey = new Map(messages.map((m) => [m.clientKey ?? m.id, m]));
    expect(highestNumberIn(["10", "12"], byKey)).toBe(12);
    expect(highestNumberIn(["k", "missing"], byKey)).toBeNull();
    expect(highestNumberIn(["15", "k"], byKey)).toBe(15);
  });
});

describe("newAfterMark", () => {
  it("keeps the mark only when something newer exists", () => {
    expect(newAfterMark(10, 12)).toBe(10);
    expect(newAfterMark(12, 12)).toBeNull();
    expect(newAfterMark(14, 12)).toBeNull();
  });

  it("shows no divider without a mark or without messages", () => {
    expect(newAfterMark(null, 12)).toBeNull();
    expect(newAfterMark(undefined, 12)).toBeNull();
    expect(newAfterMark(10, null)).toBeNull();
  });
});

describe("rich rows end a group", () => {
  it.each([
    { thread: { replies: 2 } },
    { reactions: { "👍": ["user:bo"] } },
    { task: { status: "todo" } },
  ])("restores the next author after %j", (extra) => {
    const rows = buildTimeline(
      [msg("1", "user:ana", T0, extra), msg("2", "user:ana", T0 + MINUTE)],
      options,
    );
    expect(rows[1]?.grouped).toBe(false);
    expect(rows[0]?.groupEnd).toBe(true);
  });
  it("keeps grouping after empty reaction entries and reply counts", () => {
    expect(
      continuesGroup(
        msg("1", "user:ana", T0, { reactions: { "👍": [] } }),
        msg("2", "user:ana", T0 + MINUTE),
        "UTC",
      ),
    ).toBe(true);
  });
});

it("shows the intro only for a confirmed empty channel", () => {
  expect(showChannelIntro(true, 0)).toBe(true);
  expect(showChannelIntro(true, 1)).toBe(false);
  expect(showChannelIntro(false, 0)).toBe(false);
  expect(showChannelIntro(false, 1)).toBe(false);
});
