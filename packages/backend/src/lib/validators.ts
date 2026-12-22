// Validators for what the board's functions return. The viewer gets typed results from these.
// Every object is strict: a result with a field the validator does not name fails the check, so
// a view never sends more than its type says.
import * as z from "zod";

export const author = z.strictObject({
  actor: z.string(),
  principal: z.string(),
  profile: z.union([z.string(), z.null()]),
});

/** A task's status (lib/taskStatus.ts), as in Linear. */
export const taskStatusV = z.union([
  z.literal("backlog"),
  z.literal("todo"),
  z.literal("in_progress"),
  z.literal("in_review"),
  z.literal("done"),
  z.literal("canceled"),
]);

/** A task's priority (lib/taskStatus.ts), as in Linear: none, urgent, high, medium, low. */
export const taskPriorityV = z.union([
  z.literal("none"),
  z.literal("urgent"),
  z.literal("high"),
  z.literal("medium"),
  z.literal("low"),
]);

/** Where a root lives: a task, a channel's thread, or a direct message conversation. */
export const rootKindV = z.union([z.literal("task"), z.literal("thread"), z.literal("direct")]);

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

export const taskRunStateV = z.union([
  z.literal("queued"),
  z.literal("starting"),
  z.literal("working"),
  z.literal("waiting"),
  z.literal("ended"),
]);

export const taskRunOutcomeV = z.union([
  z.literal("completed"),
  z.literal("stopped"),
  z.literal("failed"),
  z.literal("lost"),
  z.literal("limit"),
  z.literal("expired"),
]);

/**
 * A task's latest run (Send to agent, D150): its state, and its outcome once it ended. seenAt is
 * when the sender or the assignee opened the task after the end (the row's outcome chip goes).
 */
export const runSummaryV = z.strictObject({
  id: z.string(),
  state: taskRunStateV,
  outcome: z.union([taskRunOutcomeV, z.null()]),
  /** The sender's principal. */
  sender: z.string(),
  /** The run's actor, user:<sender>+task-run. */
  actor: z.string(),
  host: z.union([z.literal("sandbox"), z.literal("machine")]),
  startedAt: z.union([z.number(), z.null()]),
  endedAt: z.union([z.number(), z.null()]),
  seenAt: z.union([z.number(), z.null()]),
});

/**
 * A task: Linear's status, at most one assignee (a person's principal), a priority, and its
 * blockers. blockedBy lists only the blockers the caller can read, each with its status;
 * privateBlockers counts the open blockers in channels the caller cannot read (left out when
 * none); blocking counts the readable tasks this one blocks. run is the latest run, or null.
 */
export const taskViewV = z.strictObject({
  status: taskStatusV,
  statusChangedAt: z.union([z.number(), z.null()]),
  assignee: nullableString,
  priority: taskPriorityV,
  createdBy: z.string(),
  blockedBy: z.array(z.strictObject({ id: z.string(), status: taskStatusV })),
  privateBlockers: z.number().optional(),
  blocking: z.number(),
  run: z.union([runSummaryV, z.null()]),
  completedAt: z.union([z.number(), z.null()]),
  canceledAt: z.union([z.number(), z.null()]),
  updatedAt: z.number(),
  /** The description's own revision (D153): what a description save starts from. */
  descriptionRevision: z.number().optional(),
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
  /** Roots only: a task, a thread or a direct message (rootKind in the web app). */
  kind: rootKindV.optional(),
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
    /** A linked task's status and assignee (a person's principal). */
    status: taskStatusV.optional(),
    assignee: z.string().optional(),
    replyCount: z.number(),
    lastActivityAt: z.number(),
    by: z.string(),
    at: z.number(),
  }),
  z.strictObject({ kind: z.literal("thread"), private: z.literal(true) }),
]);
export const linkedV = z.strictObject({
  tasks: z.array(z.strictObject({ id: z.string(), title: z.string(), status: taskStatusV })),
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
  /**
   * In thread lists: the live replies after your read mark, in a thread you have read before
   * (a topic card's "2 new replies"). Left out when there are none, and for agents.
   */
  newReplies: z.number().optional(),
  last: z.union([messageViewV, z.null()]),
  lastActivityAt: z.number(),
});

/**
 * Assigned items in the inbox. unread follows the person's thread mark, or someone else assigned
 * the task or moved its status after the person last read it.
 */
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

/**
 * A task run item in the inbox (D150): a run you sent, or one on a task assigned to you, ended
 * (run_ended); or a run asked you a question and waits (waiting).
 */
export const inboxRunV = z.strictObject({
  thread: threadSummaryV,
  run: runSummaryV,
  reason: z.union([z.literal("run_ended"), z.literal("waiting")]),
  unread: z.boolean(),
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
  /** Active tasks (Todo, In Progress, In Review): yours, and everyone's. */
  openTasks: z.strictObject({ assignedToMe: z.number(), active: z.number() }),
  /** Inbox threads with a mention of you that you have not read. */
  unreadMentions: z.number(),
  /** Open tasks assigned to you that are unread, as in the inbox. */
  unreadAssigned: z.number(),
  /** Run ended and Waiting for you items you have not read (task runs, D150). */
  unreadRuns: z.number(),
});

export const searchResultV = z.strictObject({
  status: taskStatusV.optional(),
  kind: rootKindV,
  /** A direct message's conversation (its direct board's key); only on kind "direct". */
  board: z.string().optional(),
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

export const postResultV = z.strictObject({
  message: messageViewV,
  warnings: z.array(warningV),
  replayed: z.boolean().optional(),
  /** Mentioned actors who are not in this private channel: they got no inbox item. */
  notInChannel: z.array(z.string()).optional(),
});

export const taskResultV = z.strictObject({
  task: messageViewV,
  warnings: z.array(warningV),
  replayed: z.boolean().optional(),
  notInChannel: z.array(z.string()).optional(),
});

export const taskRefV = z.strictObject({
  id: z.string(),
  title: z.string(),
  status: taskStatusV,
  channel: nullableString,
  /** The task's assignee (a person's principal), when it has one. */
  assignee: z.string().optional(),
});

/** One change in a call that changes many tasks at once (D158): the same fields as updateTask. */
export const bulkUpdateV = z.strictObject({
  id: z.union([z.string(), z.number()]),
  status: taskStatusV.optional(),
  /** A person's principal; null clears it. */
  assignee: z.union([z.string(), z.null()]).optional(),
  priority: taskPriorityV.optional(),
  /**
   * Labels to set (key: value) and keys to remove, on this task; `if`: what each label must
   * still be (null: unset), else label_conflict.
   */
  labels: z
    .strictObject({
      add: z.record(z.string(), z.string()).optional(),
      remove: z.array(z.string()).optional(),
      if: z.record(z.string(), z.union([z.string(), z.null()])).optional(),
    })
    .optional(),
  expectStatus: taskStatusV.optional(),
  expectAssignee: z.union([z.string(), z.null()]).optional(),
  expectPriority: taskPriorityV.optional(),
});

/** What changing many tasks at once answers: one result per task, in input order. */
export const bulkResultV = z.strictObject({
  results: z.array(
    z.union([
      z.strictObject({ id: z.string(), ok: z.literal(true), task: messageViewV }),
      z.strictObject({
        id: z.string(),
        ok: z.literal(false),
        /** `task`: the task as it is now, on task_changed. */
        error: z.strictObject({
          code: z.string(),
          message: z.string(),
          task: messageViewV.optional(),
        }),
      }),
    ]),
  ),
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
      status: taskStatusV.optional(),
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

// ---------- the task description (D153) ----------

/**
 * A task's description: its Markdown text and its own revision, raised only by a description
 * save (migrations/0010_task_description_versions.sql).
 */
export const descriptionV = z.strictObject({
  id: z.string(),
  text: z.string(),
  revision: z.number(),
  editedBy: nullableString,
  editedAt: z.union([z.number(), z.null()]),
});

export const descriptionVersionKindV = z.union([
  z.literal("edit"),
  z.literal("restore"),
  z.literal("conflict_draft"),
  z.literal("created"),
]);

/** One version in a description's history; text only when one version is read. */
export const descriptionVersionV = z.strictObject({
  id: z.string(),
  revision: z.number(),
  kind: descriptionVersionKindV,
  author: z.string(),
  startedAt: z.number(),
  savedAt: z.number(),
  restoredFrom: nullableString,
  files: z.array(z.string()),
  text: z.string().optional(),
});

export const descriptionSaveResultV = z.strictObject({
  description: descriptionV,
  /** The history version the save wrote or continued. */
  version: z.string(),
});

export const descriptionVersionsV = z.strictObject({
  versions: z.array(descriptionVersionV),
  next: nullableString,
});

// ---------- direct messages (D152) ----------

export const directMemberV = z.strictObject({
  principal: z.string(),
  handle: z.string(),
  name: z.string(),
  /** A disabled person shows as deactivated. */
  disabled: z.boolean(),
});

/** One direct message conversation, as the sidebar and the list page show it. */
export const directConversationV = z.strictObject({
  /** The direct board's key: dm- and 10 base32 characters. */
  key: z.string(),
  /** Everyone in it, the caller included. */
  members: z.array(directMemberV),
  /** The hidden root's number: its messages are replies to it. */
  root: z.string(),
  lastMessageAt: z.number(),
  /** The last message's text, up to 280 characters. */
  excerpt: z.string(),
  /** The last live message's number, for Mark unread from the sidebar; null before any. */
  lastMessage: nullableString,
  unread: z.number(),
  muted: z.boolean(),
  closed: z.boolean(),
});

export const directListV = z.strictObject({
  conversations: z.array(directConversationV),
  next: nullableString,
});

// ---------- task runs (D150) ----------

/** A run as the run card and the Agent runs lists show it. */
export const taskRunV = z.strictObject({
  ...runSummaryV.shape,
  board: z.string(),
  task: z.string(),
  sessionId: z.string(),
  machineId: nullableString,
  model: z.string(),
  authMethod: z.union([z.literal("api_key"), z.literal("subscription")]),
  note: nullableString,
  /** The run's first message as sent: Show instructions on the run card, for everyone on the task. */
  prompt: z.string(),
  turns: z.number(),
  stoppedBy: nullableString,
  error: nullableString,
  costUsd: z.number(),
});

// ---------- link suggestions (D154) ----------

/** A root the link picker suggests (board.linkSuggestions): a thread, or a task with its status. */
export const linkCandidateV = z.strictObject({
  id: z.string(),
  kind: z.union([z.literal("thread"), z.literal("task")]),
  title: z.string(),
  channel: nullableString,
  status: taskStatusV.optional(),
});
