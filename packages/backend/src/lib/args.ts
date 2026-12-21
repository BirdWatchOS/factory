// Argument validators shared by the viewer functions (board.ts) and the API functions
// (boardApi.ts). Unknown fields are refused (the function builders make each argument object
// strict, and the nested objects here are strict too), so a typo never passes silently.
import * as z from "zod";

import { bulkUpdateV } from "./validators";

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

/**
 * Fields a task create no longer takes. They stay in the arguments so a caller that sends one
 * learns what to use instead (400 removed), not only that the field is unknown.
 */
const removedTaskFields = {
  claim: z.unknown().optional(),
  lease: z.unknown().optional(),
  token: z.unknown().optional(),
  for: z.unknown().optional(),
  needs: z.unknown().optional(),
};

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
  /**
   * The description is the root's Markdown text: description, or text, or brief (both kept for
   * older callers). claim, lease, token, for and needs were removed: each answers 400 removed
   * naming what to use instead (lib/ops.ts createTask).
   */
  createTask: {
    title: z.string().optional(),
    links: z.array(id).optional(),
    ...boardArg,
    channel: z.string().optional(),
    re: id.optional(),
    description: z.string().optional(),
    text: z.string().optional(),
    brief: z.string().optional(),
    labels: labels.optional(),
    status: z.string().optional(),
    /** A person's principal (user:<handle>), or null for none. */
    assignee: z.union([z.string(), z.null()]).optional(),
    priority: z.string().optional(),
    blockedBy: z.array(id).optional(),
    idempotencyKey: z.string().optional(),
    attachments,
    ...removedTaskFields,
  },
  createBatch: {
    ...boardArg,
    channel: z.string().optional(),
    tasks: z.array(
      z.strictObject({
        title: z.string().optional(),
        links: z.array(id).optional(),
        key: z.string().optional(),
        description: z.string().optional(),
        text: z.string().optional(),
        brief: z.string().optional(),
        labels: labels.optional(),
        status: z.string().optional(),
        assignee: z.union([z.string(), z.null()]).optional(),
        priority: z.string().optional(),
        blockedBy: z.array(z.union([id, z.strictObject({ key: z.string() })])).optional(),
        needs: z.unknown().optional(),
        for: z.unknown().optional(),
      }),
    ),
    idempotencyKey: z.string().optional(),
  },
  /**
   * One write: any of status, assignee (null clears) and priority, and the title with the
   * revision it was edited from. The expect fields make it conditional: 409 task_changed when
   * the task no longer has that value (Undo).
   */
  updateTask: {
    ...boardArg,
    id,
    status: z.string().optional(),
    assignee: z.union([z.string(), z.null()]).optional(),
    priority: z.string().optional(),
    title: z.string().optional(),
    titleRevision: z.number().optional(),
    expectStatus: z.string().optional(),
    expectAssignee: z.union([z.string(), z.null()]).optional(),
    expectPriority: z.string().optional(),
  },
  /** Adds and removes blockers ("blocked by"). A blocker never stops a move. */
  setBlockers: {
    ...boardArg,
    id,
    add: z.array(id).optional(),
    remove: z.array(id).optional(),
  },
  /** Changing many tasks at once (D158): 1 to 100 changes, each like updateTask. */
  updateTasks: { ...boardArg, updates: z.array(bulkUpdateV) },

  channels: { ...boardArg },
  threads: {
    ...boardArg,
    order: z.union([z.literal("activity"), z.literal("posted")]).optional(),
    channel: z.string().optional(),
    labels: labels.optional(),
    /** Threads with a linked task in this status: a status id, or open. */
    status: z.string().optional(),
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
  /**
   * One page of tasks. status: a comma list of ids, or active (the default), open or all.
   * priority: a comma list of none, urgent, high, medium, low. assignee: me, none or a principal.
   * creator: a principal or actor. blocked: only tasks with an open blocker. q: full-text search.
   * sort: updated (default), created, created_asc, status_changed or priority. next: the next
   * value of the page before.
   */
  tasks: {
    ...boardArg,
    status: z.string().optional(),
    priority: z.string().optional(),
    channel: z.string().optional(),
    labels: labels.optional(),
    assignee: z.string().optional(),
    creator: z.string().optional(),
    blocked: z.boolean().optional(),
    run: z.union([z.literal("active"), z.literal("failed")]).optional(),
    q: z.string().optional(),
    sort: z.string().optional(),
    next: z.string().optional(),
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

  // ---------- the shared contract: functions whose pull requests fill them ----------

  /** The task description's save (D153): text, the description revision it started from. */
  saveDescription: {
    ...boardArg,
    id,
    text: z.string(),
    revision: z.number().optional(),
    /** The task root's files after the save, in order. */
    attachments,
    /** Files to add to the task root's files as they are when the save runs (the web editor). */
    addAttachments: attachments,
    /** The editor's session, so a session's saves become one history version. */
    session: z.string().max(100).optional(),
    /** Restores this history version: its text and files come back as a new version. */
    restoredFrom: z.string().optional(),
  },
  /** "Maya is editing...": the editor's hint, at most every 10 seconds. */
  descriptionEditing: { ...boardArg, id },
  descriptionVersions: { ...boardArg, id, before: z.string().optional() },
  descriptionVersion: { ...boardArg, id, version: z.string() },
  deleteDescriptionVersion: { ...boardArg, id, version: z.string() },
  /** A task run asks a person (D150): run tokens only. */
  ask: { ...boardArg, id, question: z.string(), to: z.string().optional() },

  /** Direct messages (D152): people, as principals or handles; the caller is always in it. */
  directStart: {
    people: z.array(z.string()),
    text: z.string().optional(),
    /** A retried first message with the same key posts once. */
    idempotencyKey: z.string().optional(),
  },
  directFind: { people: z.array(z.string()) },
  directList: { cursor: z.string().optional() },
  directInfo: { key: z.string() },
  directClose: { key: z.string() },
  directMute: { key: z.string(), muted: z.boolean() },
  directMarkUnread: { key: z.string(), from: n },
  /** "Maya is typing…": a light hint to the conversation's other members, at most every 3 s. */
  directTyping: { key: z.string() },

  /**
   * The link picker's suggestions: root is the thread or task being linked from (none in the New
   * task dialog); recent, the roots the person opened last, newest first.
   */
  linkSuggestions: { ...boardArg, root: n.optional(), recent: z.array(n).max(20).optional() },
};
