import { describe, expect, it } from "vitest";

import type { SidebarChannel } from "~/data/queries";

import {
  activityOf,
  buildChannelTree,
  channelOrder,
  descendantActivity,
  isAncestor,
} from "./channel-tree-model";

function channel(path: string, extra: Partial<SidebarChannel> = {}): SidebarChannel {
  return {
    path,
    unread: false,
    mentions: 0,
    readThroughN: null,
    lastRootN: null,
    ...extra,
  };
}

describe("buildChannelTree", () => {
  it("nests sub-channels under their parent", () => {
    const tree = buildChannelTree([channel("eng"), channel("eng/db"), channel("general")]);
    expect(tree.map((node) => node.path)).toEqual(["eng", "general"]);
    expect(tree[0]?.children.map((node) => node.name)).toEqual(["db"]);
    expect(tree[0]?.children[0]?.parent).toBe("eng");
  });

  it("makes a folder for a parent that is not a channel", () => {
    const tree = buildChannelTree([channel("ops/deploy"), channel("ops/alerts")]);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.channel).toBeNull();
    expect(tree[0]?.children.map((node) => node.name)).toEqual(["alerts", "deploy"]);
  });

  it("sorts by code point so server and browser agree", () => {
    const tree = buildChannelTree([channel("eng-ops"), channel("eng"), channel("Zeta" as string)]);
    expect(tree.map((node) => node.name)).toEqual(["Zeta", "eng", "eng-ops"]);
  });
});

describe("channelOrder", () => {
  it("lists channels depth first, skipping folders", () => {
    const order = channelOrder([
      channel("eng-ops"),
      channel("eng"),
      channel("eng/db"),
      channel("ops/deploy"),
    ]);
    expect(order).toEqual(["eng", "eng/db", "eng-ops", "ops/deploy"]);
  });
});

describe("activity", () => {
  it("adds up mentions and unread below a node", () => {
    const [eng] = buildChannelTree([
      channel("eng", { mentions: 5 }),
      channel("eng/db", { unread: true, mentions: 2 }),
      channel("eng/web", { mentions: 1 }),
    ]);
    expect(eng && descendantActivity(eng)).toEqual({ unread: true, mentions: 3 });
    expect(activityOf([channel("a"), channel("b")])).toEqual({ unread: false, mentions: 0 });
  });

  it("knows ancestors", () => {
    expect(isAncestor("eng", "eng/db")).toBe(true);
    expect(isAncestor("eng", "eng")).toBe(false);
    expect(isAncestor("eng", "engine/db")).toBe(false);
    expect(isAncestor("eng", null)).toBe(false);
  });
});
