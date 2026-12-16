import { describe, expect, it } from "vitest";

import {
  addMembersToast,
  countText,
  filterBrowseChannels,
  handleOf,
  listText,
  memberOptions,
  membersText,
  noAccessText,
  principalOf,
  rankMemberOptions,
  searchMembers,
  sortMembers,
  visibilityText,
} from "./channel-model";

function member(principal: string, name: string, extra: { creator?: boolean } = {}) {
  return {
    principal,
    kind: principal.startsWith("service:") ? ("service" as const) : ("person" as const),
    handle: principal.slice(principal.indexOf(":") + 1),
    name,
    creator: extra.creator ?? false,
  };
}

describe("words", () => {
  it("counts in English", () => {
    expect(countText(1, "member")).toBe("1 member");
    expect(countText(1200, "member")).toBe("1,200 members");
    expect(countText(2, "person", "people")).toBe("2 people");
  });

  it("lists names", () => {
    expect(listText([])).toBe("");
    expect(listText(["Ada"])).toBe("Ada");
    expect(listText(["Ada", "Bo"])).toBe("Ada and Bo");
    expect(listText(["Ada", "Bo", "Cy"])).toBe("Ada, Bo and Cy");
  });

  it("reads principals and actor IDs", () => {
    expect(principalOf("user:toan+claude")).toBe("user:toan");
    expect(handleOf("service:ci")).toBe("ci");
    expect(handleOf("user:toan+claude")).toBe("toan");
  });

  it("says who is in a channel", () => {
    const base = { visibility: "public" as const, memberCount: 3, openTo: null };
    expect(membersText({ ...base, kind: "everyone" })).toBe("Everyone on the board");
    expect(membersText({ ...base, kind: "everyone", openTo: "eng" })).toBe("Everyone in #eng");
    expect(membersText({ ...base, kind: "members" })).toBe("Members only · 3 members");
    expect(membersText({ ...base, kind: "members", memberCount: 1 })).toBe(
      "Members only · 1 member",
    );
  });

  it("says who can see a channel", () => {
    expect(visibilityText({ visibility: "private" })).toMatch(/^Private/);
    expect(visibilityText({ visibility: "public", openTo: "eng" })).toBe(
      "Only members of #eng can see it.",
    );
    expect(visibilityText({ visibility: "public", openTo: null })).toBe(
      "Public · Anyone on this board can join",
    );
  });
});

describe("members", () => {
  const members = [
    member("service:ci", "ci"),
    member("user:bo", "Bo"),
    member("user:ada", "Ada"),
    member("user:toan", "Toan"),
    member("user:cy", "Cy", { creator: true }),
  ];

  it("puts you first, then the creator, people A to Z, then services", () => {
    expect(sortMembers(members, "user:toan").map((m) => m.handle)).toEqual([
      "toan",
      "cy",
      "ada",
      "bo",
      "ci",
    ]);
  });

  it("searches names and handles", () => {
    expect(searchMembers(members, "", "user:toan")).toHaveLength(5);
    expect(searchMembers(members, "@ad", "user:toan").map((m) => m.handle)).toEqual(["ada"]);
    expect(searchMembers(members, "zz", "user:toan")).toEqual([]);
  });
});

describe("memberOptions", () => {
  const mentionables = [
    {
      actor: "user:toan",
      principal: "user:toan",
      kind: "person" as const,
      handle: "toan",
      name: "Toan",
    },
    {
      actor: "user:toan+claude",
      principal: "user:toan",
      kind: "agent" as const,
      handle: "toan",
      name: "claude via Toan",
    },
    {
      actor: "user:ada",
      principal: "user:ada",
      kind: "person" as const,
      handle: "ada",
      name: "Ada",
    },
    {
      actor: "service:ci",
      principal: "service:ci",
      kind: "service" as const,
      handle: "ci",
      name: "ci",
    },
  ];

  it("offers people and services, never agent profiles or the excluded", () => {
    const options = memberOptions(mentionables, new Set(["user:toan"]));
    expect(options.map((o) => o.actor)).toEqual(["user:ada", "service:ci"]);
    expect(options[1]?.kind).toBe("service");
  });

  it("ranks by name and handle", () => {
    const options = memberOptions(mentionables, new Set());
    expect(rankMemberOptions(options, "ad").map((o) => o.actor)).toEqual(["user:ada"]);
    expect(rankMemberOptions(options, "", 1)).toHaveLength(1);
  });
});

describe("filterBrowseChannels", () => {
  const channels = [
    { path: "eng", topic: "Engineering", description: null },
    { path: "eng/db", topic: null, description: "Postgres and backups" },
    { path: "general", topic: null, description: null },
  ];

  it("keeps everything for an empty search", () => {
    expect(filterBrowseChannels(channels, " ")).toHaveLength(3);
  });

  it("matches path, topic and description", () => {
    expect(filterBrowseChannels(channels, "#gen").map((c) => c.path)).toEqual(["general"]);
    expect(filterBrowseChannels(channels, "backups").map((c) => c.path)).toEqual(["eng/db"]);
  });
});

describe("toasts", () => {
  const nameOf = (p: string) => ({ "user:ada": "Ada", "user:bo": "Bo" })[p] ?? handleOf(p);

  it("names services that cannot read the channel", () => {
    expect(noAccessText([])).toBeNull();
    expect(noAccessText(["service:ci"])).toBe("ci can't read this channel with its key's grants.");
    expect(noAccessText(["service:ci", "service:deploy"])).toBe(
      "ci and deploy can't read this channel with their keys' grants.",
    );
  });

  it("reports added, already and no access in one toast", () => {
    expect(
      addMembersToast({ added: ["user:ada"], already: [], noAccess: [] }, "eng", nameOf),
    ).toEqual({ type: "success", title: "Added Ada to #eng." });
    expect(
      addMembersToast(
        { added: ["user:ada", "service:ci"], already: ["user:bo"], noAccess: ["service:ci"] },
        "eng",
        nameOf,
      ),
    ).toEqual({
      type: "warning",
      title: "Added Ada and ci to #eng.",
      description: "Bo was already a member. ci can't read this channel with its key's grants.",
    });
    expect(
      addMembersToast({ added: [], already: ["user:bo"], noAccess: [] }, "eng", nameOf),
    ).toEqual({
      type: "info",
      title: "Nobody new was added.",
      description: "Bo is already in #eng.",
    });
  });
});
