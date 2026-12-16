import type { ChannelInfo } from "~/data/queries";

type PostingInfo = {
  membership: Pick<NonNullable<ChannelInfo>["membership"], "kind" | "visibility" | "isMember">;
  rights: Pick<NonNullable<ChannelInfo>["rights"], "post">;
};

/** One posting gate for channel actions and the New thread destination. */
export function channelPostGate(info: PostingInfo | null | undefined) {
  const membership = info?.membership;
  const mustJoin = Boolean(
    membership?.kind === "members" && membership.visibility === "public" && !membership.isMember,
  );
  return { mustJoin, canPost: Boolean(info?.rights.post) && !mustJoin };
}
