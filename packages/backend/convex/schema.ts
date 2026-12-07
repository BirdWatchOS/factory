// The board's tables in Convex. The event log (events) records every change to board content;
// the other board tables are kept up to date in the same transaction as each event.
// People sign in through Better Auth, whose tables live in its Convex component.
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const author = v.object({
  actor: v.string(),
  principal: v.string(),
  profile: v.union(v.string(), v.null()),
});

export const taskState = v.union(
  v.literal("waiting"),
  v.literal("ready"),
  v.literal("claimed"),
  v.literal("blocked"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("canceled"),
);

export const permission = v.union(
  v.literal("read"),
  v.literal("post"),
  v.literal("react"),
  v.literal("label"),
  v.literal("manage"),
);

export const grantEntry = v.object({ channel: v.string(), can: v.array(permission) });

export default defineSchema({
  /** A person who may sign in. principal = "user:<handle>". */
  people: defineTable({
    authUserId: v.string(),
    email: v.string(),
    name: v.string(),
    handle: v.string(),
    role: v.union(v.literal("owner"), v.literal("member")),
    createdAt: v.number(),
    disabledAt: v.optional(v.number()),
  })
    .index("by_auth_user", ["authUserId"])
    .index("by_handle", ["handle"])
    .index("by_email", ["email"]),

  /** API tokens. A person token acts as that person; a service key as service:<name>. */
  tokens: defineTable({
    kind: v.union(v.literal("person"), v.literal("service")),
    name: v.string(),
    principal: v.string(),
    hash: v.string(),
    hint: v.string(),
    can: v.optional(v.array(grantEntry)),
    createdBy: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_hash", ["hash"])
    .index("by_principal", ["principal"])
    .index("by_kind", ["kind"]),

  /** Every principal and profile that has acted. actor = principal or principal+profile. */
  actors: defineTable({
    actor: v.string(),
    principal: v.string(),
    profile: v.union(v.string(), v.null()),
    handle: v.string(),
    kind: v.union(v.literal("person"), v.literal("agent"), v.literal("service")),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
  })
    .index("by_actor", ["actor"])
    .index("by_handle", ["handle"])
    .index("by_principal", ["principal"])
    .index("by_last_seen", ["lastSeenAt"]),

  boards: defineTable({
    name: v.string(),
    key: v.string(),
    nextMessage: v.number(),
    nextSeq: v.number(),
    createdAt: v.number(),
    createdBy: v.string(),
  }).index("by_key", ["key"]),

  channels: defineTable({
    boardId: v.id("boards"),
    path: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
    threadCount: v.number(),
    lastActivityAt: v.number(),
  }).index("by_board_path", ["boardId", "path"]),

  /** Roots and replies. A root has re = null. Thread fields are kept on roots only. */
  messages: defineTable({
    boardId: v.id("boards"),
    n: v.number(),
    channel: v.string(),
    re: v.union(v.number(), v.null()),
    replyTo: v.union(v.number(), v.null()),
    text: v.string(),
    author,
    labels: v.array(v.object({ key: v.string(), value: v.string() })),
    reactions: v.array(v.object({ emoji: v.string(), actors: v.array(v.string()) })),
    mentions: v.array(v.string()),
    createdAt: v.number(),
    editedAt: v.union(v.number(), v.null()),
    deleted: v.boolean(),
    deletedBy: v.union(v.string(), v.null()),
    revision: v.number(),
    version: v.number(),
    replyCount: v.number(),
    lastReplyN: v.union(v.number(), v.null()),
    lastPostN: v.number(),
    lastActivityAt: v.number(),
    isTask: v.boolean(),
    /** Roots only: up to 5 distinct reply authors, newest first. Missing on older roots. */
    replyActors: v.optional(v.array(v.string())),
    /** The idempotency key the message was created with, so a client can match its pending row. */
    clientKey: v.optional(v.string()),
  })
    .index("by_board_n", ["boardId", "n"])
    .index("by_board_re_activity", ["boardId", "re", "lastActivityAt"])
    .index("by_board_channel_re_activity", ["boardId", "channel", "re", "lastActivityAt"])
    .index("by_board_re_n", ["boardId", "re", "n"])
    .index("by_board_channel_re_n", ["boardId", "channel", "re", "n"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["boardId", "channel", "deleted"],
    }),

  /** Task state for roots that are tasks. n is the root's message number. */
  tasks: defineTable({
    boardId: v.id("boards"),
    n: v.number(),
    channel: v.string(),
    state: taskState,
    owner: v.string(),
    createdBy: v.string(),
    assignee: v.union(v.string(), v.null()),
    assigneePrincipal: v.union(v.string(), v.null()),
    needs: v.array(v.number()),
    epoch: v.number(),
    claim: v.union(
      v.null(),
      v.object({
        actor: v.string(),
        principal: v.string(),
        until: v.number(),
        tokenSha256: v.string(),
        job: v.union(v.id("_scheduled_functions"), v.null()),
      }),
    ),
    hold: v.union(
      v.null(),
      v.object({
        kind: v.union(v.string(), v.null()),
        reason: v.string(),
        by: v.string(),
        at: v.number(),
      }),
    ),
    result: v.union(v.string(), v.null()),
    reason: v.union(v.string(), v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_board_n", ["boardId", "n"])
    .index("by_board_state", ["boardId", "state", "n"])
    .index("by_board_owner_state", ["boardId", "owner", "state"])
    .index("by_board_assignee", ["boardId", "assigneePrincipal", "state"]),

  /** One row per need edge, so a completed task finds its dependents. */
  taskNeeds: defineTable({
    boardId: v.id("boards"),
    task: v.number(),
    need: v.number(),
  })
    .index("by_task", ["boardId", "task"])
    .index("by_need", ["boardId", "need"]),

  /** The board's ordered log. by = null only for events the board causes itself. */
  events: defineTable({
    boardId: v.id("boards"),
    seq: v.number(),
    type: v.string(),
    at: v.number(),
    by: v.union(author, v.null()),
    subject: v.union(v.number(), v.null()),
    channel: v.union(v.string(), v.null()),
    payload: v.any(),
    cause: v.union(v.string(), v.null()),
  }).index("by_board_seq", ["boardId", "seq"]),

  /** Resolved mentions, for the inbox. channel is missing on rows written before it existed. */
  mentions: defineTable({
    boardId: v.id("boards"),
    n: v.number(),
    root: v.number(),
    actor: v.string(),
    principal: v.string(),
    by: v.string(),
    at: v.number(),
    channel: v.optional(v.string()),
  })
    .index("by_principal", ["principal", "at"])
    .index("by_message", ["boardId", "n"])
    .index("by_principal_board_at", ["principal", "boardId", "at"])
    .index("by_principal_board_channel_n", ["principal", "boardId", "channel", "n"]),

  /** How far a person has read a channel's timeline: the newest root they have seen. */
  channelReads: defineTable({
    boardId: v.id("boards"),
    principal: v.string(),
    channel: v.string(),
    readThroughN: v.number(),
    updatedAt: v.number(),
  }).index("by_principal_board_channel", ["principal", "boardId", "channel"]),

  /** How far a person has read one thread: the newest message in it they have seen. */
  threadReads: defineTable({
    boardId: v.id("boards"),
    principal: v.string(),
    root: v.number(),
    readThroughN: v.number(),
    updatedAt: v.number(),
  }).index("by_principal_board_root", ["principal", "boardId", "root"]),

  /** Email invitations. Only the SHA-256 of the invite token is stored. Kept after use. */
  invites: defineTable({
    email: v.string(),
    role: v.union(v.literal("owner"), v.literal("member")),
    tokenHash: v.string(),
    invitedBy: v.string(),
    invitedByName: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    lastSentAt: v.number(),
    acceptedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_email", ["email"])
    .index("by_created", ["createdAt"]),

  /** Idempotency keys for creates, scoped to (board, actor). Kept 7 days. */
  idempotency: defineTable({
    boardId: v.id("boards"),
    actor: v.string(),
    key: v.string(),
    requestHash: v.string(),
    response: v.any(),
    createdAt: v.number(),
  })
    .index("by_key", ["boardId", "actor", "key"])
    .index("by_created", ["createdAt"]),
});
