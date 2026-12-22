import { describe, expect, it } from "vitest";

import type { Mentionable } from "~/data/queries";

import { rankMentionables } from "./mention-rank";
import { mentionChoices, resolveMentionScope } from "./suggestion-menu";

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

const people = ["maya", "ada", "bo", "cy", "carl", "dee", "eve", "finn", "gus"].map((h) =>
  person(h),
);
const claude = person("ada", {
  actor: "user:ada+claude",
  profile: "claude",
  handle: "claude",
  kind: "agent",
  name: "claude via Ada",
});
const list = [...people, claude];
const RUN = "user:maya+task-run";

describe("the @ menu on a task that has or had a run", () => {
  it("offers the run's agent first and every person it offered before, ranked as before", () => {
    for (const query of ["", "c", "a", "car", "claude"]) {
      const before = rankMentionables(list, query).map((m) => m.actor);
      const after = mentionChoices({ list, query, agent: RUN });
      expect(after.items.map((m) => m.actor)).toEqual(before);
      expect(after.agentId).toBe(["", "c", "a", "claude"].includes(query) ? RUN : null);
    }
  });

  it("leaves the run's own row out of the rest, so it shows once", () => {
    const run = person("maya", { actor: RUN, handle: "maya-run", kind: "agent", name: "run" });
    const choices = mentionChoices({ list: [run, ...list], query: "", agent: RUN });
    expect(choices.agentId).toBe(RUN);
    expect(choices.items.map((m) => m.actor)).not.toContain(RUN);
    expect(choices.items.map((m) => m.actor)).toEqual(
      rankMentionables(list, "").map((m) => m.actor),
    );
  });

  it("keeps a channel's members first when the scope has a channel too", () => {
    const members = new Set(["user:gus"]);
    const choices = mentionChoices({ list, query: "", members, agent: RUN });
    expect(choices.items[0]?.actor).toBe("user:gus");
    expect(choices.items.map((m) => m.actor)).toEqual(
      rankMentionables(list, "", members).map((m) => m.actor),
    );
  });

  it("offers people only, and no agent, in a direct message", () => {
    const choices = mentionChoices({ list, query: "", peopleOnly: true });
    expect(choices.agentId).toBeNull();
    expect(choices.items.every((m) => m.kind === "person")).toBe(true);
  });
});

describe("resolveMentionScope", () => {
  it("is the root's channel when the box has no scope of its own", () => {
    expect(resolveMentionScope(undefined, "main", "eng")).toEqual({
      board: "main",
      channel: "eng",
    });
    expect(resolveMentionScope(undefined, "main", null)).toBeNull();
  });

  it("holds both the task's agent and the channel", () => {
    expect(resolveMentionScope({ agent: RUN }, "main", "eng")).toEqual({
      board: "main",
      channel: "eng",
      agent: RUN,
    });
    expect(resolveMentionScope({ agent: RUN }, "main", null)).toEqual({ agent: RUN });
  });

  it("keeps a direct message's members as they are", () => {
    const direct = { members: ["user:ada"], label: "Ada", peopleOnly: true as const };
    expect(resolveMentionScope(direct, "dm-1", null)).toBe(direct);
  });
});
