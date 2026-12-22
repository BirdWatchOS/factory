// The client must keep server order and resolve reply search hits to one candidate per root.
import { describe, expect, it } from "vitest";

import type { LinkView, ReadableLink } from "~/data/queries";
import type { SearchResult } from "~/features/search/queries";

import {
  addRelations,
  finishedLast,
  focusIndexAfterRemove,
  linkedCount,
  linkedGroups,
  heldEnterPick,
  holdsEnter,
  rankByTitle,
  mergeCandidates,
  mergeGroups,
  pickedLink,
  pickedRef,
  relatedIds,
  rootNumber,
  searchCandidates,
  sortLinks,
  type PickedRoot,
  unavailableReason,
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

describe("a task's Linked groups", () => {
  const ref = (id: string, status: "todo" | "done" = "todo") => ({
    id,
    title: `Task ${id}`,
    status,
    channel: null,
  });
  const relations = { blockedBy: [ref("9")], blocking: [ref("12"), ref("13")] };

  it("orders Blocked by, Blocking, Related tasks, Threads and leaves out empty groups", () => {
    const privateRow: LinkView = { kind: "thread", private: true };
    const groups = linkedGroups(
      [link("21", "task"), link("30", "thread"), privateRow, link("31", "thread")],
      relations,
    );
    expect(groups.map((group) => [group.label, group.rows.length])).toEqual([
      ["Blocked by", 1],
      ["Blocking", 2],
      ["Related tasks", 1],
      ["Threads", 3],
    ]);
    expect(linkedCount(groups)).toBe(7);
    expect(linkedGroups([], { blockedBy: [], blocking: [ref("12")] }).map((g) => g.label)).toEqual([
      "Blocking",
    ]);
  });

  it("counts private blockers and blocked tasks as rows of their groups, last", () => {
    const groups = linkedGroups([], {
      blockedBy: [],
      blocking: [ref("12")],
      privateBlockedBy: [{ status: "in_progress" }],
      privateBlocking: [{ status: "todo" }, { status: "done" }],
    });
    expect(groups.map((group) => [group.label, group.rows.length])).toEqual([
      ["Blocked by", 1],
      ["Blocking", 3],
    ]);
    expect(linkedCount(groups)).toBe(4);
    expect(groups[0]?.rows[0]).toEqual({
      relation: "blockedBy",
      private: true,
      index: 0,
      status: "in_progress",
    });
    expect(groups[1]?.rows.map((row) => ("private" in row ? "private" : "ref"))).toEqual([
      "ref",
      "private",
      "private",
    ]);
  });

  it("ranks the title that matches every typed word first, so Enter picks it", () => {
    const titled = (id: string, title: string): PickedRoot => ({ ...pick(id, "task"), title });
    const hits = [
      titled("71", "[e2e] e2e-dm link C"),
      titled("70", "[e2e] e2e-dm link B"),
      titled("69", "[e2e] e2e-dm link A"),
    ];
    expect(rankByTitle(hits, "e2e-dm link B").map((root) => root.id)).toEqual(["70", "71", "69"]);
    expect(rankByTitle(hits, "link").map((root) => root.id)).toEqual(["71", "70", "69"]);
    expect(rankByTitle([titled("1", "Deploy notes"), titled("2", "Deploy")], "deploy")[0]?.id).toBe(
      "2",
    );
    expect(rankByTitle(hits, "").map((root) => root.id)).toEqual(["71", "70", "69"]);
  });

  it("waits on Enter while the rows on screen are an older search's, which may lack the match", () => {
    const titled = (id: string, title: string): PickedRoot => ({ ...pick(id, "task"), title });
    // The results kept up from "e2e-dm link" (or cut at the search's limit) have no "link B".
    const stale = [titled("71", "[e2e] e2e-dm link C"), titled("72", "[e2e] e2e-dm link D")];
    expect(rankByTitle(stale, "e2e-dm link B")[0]?.id).toBe("71");
    // So Enter does nothing until the search for "e2e-dm link B" answers.
    expect(holdsEnter({ key: "Enter" }, true)).toBe(true);
    expect(holdsEnter({ key: "ArrowDown" }, true)).toBe(false);
    expect(holdsEnter({ key: "Enter" }, false)).toBe(false);
  });

  it("leaves the Enter that confirms an IME composition alone, even while a search runs", () => {
    // Chrome: isComposing is still true on the Enter that ends the composition.
    expect(holdsEnter({ key: "Enter", isComposing: true, keyCode: 13 }, true)).toBe(false);
    // Safari: compositionend has fired, but the Enter still has keyCode 229.
    expect(holdsEnter({ key: "Enter", isComposing: false, keyCode: 229 }, true)).toBe(false);
    expect(holdsEnter({ key: "Enter", isComposing: false, keyCode: 13 }, true)).toBe(true);
  });

  it("acts on a held Enter once the search answers, only for a root that matches the text", () => {
    const titled = (id: string, title: string): PickedRoot => ({ ...pick(id, "task"), title });
    const fresh = rankByTitle(
      [titled("78", "[e2e] e2e-rdm link Bextra"), titled("77", "[e2e] e2e-rdm link B")],
      "[e2e] e2e-rdm link B",
    );
    expect(heldEnterPick(fresh[0], "[e2e] e2e-rdm link B", null)?.id).toBe("77");
    // Every typed word, the last as a start, as Enter on the shown rows would pick.
    expect(heldEnterPick(titled("80", "Deploy notes"), "deploy no", null)?.id).toBe("80");
    // A top row that only shares some words is left highlighted for another Enter.
    expect(heldEnterPick(titled("71", "[e2e] e2e-rdm link C"), "e2e-rdm link B", null)).toBeNull();
    expect(heldEnterPick(undefined, "link B", null)).toBeNull();
    // A number typed: the root it names.
    expect(heldEnterPick(titled("77", "anything"), "#77", "77")?.id).toBe("77");
  });

  it("keeps a thread's links as one group with no heading, in the server's order", () => {
    const groups = linkedGroups([link("21", "task"), link("30", "thread")], null);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe("");
    expect(linkedGroups([], null)).toEqual([]);
  });

  it("offers blockers only on tasks, and marks what is already related each way", () => {
    expect(addRelations(true)).toEqual(["thread", "task", "blockedBy", "blocking"]);
    expect(addRelations(false)).toEqual(["thread", "task"]);
    const links = [link("21", "task"), { kind: "thread", private: true } as LinkView];
    expect(relatedIds("blockedBy", links, relations)).toEqual(["9"]);
    expect(relatedIds("blocking", links, relations)).toEqual(["12", "13"]);
    expect(relatedIds("task", links, relations)).toEqual(["21"]);
    expect(relatedIds("blockedBy", links, null)).toEqual([]);
  });

  it("offers no Blocking on a Canceled task, which the server never takes as a blocker", () => {
    expect(addRelations(true, "canceled")).toEqual(["thread", "task", "blockedBy"]);
    expect(addRelations(true, "done")).toEqual(["thread", "task", "blockedBy", "blocking"]);
    expect(addRelations(false, "canceled")).toEqual(["thread", "task"]);
  });

  it("lists the opposite relation's tasks in a blocker picker as a loop, with the reason", () => {
    // #9 blocks the root, which blocks #12 and #13: each opposite pick would be a cycle.
    expect(unavailableReason("blockedBy", pick("12", "task"), relations)).toBe("Would make a loop");
    expect(unavailableReason("blocking", pick("9", "task"), relations)).toBe("Would make a loop");
    expect(unavailableReason("blockedBy", pick("9", "task"), relations)).toBeNull();
    expect(unavailableReason("task", pick("12", "task"), relations)).toBeNull();
  });

  it("disables a Canceled task as a new blocker, and nothing else", () => {
    const canceled = { ...pick("3", "task"), status: "canceled" as const };
    expect(unavailableReason("blockedBy", canceled)).toBe("Canceled");
    expect(unavailableReason("blockedBy", { ...canceled, status: "done" })).toBeNull();
    expect(unavailableReason("blocking", canceled)).toBeNull();
    expect(unavailableReason("task", canceled)).toBeNull();
  });

  it("turns rows back into picked roots for Undo", () => {
    expect(pickedRef(ref("9"))).toEqual({
      id: "9",
      kind: "task",
      title: "Task 9",
      channel: null,
      status: "todo",
    });
    expect(pickedLink(link("30", "thread"))).toEqual({
      id: "30",
      kind: "thread",
      title: "30",
      channel: "eng",
    });
  });
});

describe("picker groups", () => {
  it("lists finished tasks last, keeping each part's order", () => {
    const roots = [
      { ...pick("1", "task"), status: "done" as const },
      { ...pick("2", "task"), status: "todo" as const },
      { ...pick("3", "task"), status: "canceled" as const },
      pick("4"),
    ];
    expect(finishedLast(roots).map((root) => root.id)).toEqual(["2", "4", "1", "3"]);
  });

  it("shows each root once, in its first group, and drops empty groups", () => {
    const groups = mergeGroups(
      [
        { label: "Recent", roots: [pick("1"), pick("2", "task")] },
        { label: "From linked threads", roots: [pick("2", "task"), pick("5", "task")] },
        { label: "Open tasks", roots: [pick("5", "task")] },
      ],
      ["task"],
      ["9"],
    );
    expect(groups.map((group) => [group.label, group.roots.map((root) => root.id)])).toEqual([
      ["Recent", ["2"]],
      ["From linked threads", ["5"]],
    ]);
  });

  it("moves focus to the row that takes a removed row's place", () => {
    expect(focusIndexAfterRemove(0, 3)).toBe(0);
    expect(focusIndexAfterRemove(2, 3)).toBe(1);
    expect(focusIndexAfterRemove(0, 1)).toBeNull();
  });
});
