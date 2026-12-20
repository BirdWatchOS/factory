// Validators for what the board's functions return. The viewer gets typed results from these.
// Every object is strict: a result with a field the validator does not name fails the check, so
// a view never sends more than its type says.
import * as z from "zod";

export const author = z.strictObject({
  actor: z.string(),
  principal: z.string(),
  profile: z.union([z.string(), z.null()]),
});

export const taskState = z.union([
  z.literal("waiting"),
  z.literal("ready"),
  z.literal("claimed"),
  z.literal("blocked"),
  z.literal("completed"),
  z.literal("failed"),
  z.literal("canceled"),
]);

export const permission = z.union([
  z.literal("read"),
  z.literal("post"),
  z.literal("react"),
  z.literal("label"),
  z.literal("manage"),
]);

export const grantEntry = z.strictObject({ channel: z.string(), can: z.array(permission) });

/** Who can find a members-only channel: everyone in the board, or only its members. */
export const visibility = z.union([z.literal("public"), z.literal("private")]);

const nullableString = z.union([z.string(), z.null()]);

/** everyone: every person is a member, with no rows. members: only its member rows. */
export const channelKindV = z.union([z.literal("everyone"), z.literal("members")]);

export const holdV = z.strictObject({
  kind: nullableString,
  reason: z.string(),
  by: z.string(),
  at: z.number(),
});

export const taskViewV = z.strictObject({
  state: taskState,
  owner: z.string(),
  createdBy: z.string(),
  for: nullableString,
  needs: z.array(z.string()),
  epoch: z.number(),
  claim: z.union([
    z.null(),
    z.strictObject({ actor: z.string(), until: z.number(), epoch: z.number() }),
  ]),
  hold: z.union([z.null(), holdV]),
  result: nullableString,
  reason: nullableString,
  updatedAt: z.number(),
});

/** A file as message views, the upload finish and the file routes show it (lib/files.ts fileView). */
export const fileViewV = z.strictObject({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  size: z.number(),
  width: z.union([z.number(), z.null()]),
  height: z.union([z.number(), z.null()]),
  durationMs: z.union([z.number(), z.null()]),
  animated: z.boolean(),
  hasAlpha: z.boolean(),
  lines: z.union([z.number(), z.null()]),
  placeholder: z.union([z.string(), z.null()]),
  preview: z.union([z.literal("pending"), z.literal("ready"), z.literal("none")]),
  scan: z.union([
    z.literal("off"),
    z.literal("pending"),
    z.literal("clean"),
    z.literal("threat"),
    z.literal("failed"),
  ]),
});

export const messageViewV = z.strictObject({
  id: z.string(),
  board: z.string(),
  channel: nullableString,
  title: z.string().optional(),
  re: nullableString,
  replyTo: nullableString,
  text: z.string(),
  author,
  labels: z.record(z.string(), z.string()),
  reactions: z.record(z.string(), z.array(z.string())),
  mentions: z.array(z.string()),
  createdAt: z.number(),
  editedAt: z.union([z.number(), z.null()]),
  deleted: z.boolean(),
  revision: z.number(),
  version: z.number(),
  task: taskViewV.optional(),
  /** The idempotency key the message was created with, if any. */
  clientKey: z.string().optional(),
  /** Reaction name -> emoji, present when the message has reactions. */
  reactionGlyphs: z.record(z.string(), z.string()).optional(),
  /** The files the message carries, in order; present when it carries at least one. */
  attachments: z.array(fileViewV).optional(),
});

export const linkViewV = z.union([
  z.strictObject({
    id: z.string(),
    kind: z.union([z.literal("thread"), z.literal("task")]),
    title: z.string(),
    channel: nullableString,
    state: taskState.optional(),
    assignee: z.string().optional(),
    replyCount: z.number(),
    lastActivityAt: z.number(),
    by: z.string(),
    at: z.number(),
  }),
  z.strictObject({ kind: z.literal("thread"), private: z.literal(true) }),
]);
export const linkedV = z.strictObject({
  tasks: z.array(z.strictObject({ id: z.string(), title: z.string(), state: taskState })),
  threads: z.array(z.strictObject({ id: z.string(), title: z.string(), channel: nullableString })),
  taskCount: z.number(),
  threadCount: z.number(),
  privateCount: z.number(),
});

export const threadSummaryV = z.strictObject({
  title: z.string().optional(),
  linked: linkedV.optional(),
  /** Up to five distinct repliers, newest first. */
  replyActors: z.array(z.string()).optional(),
  root: messageViewV,
  replies: z.number(),
  last: z.union([messageViewV, z.null()]),
  lastActivityAt: z.number(),
});

/** needsYou and assigned items in the inbox. unread follows the person's thread mark. */
export const inboxThreadV = z.strictObject({
  ...threadSummaryV.shape,
  unread: z.boolean().optional(),
});

export const inboxMentionV = z.strictObject({
  thread: threadSummaryV,
  /** The ID of the message that mentioned you. */
  message: z.string(),
  by: z.string(),
  at: z.number(),
  unread: z.boolean().optional(),
  /** The text of the message that mentioned you, up to 280 characters. */
  excerpt: z.string().optional(),
  /** The same ID as message. */
  messageId: z.string().optional(),
});

export const rightsV = z.strictObject({
  post: z.boolean(),
  react: z.boolean(),
  label: z.boolean(),
  manage: z.boolean(),
});

/** What the caller may do in a channel: the four board rights, then the channel's own. */
export const channelRightsV = z.strictObject({
  ...rightsV.shape,
  /** Change the topic and description. */
  edit: z.boolean(),
  /** Join: a public members-only channel you are not in. */
  join: z.boolean(),
  /** Leave: false for an everyone channel, and for the last active member of a private one. */
  leave: z.boolean(),
  addMembers: z.boolean(),
  /** Remove others: channel managers (the creator, board owners). */
  removeMembers: z.boolean(),
  /** Make it public or private. Making one with sub-channels private needs a board owner. */
  changeVisibility: z.boolean(),
  /** Turn an everyone channel into a members-only one: board owners. */
  limitToMembers: z.boolean(),
});

export const channelMembershipV = z.strictObject({
  /** Every person is a member of an everyone channel. */
  isMember: z.boolean(),
  kind: channelKindV,
  visibility,
  /** Member rows; for an everyone channel, the people who are not disabled. */
  memberCount: z.number(),
  /** The nearest private channel above this one: only its members can see this one. */
  openTo: nullableString,
});

export const channelInfoV = z.strictObject({
  path: z.string(),
  threadCount: z.number(),
  createdAt: z.number(),
  createdBy: z.string(),
  lastActivityAt: z.number(),
  topic: nullableString,
  description: nullableString,
  updatedAt: z.union([z.number(), z.null()]),
  membership: channelMembershipV,
  /** Channels under this one that you can see. */
  subChannels: z.number(),
  rights: channelRightsV,
});

export const channelMemberV = z.strictObject({
  principal: z.string(),
  kind: z.union([z.literal("person"), z.literal("service")]),
  handle: z.string(),
  name: z.string(),
  /** A person's board role; null for services. */
  role: z.union([z.literal("owner"), z.literal("member"), z.null()]),
  /** A disabled person (shown to board owners only), or a service with no live key. */
  disabled: z.boolean(),
  /** Made the channel. */
  creator: z.boolean(),
  /** Who added the row, and when; null for everyone channels. */
  addedBy: nullableString,
  addedAt: z.union([z.number(), z.null()]),
  /** A service whose key gives it no read on this channel, so membership alone does nothing. */
  noAccess: z.boolean(),
});

export const channelMembersV = z.union([
  z.null(),
  z.strictObject({
    kind: channelKindV,
    members: z.array(channelMemberV),
    /** The list stopped at 1,000. */
    more: z.boolean(),
  }),
]);

export const sidebarChannelV = z.strictObject({
  path: z.string(),
  /** Always sent. Optional so the web app can build rows optimistically. */
  kind: channelKindV.optional(),
  visibility: visibility.optional(),
  openTo: nullableString.optional(),
  /** The newest thread is newer than your mark. */
  unread: z.boolean(),
  /** Unread mentions of you in new threads here, counted up to 100. */
  mentions: z.number(),
  /** Your mark: the newest root you have read, or null when you have none. */
  readThroughN: z.union([z.number(), z.null()]),
  /** The newest live root in the channel, or null when it has none. */
  lastRootN: z.union([z.number(), z.null()]),
});

export const sidebarV = z.strictObject({
  channels: z.array(sidebarChannelV),
  openTasks: z.strictObject({
    waiting: z.number(),
    ready: z.number(),
    claimed: z.number(),
    blocked: z.number(),
    open: z.number(),
  }),
  /** Blocked tasks that wait on you, as in the inbox. */
  needsYou: z.number(),
  /** Inbox threads with a mention of you that you have not read. */
  unreadMentions: z.number(),
});

export const searchResultV = z.strictObject({
  state: taskState.optional(),
  kind: z.union([z.literal("thread"), z.literal("task")]),
  id: z.string(),
  root: z.string(),
  channel: nullableString,
  author,
  createdAt: z.number(),
  /** Plain text around the first match, up to about 200 characters. */
  excerpt: z.string(),
  rootTitle: z.string(),
});

export const mentionableV = z.strictObject({
  actor: z.string(),
  principal: z.string(),
  profile: nullableString,
  handle: z.string(),
  kind: z.union([z.literal("person"), z.literal("agent"), z.literal("service")]),
  /** A person's name; "claude via Toan Nguyen" for an agent; the service name for a service. */
  name: z.string(),
});

export const warningV = z.strictObject({ handle: z.string(), candidates: z.array(z.string()) });

export const claimV = z.strictObject({
  epoch: z.number(),
  token: z.string().optional(),
  until: z.number(),
});

export const postResultV = z.strictObject({
  message: messageViewV,
  warnings: z.array(warningV),
  replayed: z.boolean().optional(),
  /** Mentioned actors who are not in this private channel: they got no inbox item. */
  notInChannel: z.array(z.string()).optional(),
});

export const taskResultV = z.strictObject({
  task: messageViewV,
  claim: claimV.optional(),
  warnings: z.array(warningV),
  replayed: z.boolean().optional(),
  notInChannel: z.array(z.string()).optional(),
});

export const claimResultV = z.strictObject({
  task: messageViewV,
  claim: claimV,
  replayed: z.boolean().optional(),
});

export const taskRefV = z.strictObject({
  id: z.string(),
  title: z.string(),
  state: taskState,
  channel: nullableString,
});

export const eventV = z.strictObject({
  seq: z.number(),
  type: z.string(),
  at: z.number(),
  by: z.union([author, z.null()]),
  subject: nullableString,
  channel: nullableString,
  payload: z.unknown(),
  cause: nullableString,
});

export const activityRowV = z.strictObject({
  event: eventV,
  /** The other readable root in a link or move event. Missing in older responses. */
  other: z
    .strictObject({
      id: z.string(),
      kind: z.union([z.literal("thread"), z.literal("task")]),
      title: z.string(),
      channel: nullableString,
      state: taskState.optional(),
    })
    .optional(),
  message: z.union([
    z.null(),
    z.strictObject({
      id: z.string(),
      re: nullableString,
      kind: z.union([z.literal("thread"), z.literal("task")]).optional(),
      title: z.string(),
      excerpt: z.string(),
      deleted: z.boolean(),
      task: taskViewV.optional(),
    }),
  ]),
});

export const channelV = z.strictObject({
  path: z.string(),
  threadCount: z.number(),
  lastActivityAt: z.number(),
  createdAt: z.number(),
  /** Always sent; optional only for older clients' types. */
  kind: channelKindV.optional(),
  visibility: visibility.optional(),
  topic: nullableString.optional(),
  description: nullableString.optional(),
});

/** createChannel: the channel, and services added whose keys give them no read there. */
export const createChannelV = z.strictObject({
  ...channelV.shape,
  noAccess: z.array(z.string()).optional(),
});

/** One row of the channel browser. */
export const browseChannelV = z.strictObject({
  path: z.string(),
  kind: channelKindV,
  visibility,
  openTo: nullableString,
  topic: nullableString,
  description: nullableString,
  memberCount: z.number(),
  isMember: z.boolean(),
  threadCount: z.number(),
  lastActivityAt: z.number(),
  createdAt: z.number(),
  createdBy: z.string(),
});

export const addMembersResultV = z.strictObject({
  added: z.array(z.string()),
  already: z.array(z.string()),
  /** Services added whose keys give them no read on this channel. */
  noAccess: z.array(z.string()),
});

export const meV = z.strictObject({
  actor: z.string(),
  principal: z.string(),
  handle: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.union([z.literal("owner"), z.literal("member")]),
});

export const actorV = z.strictObject({
  actor: z.string(),
  principal: z.string(),
  profile: nullableString,
  handle: z.string(),
  kind: z.union([z.literal("person"), z.literal("agent"), z.literal("service")]),
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
});

// ---------- files ----------

/**
 * The upload start's answer: an upload form while the file is pending, or the file once a
 * replay finds it ready. replayed is true on a replay of the same idempotency key.
 */
export const startUploadResultV = z.union([
  z.strictObject({
    id: z.string(),
    state: z.literal("pending"),
    url: z.string(),
    fields: z.record(z.string(), z.string()),
    expiresAt: z.number(),
    replayed: z.literal(true).optional(),
  }),
  z.strictObject({
    id: z.string(),
    state: z.literal("ready"),
    file: fileViewV,
    replayed: z.literal(true).optional(),
  }),
]);

export const finishUploadResultV = z.strictObject({ file: fileViewV });

/** The live message that carries a file, as the Files list and the file page show it. */
export const fileMessageV = z.strictObject({
  id: z.string(),
  /** The thread's or task's root: the message itself for an opening post. */
  root: z.string(),
  /** null in the task scope. */
  channel: nullableString,
  author,
  createdAt: z.number(),
});

/** One page of the Files list (files.listFiles): a row per file per message that carries it. */
export const fileListV = z.strictObject({
  files: z.array(z.strictObject({ file: fileViewV, message: fileMessageV })),
  /** Pass as before for the next page; null at the end. */
  next: nullableString,
});

/** The file page's data (files.describe). board is null for a profile photo. */
export const fileDescriptionV = z.strictObject({
  file: fileViewV,
  board: nullableString,
  message: z.union([fileMessageV, z.null()]),
});
