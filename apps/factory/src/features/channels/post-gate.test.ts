import { describe, expect, it } from "vitest";

import { channelPostGate } from "./post-gate";

describe("channel posting gate", () => {
  it.each([null, undefined])("refuses an unavailable destination (%s)", (info) => {
    expect(channelPostGate(info)).toEqual({ mustJoin: false, canPost: false });
  });

  it.each([
    {
      kind: "members",
      visibility: "public",
      isMember: false,
      post: true,
      mustJoin: true,
      canPost: false,
    },
    {
      kind: "members",
      visibility: "public",
      isMember: false,
      post: false,
      mustJoin: true,
      canPost: false,
    },
    {
      kind: "members",
      visibility: "public",
      isMember: true,
      post: true,
      mustJoin: false,
      canPost: true,
    },
    {
      kind: "members",
      visibility: "private",
      isMember: true,
      post: true,
      mustJoin: false,
      canPost: true,
    },
    {
      kind: "members",
      visibility: "private",
      isMember: false,
      post: false,
      mustJoin: false,
      canPost: false,
    },
    {
      kind: "everyone",
      visibility: "public",
      isMember: false,
      post: true,
      mustJoin: false,
      canPost: true,
    },
    {
      kind: "everyone",
      visibility: "public",
      isMember: true,
      post: false,
      mustJoin: false,
      canPost: false,
    },
  ] as const)(
    "gates $kind/$visibility membership=$isMember post=$post",
    ({ kind, visibility, isMember, post, mustJoin, canPost }) => {
      expect(
        channelPostGate({ membership: { kind, visibility, isMember }, rights: { post } }),
      ).toEqual({ mustJoin, canPost });
    },
  );
});
