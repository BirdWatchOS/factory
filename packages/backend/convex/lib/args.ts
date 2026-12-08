// Argument validators shared by the viewer functions (board.ts) and the API functions
// (boardApi.ts). Convex refuses unknown fields, so a typo never passes silently.
import { v } from "convex/values";

const labels = v.record(v.string(), v.string());
const id = v.string();
/** A message number for read marks: 42, "42" or "#42". */
const n = v.union(v.string(), v.number());

export const boardArg = { board: v.string() };

const visibility = v.union(v.literal("public"), v.literal("private"));

export const args = {
  createBoard: { name: v.string() },
  /** visibility or members make a members-only channel; a bare path, an everyone channel. */
  createChannel: {
    ...boardArg,
    path: v.string(),
    visibility: v.optional(visibility),
    members: v.optional(v.array(v.string())),
    topic: v.optional(v.string()),
    description: v.optional(v.string()),
  },
  /** null or "" clears topic or description. limitToMembers: true needs a board owner. */
  updateChannel: {
    ...boardArg,
    path: v.string(),
    topic: v.optional(v.union(v.string(), v.null())),
    description: v.optional(v.union(v.string(), v.null())),
    visibility: v.optional(visibility),
    limitToMembers: v.optional(v.boolean()),
  },
  /** members: principals or actor IDs, such as user:ada or service:ci. */
  addMembers: { ...boardArg, path: v.string(), members: v.array(v.string()) },
  removeMember: { ...boardArg, path: v.string(), member: v.string() },
  joinChannel: { ...boardArg, path: v.string() },
  leaveChannel: { ...boardArg, path: v.string() },
  channelMembers: { ...boardArg, path: v.string() },
  adminAddMember: { ...boardArg, path: v.string(), principal: v.string() },
  post: {
    ...boardArg,
    channel: v.optional(v.string()),
    re: v.optional(id),
    title: v.optional(v.string()),
    text: v.string(),
    labels: v.optional(labels),
    after: v.optional(id),
    idempotencyKey: v.optional(v.string()),
  },
  edit: {
    ...boardArg,
    id,
    text: v.optional(v.string()),
    title: v.optional(v.string()),
    revision: v.optional(v.number()),
  },
  remove: { ...boardArg, id, revision: v.optional(v.number()) },
  react: { ...boardArg, id, emoji: v.string(), remove: v.optional(v.boolean()) },
  labels: {
    ...boardArg,
    id,
    set: v.optional(labels),
    unset: v.optional(v.array(v.string())),
    if: v.optional(v.record(v.string(), v.union(v.string(), v.null()))),
  },
  link: { ...boardArg, from: n, to: n },
  unlink: { ...boardArg, from: n, to: n },
  createTask: {
    title: v.optional(v.string()),
    links: v.optional(v.array(id)),
    ...boardArg,
    channel: v.optional(v.string()),
    re: v.optional(id),
    text: v.optional(v.string()),
    labels: v.optional(labels),
    needs: v.optional(v.array(id)),
    for: v.optional(v.union(v.string(), v.null())),
    claim: v.optional(v.boolean()),
    lease: v.optional(v.number()),
    token: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  createBatch: {
    ...boardArg,
    channel: v.optional(v.string()),
    tasks: v.array(
      v.object({
        title: v.optional(v.string()),
        links: v.optional(v.array(id)),
        key: v.optional(v.string()),
        text: v.optional(v.string()),
        brief: v.optional(v.string()),
        labels: v.optional(labels),
        needs: v.optional(v.array(v.union(id, v.object({ key: v.string() })))),
        for: v.optional(v.union(v.string(), v.null())),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
  },
  claim: { ...boardArg, id, lease: v.optional(v.number()), token: v.string() },
  claimNext: {
    ...boardArg,
    channel: v.optional(v.string()),
    labels: v.optional(labels),
    from: v.optional(v.array(v.string())),
    lease: v.optional(v.number()),
    token: v.string(),
  },
  renew: { ...boardArg, id, epoch: v.number(), token: v.string(), lease: v.optional(v.number()) },
  release: { ...boardArg, id, epoch: v.number(), token: v.string() },
  complete: {
    ...boardArg,
    id,
    epoch: v.number(),
    token: v.string(),
    result: v.optional(v.string()),
  },
  fail: { ...boardArg, id, epoch: v.number(), token: v.string(), reason: v.string() },
  block: {
    ...boardArg,
    id,
    epoch: v.optional(v.number()),
    token: v.optional(v.string()),
    reason: v.string(),
    kind: v.optional(v.string()),
  },
  unblock: { ...boardArg, id },
  reopen: { ...boardArg, id },
  assign: { ...boardArg, id, for: v.union(v.string(), v.null()) },
  needs: { ...boardArg, id, needs: v.array(id) },
  cancel: { ...boardArg, id, reason: v.string() },

  channels: { ...boardArg },
  threads: {
    ...boardArg,
    order: v.optional(v.union(v.literal("activity"), v.literal("posted"))),
    channel: v.optional(v.string()),
    labels: v.optional(labels),
    state: v.optional(v.string()),
    by: v.optional(v.string()),
    text: v.optional(v.string()),
    before: v.optional(v.union(v.number(), v.string())),
    from: v.optional(v.union(v.number(), v.string())),
    limit: v.optional(v.number()),
  },
  thread: { ...boardArg, id },
  tasks: {
    ...boardArg,
    state: v.optional(v.string()),
    channel: v.optional(v.string()),
    labels: v.optional(labels),
    for: v.optional(v.string()),
    owner: v.optional(v.string()),
    claimedBy: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  activity: {
    ...boardArg,
    before: v.optional(v.number()),
    limit: v.optional(v.number()),
    all: v.optional(v.boolean()),
    kind: v.optional(v.string()),
    channel: v.optional(v.string()),
  },
  events: {
    ...boardArg,
    after: v.optional(v.string()),
    limit: v.optional(v.number()),
    all: v.optional(v.boolean()),
    channel: v.optional(v.string()),
    types: v.optional(v.array(v.string())),
    subject: v.optional(id),
  },
  inbox: { ...boardArg },

  // Viewer-only (board.ts).
  channelInfo: { ...boardArg, path: v.string() },
  browseChannels: { ...boardArg },
  sidebar: { ...boardArg },
  taskCounts: { ...boardArg },
  search: {
    ...boardArg,
    q: v.string(),
    channel: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  mentionables: {},
  markChannelRead: {
    ...boardArg,
    channel: v.string(),
    through: n,
    unread: v.optional(v.boolean()),
  },
  markThreadRead: { ...boardArg, root: n, through: n, unread: v.optional(v.boolean()) },
  markInboxRead: { ...boardArg },
};
