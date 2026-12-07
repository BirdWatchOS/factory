// Validators for what the board's functions return. The viewer gets typed results from these.
import { v } from "convex/values";

import { author, taskState } from "../schema";

const nullableString = v.union(v.string(), v.null());

export const holdV = v.object({
  kind: nullableString,
  reason: v.string(),
  by: v.string(),
  at: v.number(),
});

export const taskViewV = v.object({
  state: taskState,
  owner: v.string(),
  createdBy: v.string(),
  for: nullableString,
  needs: v.array(v.string()),
  epoch: v.number(),
  claim: v.union(v.null(), v.object({ actor: v.string(), until: v.number(), epoch: v.number() })),
  hold: v.union(v.null(), holdV),
  result: nullableString,
  reason: nullableString,
  updatedAt: v.number(),
});

export const messageViewV = v.object({
  id: v.string(),
  board: v.string(),
  channel: v.string(),
  re: nullableString,
  replyTo: nullableString,
  text: v.string(),
  author,
  labels: v.record(v.string(), v.string()),
  reactions: v.record(v.string(), v.array(v.string())),
  mentions: v.array(v.string()),
  createdAt: v.number(),
  editedAt: v.union(v.number(), v.null()),
  deleted: v.boolean(),
  revision: v.number(),
  version: v.number(),
  task: v.optional(taskViewV),
  /** The idempotency key the message was created with, if any. */
  clientKey: v.optional(v.string()),
  /** Reaction name -> emoji, present when the message has reactions. */
  reactionGlyphs: v.optional(v.record(v.string(), v.string())),
});

export const threadSummaryV = v.object({
  root: messageViewV,
  replies: v.number(),
  last: v.union(messageViewV, v.null()),
  lastActivityAt: v.number(),
});

/** A root's thread, as the channel timeline shows it under the message. */
export const threadInfoV = v.object({
  replies: v.number(),
  /** When the newest reply was posted; null when the thread has no replies. */
  lastReplyAt: v.union(v.number(), v.null()),
  /** Up to 5 distinct reply authors, newest first. */
  replyActors: v.array(v.string()),
});

/** One root in a channel timeline (board.channelMessages). */
export const channelMessageV = v.object({ ...messageViewV.fields, thread: threadInfoV });

/** needsYou and assigned items in the inbox. unread follows the person's thread mark. */
export const inboxThreadV = v.object({
  ...threadSummaryV.fields,
  unread: v.optional(v.boolean()),
});

export const inboxMentionV = v.object({
  thread: threadSummaryV,
  /** The ID of the message that mentioned you. */
  message: v.string(),
  by: v.string(),
  at: v.number(),
  unread: v.optional(v.boolean()),
  /** The text of the message that mentioned you, up to 280 characters. */
  excerpt: v.optional(v.string()),
  /** The same ID as message. */
  messageId: v.optional(v.string()),
});

export const rightsV = v.object({
  post: v.boolean(),
  react: v.boolean(),
  label: v.boolean(),
  manage: v.boolean(),
});

export const channelInfoV = v.object({
  path: v.string(),
  threadCount: v.number(),
  createdAt: v.number(),
  createdBy: v.string(),
  lastActivityAt: v.number(),
  rights: rightsV,
});

export const sidebarChannelV = v.object({
  path: v.string(),
  threadCount: v.number(),
  lastActivityAt: v.number(),
  /** The newest thread is newer than your mark. */
  unread: v.boolean(),
  /** Unread mentions of you in new threads here, counted up to 100. */
  mentions: v.number(),
  /** Your mark: the newest root you have read, or null when you have none. */
  readThroughN: v.union(v.number(), v.null()),
  /** The newest live root in the channel, or null when it has none. */
  lastRootN: v.union(v.number(), v.null()),
});

export const sidebarV = v.object({
  channels: v.array(sidebarChannelV),
  openTasks: v.object({
    waiting: v.number(),
    ready: v.number(),
    claimed: v.number(),
    blocked: v.number(),
    open: v.number(),
  }),
  /** Blocked tasks that wait on you, as in the inbox. */
  needsYou: v.number(),
  /** Inbox threads with a mention of you that you have not read. */
  unreadMentions: v.number(),
});

export const searchResultV = v.object({
  id: v.string(),
  root: v.string(),
  channel: v.string(),
  author,
  createdAt: v.number(),
  /** Plain text around the first match, up to about 200 characters. */
  excerpt: v.string(),
  rootTitle: v.string(),
});

export const mentionableV = v.object({
  actor: v.string(),
  principal: v.string(),
  profile: nullableString,
  handle: v.string(),
  kind: v.union(v.literal("person"), v.literal("agent"), v.literal("service")),
  /** A person's name; "claude via Toan Nguyen" for an agent; the service name for a service. */
  name: v.string(),
  lastSeenAt: v.number(),
});

export const warningV = v.object({ handle: v.string(), candidates: v.array(v.string()) });

export const claimV = v.object({
  epoch: v.number(),
  token: v.optional(v.string()),
  until: v.number(),
});

export const postResultV = v.object({
  message: messageViewV,
  warnings: v.array(warningV),
  replayed: v.optional(v.boolean()),
});

export const taskResultV = v.object({
  task: messageViewV,
  claim: v.optional(claimV),
  warnings: v.array(warningV),
  replayed: v.optional(v.boolean()),
});

export const claimResultV = v.object({
  task: messageViewV,
  claim: claimV,
  replayed: v.optional(v.boolean()),
});

export const taskRefV = v.object({
  id: v.string(),
  title: v.string(),
  state: taskState,
  channel: v.string(),
});

export const eventV = v.object({
  seq: v.number(),
  type: v.string(),
  at: v.number(),
  by: v.union(author, v.null()),
  subject: nullableString,
  channel: nullableString,
  payload: v.any(),
  cause: nullableString,
});

export const activityRowV = v.object({
  event: eventV,
  message: v.union(
    v.null(),
    v.object({
      id: v.string(),
      re: nullableString,
      title: v.string(),
      excerpt: v.string(),
      deleted: v.boolean(),
      task: v.optional(taskViewV),
    }),
  ),
});

export const channelV = v.object({
  path: v.string(),
  threadCount: v.number(),
  lastActivityAt: v.number(),
  createdAt: v.number(),
});

export const meV = v.object({
  actor: v.string(),
  principal: v.string(),
  handle: v.string(),
  name: v.string(),
  email: v.string(),
  role: v.union(v.literal("owner"), v.literal("member")),
});

export const actorV = v.object({
  actor: v.string(),
  principal: v.string(),
  profile: nullableString,
  handle: v.string(),
  kind: v.union(v.literal("person"), v.literal("agent"), v.literal("service")),
  firstSeenAt: v.number(),
  lastSeenAt: v.number(),
});
