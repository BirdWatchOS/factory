// Query options for channel members and Browse channels. Loaders and components share these,
// so they use the same cache keys and stay live through live updates.
import { boardQuery } from "~/data/board-query";
import { api, type FunctionReturnType } from "~/lib/api";

export const channelQueries = {
  /** A channel's members, or null when the channel is missing or hidden from you. */
  members: (board: string, path: string) => boardQuery(api.board.channelMembers, { board, path }),
  /** Every channel you can see, with member counts, for Browse channels. */
  browse: (board: string) => boardQuery(api.board.browseChannels, { board }),
};

export type ChannelMembers = NonNullable<FunctionReturnType<typeof api.board.channelMembers>>;
export type ChannelMember = ChannelMembers["members"][number];
export type BrowseResult = FunctionReturnType<typeof api.board.browseChannels>;
export type BrowseChannel = BrowseResult["channels"][number];
