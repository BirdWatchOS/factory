import { describe, expect, it } from "vitest";

import type { ActivityRow } from "~/lib/board";
import { activityRoots, storyLinks } from "./story-links";

function row(seq: number, type: string, from: string, to: string): ActivityRow {
  return {
    event: {
      seq,
      type,
      at: seq,
      by: null,
      subject: from,
      channel: null,
      payload: { from, to },
      cause: null,
    },
    message: {
      id: from,
      re: null,
      kind: "task",
      title: "Fix login",
      excerpt: "The brief",
      deleted: false,
    },
  };
}

describe("storyLinks", () => {
  it("keeps the newest event per other end, in newest order, from either direction", () => {
    const rows = [
      row(1, "link.added", "12", "5"),
      row(3, "link.removed", "5", "12"),
      row(2, "link.added", "12", "6"),
    ];
    expect(storyLinks("12", rows)).toEqual([
      { id: "5", removed: true },
      { id: "6", removed: false },
    ]);
    expect(storyLinks(null, rows)).toEqual([]);
  });
  it("keeps a link that was restored and ignores other events and malformed ends", () => {
    expect(
      storyLinks("12", [
        row(4, "link.added", "12", "5"),
        row(3, "link.removed", "12", "5"),
        row(2, "task.moved", "12", "8"),
        row(1, "link.added", "6", "7"),
        {
          ...row(0, "link.added", "12", "9"),
          event: { ...row(0, "link.added", "12", "9").event, payload: {} },
        },
      ]),
    ).toEqual([{ id: "5", removed: false }]);
  });
});

it("uses only the newest live root summary, never a reply's title", () => {
  const newest = row(3, "link.added", "12", "5");
  const older = row(1, "message.posted", "12", "5");
  const reply = row(2, "message.posted", "13", "5");
  const deleted = row(0, "message.deleted", "14", "5");
  const roots = activityRoots([
    newest,
    { ...reply, message: { ...reply.message!, re: "12" } },
    older,
    { ...deleted, message: { ...deleted.message!, deleted: true } },
  ]);
  expect([...roots.keys()]).toEqual(["12"]);
  expect(roots.get("12")).toEqual(newest.message);
});

it("uses activity other ends to skip per-chip subscriptions, including finished task state", () => {
  const roots = activityRoots([
    {
      ...row(3, "link.added", "12", "5"),
      other: { id: "5", kind: "task", title: "Finished task", channel: null, state: "completed" },
    },
  ]);
  expect(roots.get("5")).toMatchObject({
    title: "Finished task",
    kind: "task",
    state: "completed",
  });
});
