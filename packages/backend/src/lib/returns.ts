// Return validators for each operation, shared by board.ts and boardApi.ts.
import * as z from "zod";

import {
  activityRowV,
  linkViewV,
  addMembersResultV,
  browseChannelV,
  channelInfoV,
  channelMembersV,
  channelV,
  claimResultV,
  createChannelV,
  eventV,
  inboxMentionV,
  inboxThreadV,
  mentionableV,
  messageViewV,
  postResultV,
  searchResultV,
  sidebarV,
  taskRefV,
  taskResultV,
  threadSummaryV,
} from "./validators";

const older = z.union([z.number(), z.null()]);
/**
 * The threads cursor: "<lastActivityAt>:<n>", with the root's message number breaking ties, so
 * roots that tie on time still page.
 */
const olderThread = z.union([z.string(), z.null()]);

export const returns = {
  createBoard: z.strictObject({ name: z.string() }),
  boards: z.array(z.strictObject({ name: z.string(), createdAt: z.number() })),
  createChannel: createChannelV,
  updateChannel: channelInfoV,
  addMembers: addMembersResultV,
  removeMember: z.null(),
  joinChannel: channelInfoV,
  leaveChannel: z.null(),
  channelMembers: channelMembersV,
  browseChannels: z.strictObject({ channels: z.array(browseChannelV), more: z.boolean() }),
  post: postResultV,
  message: messageViewV,
  link: z.strictObject({ link: linkViewV }),
  unlink: z.strictObject({ removed: z.boolean() }),
  createTask: taskResultV,
  createBatch: z.strictObject({
    tasks: z.array(messageViewV),
    replayed: z.boolean().optional(),
  }),
  claim: claimResultV,
  claimNext: z.union([claimResultV, z.null()]),
  channels: z.strictObject({ channels: z.array(channelV) }),
  threads: z.strictObject({
    threads: z.array(threadSummaryV),
    older: olderThread,
    cursor: z.string(),
  }),
  thread: z.union([
    z.null(),
    z.strictObject({
      root: messageViewV,
      replies: z.array(messageViewV),
      links: z.array(linkViewV),
      needs: z.array(taskRefV),
      dependents: z.array(taskRefV),
      rights: z.strictObject({
        post: z.boolean(),
        react: z.boolean(),
        label: z.boolean(),
        manage: z.boolean(),
        owner: z.boolean(),
      }),
      cursor: z.string(),
      /** Your thread mark: the newest message in the thread you have read; null with no mark. */
      readThrough: z.union([z.number(), z.null()]).optional(),
      /** Pass as before for the older page; null when the page starts at the first reply. */
      older: z.union([z.string(), z.null()]),
      /** Pass as after for the newer page; null when the page ends at the newest reply. */
      next: z.union([z.string(), z.null()]),
      /** Replies in the whole thread. */
      replyCount: z.number(),
      /** Your first unread reply; null with no mark, none unread, or for agents and services. */
      firstUnread: z.union([z.string(), z.null()]),
      /** Your unread replies before this page. */
      unreadOlder: z.number(),
      /** Your unread replies after this page. */
      unreadNewer: z.number(),
      /** Deprecated: true whenever older is set. Kept for clients from before paging. */
      truncated: z.literal(true).optional(),
    }),
  ]),
  tasks: z.strictObject({
    tasks: z.array(threadSummaryV),
    cursor: z.string(),
    counts: z.record(z.string(), z.number()),
  }),
  activity: z.strictObject({ rows: z.array(activityRowV), older, cursor: z.string() }),
  events: z.strictObject({ events: z.array(eventV), cursor: z.string() }),
  inbox: z.strictObject({
    needsYou: z.array(inboxThreadV),
    mentions: z.array(inboxMentionV),
    assigned: z.array(inboxThreadV),
    cursor: z.string(),
    /** Threads in the three lists that you have not read, each counted once. */
    unreadCount: z.number().optional(),
  }),

  search: z.strictObject({
    results: z.array(searchResultV),
    next: z.union([z.string(), z.null()]),
  }),

  // Viewer-only reads (board.ts).
  channelInfo: z.union([z.null(), channelInfoV]),
  sidebar: sidebarV,
  /** The viewer's search: the first page's hits (or the page at `next`), without the cursor. */
  searchResults: z.array(searchResultV),
  mentionables: z.array(mentionableV),
  mark: z.null(),
};
