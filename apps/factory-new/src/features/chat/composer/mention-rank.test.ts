import { describe, expect, it } from "vitest";

import type { Mentionable } from "~/data/queries";

import { memberPrincipals, rankMentionables } from "./mention-rank";

function person(handle: string, extra: Partial<Mentionable> = {}): Mentionable {
  return {
    actor: `user:${handle}`,
    principal: `user:${handle}`,
    profile: null,
    handle,
    kind: "person",
    name: handle,
    ...extra,
  };
}

const ada = person("ada");
const bo = person("bo");
const cy = person("cy");
const claude = person("ada", {
  actor: "user:ada+claude",
  profile: "claude",
  handle: "claude",
  kind: "agent",
  name: "claude via Ada",
});

describe("rankMentionables", () => {
  it("keeps the given order without members", () => {
    expect(rankMentionables([bo, ada, claude], "").map((m) => m.actor)).toEqual([
      "user:bo",
      "user:ada",
      "user:ada+claude",
    ]);
  });

  it("puts channel members first, and an agent counts as its person", () => {
    const members = new Set(["user:ada"]);
    expect(rankMentionables([bo, cy, ada, claude], "", members).map((m) => m.actor)).toEqual([
      "user:ada",
      "user:bo",
      "user:cy",
      "user:ada+claude",
    ]);
  });

  it("matches the query before ordering by membership", () => {
    const members = new Set(["user:cy"]);
    expect(rankMentionables([ada, bo, cy], "c", members).map((m) => m.actor)).toEqual(["user:cy"]);
  });
});

describe("memberPrincipals", () => {
  it("marks nobody for an everyone channel or a cut-short list", () => {
    expect(memberPrincipals(null)).toBeNull();
    expect(memberPrincipals({ kind: "everyone", members: [ada], more: false })).toBeNull();
    expect(memberPrincipals({ kind: "members", members: [ada], more: true })).toBeNull();
    expect(memberPrincipals({ kind: "members", members: [ada], more: false })).toEqual(
      new Set(["user:ada"]),
    );
  });
});
