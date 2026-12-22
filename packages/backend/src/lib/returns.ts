// Return validators for each operation, shared by board.ts and boardApi.ts.
import * as z from "zod";

import {
  activityRowV,
  linkViewV,
  linkCandidateV,
  addMembersResultV,
  browseChannelV,
  channelInfoV,
  channelMembersV,
  channelV,
  bulkResultV,
  descriptionSaveResultV,
  descriptionV,
  descriptionVersionsV,
  descriptionVersionV,
  directConversationV,
  directListV,
  eventV as taskEventV,
  inboxRunV,
  taskRunV,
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
  taskStatusV,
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
  updateTask: messageViewV,
  setBlockers: messageViewV,
  updateTasks: bulkResultV,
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
      /**
       * A task's blockers and the tasks it blocks that sit in channels the caller cannot read:
       * only their statuses, never a number or a title. Only on task roots.
       */
      privateNeeds: z.array(z.strictObject({ status: taskStatusV })).optional(),
      privateDependents: z.array(z.strictObject({ status: taskStatusV })).optional(),
      rights: z.strictObject({
        post: z.boolean(),
        react: z.boolean(),
        label: z.boolean(),
        manage: z.boolean(),
      }),
      /**
       * A task's history: its last 200 task events and label changes, newest first. The web app
       * merges them with the replies by time. Only on task roots.
       */
      taskEvents: z.array(taskEventV).optional(),
      /**
       * Task runs only (D150): the linked roots the run may not read, by ID and kind only. links,
       * needs and dependents then list only the roots it may read.
       */
      hiddenLinks: z
        .array(
          z.strictObject({
            id: z.string(),
            kind: z.union([z.literal("thread"), z.literal("task")]),
          }),
        )
        .optional(),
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
    /** The board's event cursor, as on every read. */
    cursor: z.string(),
    /** Pass as cursor for the next page; null on the last page. */
    next: z.union([z.string(), z.null()]),
    /** Tasks per status with every other filter, plus active and all. */
    counts: z.strictObject({
      backlog: z.number(),
      todo: z.number(),
      in_progress: z.number(),
      in_review: z.number(),
      done: z.number(),
      canceled: z.number(),
      active: z.number(),
      all: z.number(),
    }),
    /** Tasks per priority with every other filter. */
    priorityCounts: z.strictObject({
      none: z.number(),
      urgent: z.number(),
      high: z.number(),
      medium: z.number(),
      low: z.number(),
    }),
  }),
  activity: z.strictObject({ rows: z.array(activityRowV), older, cursor: z.string() }),
  events: z.strictObject({ events: z.array(eventV), cursor: z.string() }),
  inbox: z.strictObject({
    mentions: z.array(inboxMentionV),
    assigned: z.array(inboxThreadV),
    /** Task runs that ended or wait for you (D150). */
    runs: z.array(inboxRunV),
    cursor: z.string(),
    /** Threads in the lists that you have not read, each counted once. */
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
  /**
   * The viewer's search with its total: the messages that match, this page's included, counted
   * up to 1,000; `totalCapped` is true when more match.
   */
  searchWithTotal: z.strictObject({
    results: z.array(searchResultV),
    total: z.number(),
    totalCapped: z.boolean(),
  }),
  mentionables: z.array(mentionableV),
  mark: z.null(),

  // The shared contract's functions (their pull requests fill them).
  description: descriptionV,
  saveDescription: descriptionSaveResultV,
  descriptionVersions: descriptionVersionsV,
  descriptionVersion: descriptionVersionV,
  deleteDescriptionVersion: z.null(),
  ask: messageViewV,
  directConversation: directConversationV,
  directFind: z.union([directConversationV, z.null()]),
  directList: directListV,
  taskRun: taskRunV,
  taskRuns: z.strictObject({ runs: z.array(taskRunV), next: z.union([z.string(), z.null()]) }),

  // Linked items on tasks (D154).
  linkSuggestions: z.strictObject({
    recent: z.array(linkCandidateV),
    related: z.array(linkCandidateV),
  }),
};
