// Return validators for each operation, shared by board.ts and boardApi.ts.
import { paginationResultValidator } from "convex/server";
import { v } from "convex/values";

import {
  activityRowV,
  channelInfoV,
  channelMessageV,
  channelV,
  claimResultV,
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

const older = v.union(v.number(), v.null());

export const returns = {
  createBoard: v.object({ name: v.string() }),
  boards: v.array(v.object({ name: v.string(), createdAt: v.number() })),
  createChannel: channelV,
  post: postResultV,
  message: messageViewV,
  createTask: taskResultV,
  createBatch: v.object({ tasks: v.array(messageViewV), replayed: v.optional(v.boolean()) }),
  claim: claimResultV,
  claimNext: v.union(claimResultV, v.null()),
  channels: v.object({ channels: v.array(channelV) }),
  threads: v.object({ threads: v.array(threadSummaryV), older, cursor: v.string() }),
  thread: v.union(
    v.null(),
    v.object({
      root: messageViewV,
      replies: v.array(messageViewV),
      needs: v.array(taskRefV),
      dependents: v.array(taskRefV),
      rights: v.object({
        post: v.boolean(),
        react: v.boolean(),
        label: v.boolean(),
        manage: v.boolean(),
        owner: v.boolean(),
      }),
      cursor: v.string(),
    }),
  ),
  tasks: v.object({
    tasks: v.array(threadSummaryV),
    cursor: v.string(),
    counts: v.record(v.string(), v.number()),
  }),
  activity: v.object({ rows: v.array(activityRowV), older, cursor: v.string() }),
  events: v.object({ events: v.array(eventV), cursor: v.string() }),
  inbox: v.object({
    needsYou: v.array(inboxThreadV),
    mentions: v.array(inboxMentionV),
    assigned: v.array(inboxThreadV),
    cursor: v.string(),
    /** Threads in the three lists that you have not read, each counted once. */
    unreadCount: v.optional(v.number()),
  }),

  // Viewer-only reads (board.ts).
  channelMessages: paginationResultValidator(channelMessageV),
  channelInfo: v.union(v.null(), channelInfoV),
  sidebar: sidebarV,
  taskCounts: v.record(v.string(), v.number()),
  search: v.array(searchResultV),
  mentionables: v.array(mentionableV),
  mark: v.null(),
};
