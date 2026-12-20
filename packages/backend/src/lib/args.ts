// Argument validators shared by the viewer functions (board.ts) and the API functions
// (boardApi.ts). Unknown fields are refused (the function builders make each argument object
// strict, and the nested objects here are strict too), so a typo never passes silently.
import * as z from "zod";

const labels = z.record(z.string(), z.string());
const id = z.string();
/**
 * File IDs a message carries, in order. The cap of 10 is checked in the write
 * (lib/files.ts checkAttachmentList), so more answers 413 too_large like other size limits.
 */
const attachments = z.array(z.string()).optional();
/** A message number for read marks: 42, "42" or "#42". */
const n = z.union([z.string(), z.number()]);

export const boardArg = { board: z.string() };

const visibility = z.union([z.literal("public"), z.literal("private")]);

export const args = {
  createBoard: { name: z.string() },
  /** visibility or members make a members-only channel; a bare path, an everyone channel. */
  createChannel: {
    ...boardArg,
    path: z.string(),
    visibility: visibility.optional(),
    members: z.array(z.string()).optional(),
    topic: z.string().optional(),
    description: z.string().optional(),
  },
  /** null or "" clears topic or description. limitToMembers: true needs a board owner. */
  updateChannel: {
    ...boardArg,
    path: z.string(),
    topic: z.union([z.string(), z.null()]).optional(),
    description: z.union([z.string(), z.null()]).optional(),
    visibility: visibility.optional(),
    limitToMembers: z.boolean().optional(),
  },
  /** members: principals or actor IDs, such as user:ada or service:ci. */
  addMembers: { ...boardArg, path: z.string(), members: z.array(z.string()) },
  removeMember: { ...boardArg, path: z.string(), member: z.string() },
  joinChannel: { ...boardArg, path: z.string() },
  leaveChannel: { ...boardArg, path: z.string() },
  channelMembers: { ...boardArg, path: z.string() },
  adminAddMember: { ...boardArg, path: z.string(), principal: z.string() },
  post: {
    ...boardArg,
    channel: z.string().optional(),
    re: id.optional(),
    title: z.string().optional(),
    /** Optional when the message carries files: it needs text or a file. */
    text: z.string().optional(),
    labels: labels.optional(),
    after: id.optional(),
    idempotencyKey: z.string().optional(),
    attachments,
  },
  /** attachments is the full new list of files: added ones are checked, dropped ones deleted. */
  edit: {
    ...boardArg,
    id,
    text: z.string().optional(),
    title: z.string().optional(),
    revision: z.number().optional(),
    attachments,
  },
  remove: { ...boardArg, id, revision: z.number().optional() },
  react: { ...boardArg, id, emoji: z.string(), remove: z.boolean().optional() },
  labels: {
    ...boardArg,
    id,
    set: labels.optional(),
    unset: z.array(z.string()).optional(),
    if: z.record(z.string(), z.union([z.string(), z.null()])).optional(),
  },
  link: { ...boardArg, from: n, to: n },
  unlink: { ...boardArg, from: n, to: n },
  createTask: {
    title: z.string().optional(),
    links: z.array(id).optional(),
    ...boardArg,
    channel: z.string().optional(),
    re: id.optional(),
    text: z.string().optional(),
    labels: labels.optional(),
    needs: z.array(id).optional(),
    for: z.union([z.string(), z.null()]).optional(),
    claim: z.boolean().optional(),
    lease: z.number().optional(),
    token: z.string().optional(),
    idempotencyKey: z.string().optional(),
    attachments,
  },
  createBatch: {
    ...boardArg,
    channel: z.string().optional(),
    tasks: z.array(
      z.strictObject({
        title: z.string().optional(),
        links: z.array(id).optional(),
        key: z.string().optional(),
        text: z.string().optional(),
        brief: z.string().optional(),
        labels: labels.optional(),
        needs: z.array(z.union([id, z.strictObject({ key: z.string() })])).optional(),
        for: z.union([z.string(), z.null()]).optional(),
      }),
    ),
    idempotencyKey: z.string().optional(),
  },
  claim: { ...boardArg, id, lease: z.number().optional(), token: z.string() },
  claimNext: {
    ...boardArg,
    channel: z.string().optional(),
    labels: labels.optional(),
    from: z.array(z.string()).optional(),
    lease: z.number().optional(),
    token: z.string(),
  },
  renew: {
    ...boardArg,
    id,
    epoch: z.number(),
    token: z.string(),
    lease: z.number().optional(),
  },
  release: { ...boardArg, id, epoch: z.number(), token: z.string() },
  complete: {
    ...boardArg,
    id,
    epoch: z.number(),
    token: z.string(),
    result: z.string().optional(),
  },
  fail: { ...boardArg, id, epoch: z.number(), token: z.string(), reason: z.string() },
  block: {
    ...boardArg,
    id,
    epoch: z.number().optional(),
    token: z.string().optional(),
    reason: z.string(),
    kind: z.string().optional(),
  },
  unblock: { ...boardArg, id },
  reopen: { ...boardArg, id },
  assign: { ...boardArg, id, for: z.union([z.string(), z.null()]) },
  needs: { ...boardArg, id, needs: z.array(id) },
  cancel: { ...boardArg, id, reason: z.string() },

  channels: { ...boardArg },
  threads: {
    ...boardArg,
    order: z.union([z.literal("activity"), z.literal("posted")]).optional(),
    channel: z.string().optional(),
    labels: labels.optional(),
    state: z.string().optional(),
    by: z.string().optional(),
    text: z.string().optional(),
    before: z.union([z.number(), z.string()]).optional(),
    from: z.union([z.number(), z.string()]).optional(),
    limit: z.number().optional(),
  },
  /**
   * One page of a thread: 200 replies by default (limit, 1 to 200). At most one cursor: before
   * and after page from a message ID (a page's older and next), around centres on one.
   */
  thread: {
    ...boardArg,
    id,
    before: n.optional(),
    after: n.optional(),
    around: n.optional(),
    limit: z.union([z.number(), z.string()]).optional(),
  },
  tasks: {
    ...boardArg,
    state: z.string().optional(),
    channel: z.string().optional(),
    labels: labels.optional(),
    for: z.string().optional(),
    owner: z.string().optional(),
    claimedBy: z.string().optional(),
    limit: z.number().optional(),
  },
  activity: {
    ...boardArg,
    before: z.number().optional(),
    limit: z.number().optional(),
    all: z.boolean().optional(),
    kind: z.string().optional(),
    channel: z.string().optional(),
  },
  events: {
    ...boardArg,
    after: z.string().optional(),
    limit: z.number().optional(),
    all: z.boolean().optional(),
    channel: z.string().optional(),
    types: z.array(z.string()).optional(),
    subject: id.optional(),
  },
  inbox: { ...boardArg },
  search: {
    ...boardArg,
    q: z.string(),
    channel: z.string().optional(),
    limit: z.number().optional(),
    next: z.string().optional(),
  },

  // Viewer-only (board.ts).
  channelInfo: { ...boardArg, path: z.string() },
  browseChannels: { ...boardArg },
  sidebar: { ...boardArg },
  /** board lists that board's load-test people too; without it, nobody's (lib/people.ts). */
  mentionables: { board: z.string().optional() },
  markChannelRead: {
    ...boardArg,
    channel: z.string(),
    through: n,
    unread: z.boolean().optional(),
  },
  markThreadRead: { ...boardArg, root: n, through: n, unread: z.boolean().optional() },
  markInboxRead: { ...boardArg },
};
