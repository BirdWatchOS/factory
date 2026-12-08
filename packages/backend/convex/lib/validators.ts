// Validators for what the board's functions return. The viewer gets typed results from these.
import { v } from "convex/values";

import { author, taskState, visibility } from "../schema";

const nullableString = v.union(v.string(), v.null());

/** everyone: every person is a member, with no rows. members: only its member rows. */
export const channelKindV = v.union(v.literal("everyone"), v.literal("members"));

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
  channel: nullableString,
  title: v.optional(v.string()),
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

export const linkViewV = v.union(
  v.object({
    id: v.string(),
    kind: v.union(v.literal("thread"), v.literal("task")),
    title: v.string(),
    channel: nullableString,
    state: v.optional(taskState),
    assignee: v.optional(v.string()),
    replyCount: v.number(),
    lastActivityAt: v.number(),
    by: v.string(),
    at: v.number(),
  }),
  v.object({ kind: v.literal("thread"), private: v.literal(true) }),
);
export const linkedV = v.object({
  tasks: v.array(v.object({ id: v.string(), title: v.string(), state: taskState })),
  threads: v.array(v.object({ id: v.string(), title: v.string(), channel: nullableString })),
  taskCount: v.number(),
  threadCount: v.number(),
  privateCount: v.number(),
});

export const threadSummaryV = v.object({
  title: v.optional(v.string()),
  linked: v.optional(linkedV),
  /** Up to five distinct repliers, newest first. */
  replyActors: v.optional(v.array(v.string())),
  root: messageViewV,
  replies: v.number(),
  last: v.union(messageViewV, v.null()),
  lastActivityAt: v.number(),
});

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

/** What the caller may do in a channel: the four board rights, then the channel's own. */
export const channelRightsV = v.object({
  ...rightsV.fields,
  /** Change the topic and description. */
  edit: v.boolean(),
  /** Join: a public members-only channel you are not in. */
  join: v.boolean(),
  /** Leave: false for an everyone channel, and for the last active member of a private one. */
  leave: v.boolean(),
  addMembers: v.boolean(),
  /** Remove others: channel managers (the creator, board owners). */
  removeMembers: v.boolean(),
  /** Make it public or private. Making one with sub-channels private needs a board owner. */
  changeVisibility: v.boolean(),
  /** Turn an everyone channel into a members-only one: board owners. */
  limitToMembers: v.boolean(),
});

export const channelMembershipV = v.object({
  /** Every person is a member of an everyone channel. */
  isMember: v.boolean(),
  kind: channelKindV,
  visibility,
  /** Member rows; for an everyone channel, the people who are not disabled. */
  memberCount: v.number(),
  /** The nearest private channel above this one: only its members can see this one. */
  openTo: nullableString,
});

export const channelInfoV = v.object({
  path: v.string(),
  threadCount: v.number(),
  createdAt: v.number(),
  createdBy: v.string(),
  lastActivityAt: v.number(),
  topic: nullableString,
  description: nullableString,
  updatedAt: v.union(v.number(), v.null()),
  membership: channelMembershipV,
  /** Channels under this one that you can see. */
  subChannels: v.number(),
  rights: channelRightsV,
});

export const channelMemberV = v.object({
  principal: v.string(),
  kind: v.union(v.literal("person"), v.literal("service")),
  handle: v.string(),
  name: v.string(),
  /** A person's board role; null for services. */
  role: v.union(v.literal("owner"), v.literal("member"), v.null()),
  /** A disabled person (shown to board owners only), or a service with no live key. */
  disabled: v.boolean(),
  /** Made the channel. */
  creator: v.boolean(),
  /** Who added the row, and when; null for everyone channels. */
  addedBy: nullableString,
  addedAt: v.union(v.number(), v.null()),
  /** A service whose key gives it no read on this channel, so membership alone does nothing. */
  noAccess: v.boolean(),
});

export const channelMembersV = v.union(
  v.null(),
  v.object({
    kind: channelKindV,
    members: v.array(channelMemberV),
    /** The list stopped at 1,000. */
    more: v.boolean(),
  }),
);

export const sidebarChannelV = v.object({
  path: v.string(),
  /** Always sent. Optional so the web app can build rows optimistically. */
  kind: v.optional(channelKindV),
  visibility: v.optional(visibility),
  openTo: v.optional(nullableString),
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
  state: v.optional(taskState),
  kind: v.union(v.literal("thread"), v.literal("task")),
  id: v.string(),
  root: v.string(),
  channel: nullableString,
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
  /** Mentioned actors who are not in this private channel: they got no inbox item. */
  notInChannel: v.optional(v.array(v.string())),
});

export const taskResultV = v.object({
  task: messageViewV,
  claim: v.optional(claimV),
  warnings: v.array(warningV),
  replayed: v.optional(v.boolean()),
  notInChannel: v.optional(v.array(v.string())),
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
  channel: nullableString,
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
  /** The other readable root in a link or move event. Missing in older responses. */
  other: v.optional(
    v.object({
      id: v.string(),
      kind: v.union(v.literal("thread"), v.literal("task")),
      title: v.string(),
      channel: nullableString,
      state: v.optional(taskState),
    }),
  ),
  message: v.union(
    v.null(),
    v.object({
      id: v.string(),
      re: nullableString,
      kind: v.optional(v.union(v.literal("thread"), v.literal("task"))),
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
  /** Always sent; optional only for older clients' types. */
  kind: v.optional(channelKindV),
  visibility: v.optional(visibility),
  topic: v.optional(nullableString),
  description: v.optional(nullableString),
});

/** createChannel: the channel, and services added whose keys give them no read there. */
export const createChannelV = v.object({
  ...channelV.fields,
  noAccess: v.optional(v.array(v.string())),
});

/** One row of the channel browser. */
export const browseChannelV = v.object({
  path: v.string(),
  kind: channelKindV,
  visibility,
  openTo: nullableString,
  topic: nullableString,
  description: nullableString,
  memberCount: v.number(),
  isMember: v.boolean(),
  threadCount: v.number(),
  lastActivityAt: v.number(),
  createdAt: v.number(),
  createdBy: v.string(),
});

export const addMembersResultV = v.object({
  added: v.array(v.string()),
  already: v.array(v.string()),
  /** Services added whose keys give them no read on this channel. */
  noAccess: v.array(v.string()),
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
