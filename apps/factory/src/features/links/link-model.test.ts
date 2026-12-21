// The client must keep server order and resolve reply search hits to one candidate per root.
import { describe, expect, it } from "vitest";

import type { LinkView, ReadableLink } from "~/data/queries";
import type { SearchResult } from "~/features/search/queries";

import {
  mergeCandidates,
  rootNumber,
  searchCandidates,
  sortLinks,
  type PickedRoot,
} from "./link-model";

const link = (
  id: string,
  kind: "task" | "thread",
  rest: Partial<ReadableLink> = {},
): ReadableLink => ({
  id,
  kind,
  title: id,
  channel: kind === "task" ? null : "eng",
  at: 0,
  by: "user:a",
  replyCount: 0,
  lastActivityAt: 0,
  ...rest,
});
const pick = (id: string, kind: "task" | "thread" = "thread"): PickedRoot => ({
  id,
  kind,
  title: id,
  channel: kind === "task" ? null : "eng",
});

describe("link order", () => {
  it("keeps open tasks first by number, then closed tasks, threads by activity and private rows last", () => {
    const privateRow: LinkView = { kind: "thread", private: true };
    const input = [
      privateRow,
      link("1", "task", { status: "done" }),
      link("9", "thread", { lastActivityAt: 5 }),
      link("4", "task", { status: "in_review" }),
      link("2", "task", { status: "backlog" }),
      link("8", "thread", { lastActivityAt: 10 }),
    ];
    expect(sortLinks(input).map((item) => ("id" in item ? item.id : "private"))).toEqual([
      "2",
      "4",
      "1",
      "8",
      "9",
      "private",
    ]);
    expect(input[0]).toBe(privateRow);
  });
  it("breaks thread activity ties by number", () => {
    expect(
      sortLinks([link("10", "thread"), link("2", "thread")]).map((item) => "id" in item && item.id),
    ).toEqual(["2", "10"]);
  });
});

describe("picker candidates", () => {
  it("keeps the exact match first, dedupes roots and filters excluded ids and kinds", () => {
    const first = { ...pick("12"), title: "Exact root" };
    expect(
      mergeCandidates(
        [[first], [pick("12"), pick("3"), pick("4", "task"), pick("5")]],
        ["thread"],
        ["3"],
      ),
    ).toEqual([first, pick("5")]);
  });
  it("uses a reply hit's root number and root title", () => {
    const hit: SearchResult = {
      id: "31",
      root: "12",
      kind: "thread",
      rootTitle: "Root title",
      channel: "eng",
      excerpt: "reply text",
      createdAt: 0,
      author: { actor: "user:a", principal: "user:a", profile: null },
    };
    expect(
      mergeCandidates(
        [
          searchCandidates([
            hit,
            { ...hit, id: "32" },
            { ...hit, kind: "direct", root: "40", channel: null },
          ]),
        ],
        ["thread"],
      ),
    ).toEqual([{ id: "12", kind: "thread", title: "Root title", channel: "eng" }]);
  });
  it("accepts only safe positive message numbers", () => {
    expect(rootNumber(" #12 ")).toBe("12");
    expect(rootNumber("12")).toBe("12");
    for (const text of ["#0", "0", "12abc", "-12", "1.2", "#", "9007199254740993"])
      expect(rootNumber(text)).toBeNull();
  });
});
