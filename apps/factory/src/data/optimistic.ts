// Optimistic changes: pure functions over backend query results, applied through the optimistic
// local store over the TanStack Query cache (data/local-store.ts). data/writes.ts keeps them until
// the server's results replace them, and puts the earlier results back when the write fails.
//
// Every function here builds new objects and returns the input itself when nothing changed, so
// unrelated rows keep their identity and do not re-render.
import type { OptimisticLocalStore } from "~/data/local-store";
import { api, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "~/lib/api";
import {
  titleOf,
  type MessageView,
  type TaskPriority,
  type TaskStatus,
  type TaskView,
} from "~/lib/board";

// ---------- shapes ----------

type TopicThread = FunctionReturnType<typeof api.board.threads>["threads"][number];
export type SidebarData = FunctionReturnType<typeof api.board.sidebar>;
export type InboxData = FunctionReturnType<typeof api.board.inbox>;
export type ThreadData = NonNullable<FunctionReturnType<typeof api.board.thread>>;

/** Who is acting, as the optimistic changes need it. */
export interface Actor {
  actor: string;
  principal: string;
}

/** The statuses that count as open, as in the server's `open` filter. */
export const OPEN_STATUSES: readonly TaskStatus[] = ["backlog", "todo", "in_progress", "in_review"];

/** Active task statuses, as in the default task query. */
const ACTIVE_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "in_review"];

const PENDING_PREFIX = "pending:";

/** A pending message's id: "pending:<idempotencyKey>". */
export function pendingId(idempotencyKey: string): string {
  return PENDING_PREFIX + idempotencyKey;
}

/** Whether a message id belongs to a pending message that the server has not stored yet. */
export function isPendingId(id: string): boolean {
  return id.startsWith(PENDING_PREFIX);
}

/** The React key for a message row: the same before and after the server confirms it. */
export function rowKey(message: Pick<MessageView, "id" | "clientKey">): string {
  return message.clientKey ?? message.id;
}

/** Whether a value has the shape of a MessageView. */
export function isMessageView(value: unknown): value is MessageView {
  if (value === null || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === "string" &&
    typeof m.board === "string" &&
    (typeof m.channel === "string" || m.channel === null) &&
    typeof m.text === "string" &&
    typeof m.createdAt === "number" &&
    typeof m.revision === "number" &&
    typeof m.reactions === "object" &&
    m.reactions !== null
  );
}

// ---------- walking query results ----------

/**
 * Rebuilds `value` with `visit` applied to every object inside it, top down. `visit`
 * returns a replacement, or undefined to look inside the object instead. Unchanged parts keep
 * their identity, and the input itself comes back when nothing changed.
 */
function deepMap(value: unknown, visit: (node: object) => unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    for (let i = 0; i < value.length; i++) {
      const next = deepMap(value[i], visit);
      if (next !== value[i]) {
        out ??= value.slice();
        out[i] = next;
      }
    }
    return out ?? value;
  }
  const replaced = visit(value);
  if (replaced !== undefined) return replaced;
  let out: Record<string, unknown> | null = null;
  for (const [key, child] of Object.entries(value)) {
    const next = deepMap(child, visit);
    if (next !== child) {
      out ??= { ...(value as Record<string, unknown>) };
      out[key] = next;
    }
  }
  return out ?? value;
}

/**
 * Applies `fn` to every copy of message `id` anywhere inside `value` (a thread's root and
 * replies, a thread summary's root and last reply, or an inbox item). Fields `fn`
 * does not touch are kept.
 */
export function mapMessage<T>(value: T, id: string, fn: (message: MessageView) => MessageView): T {
  return deepMap(value, (node) =>
    isMessageView(node) && node.id === id ? fn(node) : undefined,
  ) as T;
}

/** The queries whose results hold MessageViews. Each takes a `board` argument. */
const MESSAGE_QUERIES: ReadonlyArray<FunctionReference<"query">> = [
  api.board.thread,
  api.board.threads,
  api.board.tasks,
  api.board.inbox,
];

function eachBoardQuery(
  store: OptimisticLocalStore,
  queries: ReadonlyArray<FunctionReference<"query">>,
  board: string,
  update: (value: unknown, args: Record<string, unknown>) => unknown,
): void {
  for (const query of queries) {
    for (const { args, value } of store.getAllQueries(query)) {
      if (value === undefined || (args as { board?: unknown }).board !== board) continue;
      const next = update(value, args as Record<string, unknown>);
      if (next !== value) store.setQuery(query, args, next);
    }
  }
}

/** Changes message `id` in every loaded query of `board` that shows it. */
export function patchMessageEverywhere(
  store: OptimisticLocalStore,
  board: string,
  id: string,
  fn: (message: MessageView) => MessageView,
): void {
  eachBoardQuery(store, MESSAGE_QUERIES, board, (value) => mapMessage(value, id, fn));
}

/** The newest loaded copy of message `id` (highest version), if any query holds it. */
export function findMessage(
  store: OptimisticLocalStore,
  board: string,
  id: string,
): MessageView | null {
  const copies: MessageView[] = [];
  eachBoardQuery(store, MESSAGE_QUERIES, board, (value) => {
    mapMessage(value, id, (m) => {
      copies.push(m);
      return m;
    });
    return value;
  });
  return copies.reduce<MessageView | null>(
    (best, m) =>
      !best ||
      m.version > best.version ||
      (m.version === best.version && m.revision > best.revision)
        ? m
        : best,
    null,
  );
}

/**
 * The newest loaded copy of each of these messages, in one pass over the cache: the bar of a
 * change to many tasks at once reads its tasks this way (features/tasks/selection).
 */
export function findMessages(
  store: OptimisticLocalStore,
  board: string,
  ids: ReadonlySet<string>,
): Map<string, MessageView> {
  const found = new Map<string, MessageView>();
  if (ids.size === 0) return found;
  eachBoardQuery(store, MESSAGE_QUERIES, board, (value) => {
    deepMap(value, (node) => {
      if (!isMessageView(node) || !ids.has(node.id)) return undefined;
      const best = found.get(node.id);
      if (
        !best ||
        node.version > best.version ||
        (node.version === best.version && node.revision > best.revision)
      ) {
        found.set(node.id, node);
      }
      return node;
    });
    return value;
  });
  return found;
}

// ---------- messages ----------

/** What a post or createTask sends, as far as the pending row needs it. */
export interface PendingPost {
  board: string;
  /** The root's channel, or null for a standalone task and its replies. */
  channel: string | null;
  /** Roots only: the thread or task title. */
  title?: string;
  /** The root's id for a reply. */
  re?: string | null;
  text: string;
  labels?: Record<string, string>;
  idempotencyKey: string;
  /** createTask: the new root is a task. */
  task?: {
    blockedBy?: string[];
    assignee?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
  };
  /** The files it carries, as this tab uploaded them (features/files/local-previews.ts). */
  attachments?: NonNullable<MessageView["attachments"]>;
}

const MENTION = /@\[([^\]\s]{1,120})\]/g;

/** The stored mentions in a text ("@[user:toan+claude]"), in order, without repeats. */
export function mentionsIn(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(MENTION), (m) => m[1]!))];
}

/** A newly created task: Todo unless its creator picked another status; blockers change nothing. */
export function newTaskView(
  me: Actor,
  now: number,
  input: {
    blockedBy?: string[];
    assignee?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
  } = {},
): TaskView {
  const status = input.status ?? "todo";
  return {
    status,
    statusChangedAt: now,
    assignee: input.assignee ?? null,
    priority: input.priority ?? "none",
    createdBy: me.actor,
    blockedBy: (input.blockedBy ?? []).map((id) => ({ id, status: "todo" })),
    blocking: 0,
    run: null,
    completedAt: status === "done" ? now : null,
    canceledAt: status === "canceled" ? now : null,
    updatedAt: now,
  };
}

/**
 * The row shown at once for a send, before the server answers: id "pending:<key>" and
 * clientKey <key>, which the stored message keeps, so the row's React key never changes.
 */
export function pendingMessage(post: PendingPost, me: Actor, now: number): MessageView {
  const labels: Record<string, string> = { ...post.labels };
  const message: MessageView = {
    id: pendingId(post.idempotencyKey),
    board: post.board,
    channel: post.channel,
    re: post.re ?? null,
    replyTo: null,
    text: post.text,
    author: { actor: me.actor, principal: me.principal, profile: null },
    labels,
    reactions: {},
    mentions: mentionsIn(post.text),
    createdAt: now,
    editedAt: null,
    deleted: false,
    revision: 1,
    version: 0,
    clientKey: post.idempotencyKey,
  };
  if (post.title !== undefined && !post.re) message.title = post.title.trim();
  if (post.attachments && post.attachments.length > 0) message.attachments = post.attachments;
  if (post.task) {
    const task = newTaskView(me, now, post.task);
    message.task = task;
    labels["board.task"] = task.status;
  }
  return message;
}

/** A pending topic summary, with the same client key as its eventual stored root. */
export function pendingTopicThread(
  post: PendingPost & { channel: string; title: string },
  me: Actor,
  now: number,
): TopicThread {
  return {
    root: pendingMessage(post, me, now),
    title: post.title.trim(),
    replies: 0,
    last: null,
    lastActivityAt: now,
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
  };
}

/** Adds a root to every unfiltered first thread page for this board and channel, once.
 * Order is not a filter: prepending to a newest-first posted page renders at the bottom. */
export function addPendingThread(
  store: OptimisticLocalStore,
  post: PendingPost & { channel: string; title: string },
  me: Actor,
  now: number,
): TopicThread {
  const item = pendingTopicThread(post, me, now);
  for (const { args, value } of store.getAllQueries(api.board.threads)) {
    if (!value || args.board !== post.board || args.channel !== post.channel) continue;
    const filters = args as Record<string, unknown>;
    if (["before", "labels", "status", "by", "text"].some((key) => filters[key] !== undefined))
      continue;
    if (value.threads.some((row) => rowKey(row.root) === rowKey(item.root))) continue;
    store.setQuery(api.board.threads, args, { ...value, threads: [item, ...value.threads] });
  }
  return item;
}

/** The reaction key a toggle acts on: the name the message already uses for this emoji. */
function reactionKey(message: MessageView, emoji: string): string {
  if (emoji in message.reactions) return emoji;
  const glyphs = message.reactionGlyphs ?? {};
  for (const name of Object.keys(message.reactions)) {
    if (glyphs[name] === emoji) return name;
  }
  return emoji;
}

/**
 * Adds or removes `actor` under a reaction. `emoji` is a name ("thumbs_up") or a glyph ("👍").
 * A glyph the message does not have yet is stored under the glyph itself, and chips group by
 * glyph, so the server's name replaces it without a jump. `remove` defaults to a toggle.
 */
export function toggleReaction(
  message: MessageView,
  emoji: string,
  actor: string,
  remove?: boolean,
): MessageView {
  const key = reactionKey(message, emoji);
  const current = message.reactions[key] ?? [];
  const has = current.includes(actor);
  const removing = remove ?? has;
  if (removing ? !has : has) return message;
  const nextActors = removing ? current.filter((a) => a !== actor) : [...current, actor];
  const reactions = { ...message.reactions };
  const glyphs = { ...message.reactionGlyphs };
  if (nextActors.length === 0) {
    delete reactions[key];
    delete glyphs[key];
  } else {
    reactions[key] = nextActors;
    if (!(key in glyphs) && key === emoji && !/^[\w+-]+$/.test(emoji)) glyphs[key] = emoji;
  }
  const next: MessageView = { ...message, reactions };
  if (Object.keys(glyphs).length > 0) next.reactionGlyphs = glyphs;
  else delete next.reactionGlyphs;
  return next;
}

/** The message after an edit: new text, edited now, one revision later. */
export function editedMessage(message: MessageView, text: string, now: number): MessageView {
  return {
    ...message,
    text,
    mentions: mentionsIn(text),
    editedAt: now,
    revision: message.revision + 1,
  };
}

/**
 * The message after a delete: no text, reactions or labels of its own. A task root that is
 * not finished becomes canceled, as the server does.
 */
export function deletedMessage(message: MessageView, me: Actor, now: number): MessageView {
  const labels: Record<string, string> = {};
  for (const [key, value] of Object.entries(message.labels)) {
    if (key.startsWith("board.")) labels[key] = value;
  }
  let next: MessageView = {
    ...message,
    text: "",
    ...(message.re === null ? { title: "" } : {}),
    deleted: true,
    reactions: {},
    mentions: [],
    labels,
    revision: message.revision + 1,
  };
  delete next.reactionGlyphs;
  if (next.task && next.task.status !== "done" && next.task.status !== "canceled") {
    next = withTask(next, applyTaskUpdate(next.task, { status: "canceled" }, me, now));
  }
  return next;
}

/** The message after a labels change. Keys starting with "board." belong to the board. */
export function labelledMessage(
  message: MessageView,
  change: { set?: Record<string, string>; unset?: string[] },
): MessageView {
  const labels = { ...message.labels };
  for (const key of change.unset ?? []) {
    if (!key.startsWith("board.")) delete labels[key];
  }
  for (const [key, value] of Object.entries(change.set ?? {})) {
    if (!key.startsWith("board.")) labels[key] = value;
  }
  return { ...message, labels };
}

// ---------- threads ----------

/**
 * A thread page after a new reply: the reply at the end, and one more in replyCount. Only a page
 * that reaches the newest reply (next is null) takes the row; an older page counts it. No change
 * when a row with its key is there.
 */
export function threadWithReply(thread: ThreadData, reply: MessageView): ThreadData {
  const key = rowKey(reply);
  if (thread.replies.some((r) => rowKey(r) === key)) return thread;
  const replyCount = thread.replyCount + 1;
  if ((thread.next ?? null) !== null) return { ...thread, replyCount };
  return { ...thread, replyCount, replies: [...thread.replies, reply] };
}

/** A thread page after a reply is deleted: one fewer in replyCount. */
export function threadWithoutReply(thread: ThreadData): ThreadData {
  return { ...thread, replyCount: Math.max(0, thread.replyCount - 1) };
}

interface ThreadSummaryShape {
  title?: string;
  linked?: TopicThread["linked"];
  root: MessageView;
  replies: number;
  last: MessageView | null;
  lastActivityAt: number;
}

function isThreadSummary(value: unknown): value is ThreadSummaryShape {
  if (value === null || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return isMessageView(s.root) && typeof s.replies === "number" && "last" in s;
}

/** Changes each thread, task or inbox summary of the given root. */
function mapThreadSummaries<T>(
  value: T,
  root: string,
  change: (summary: ThreadSummaryShape) => ThreadSummaryShape,
): T {
  return deepMap(value, (node) =>
    isThreadSummary(node) && node.root.id === root ? change(node) : undefined,
  ) as T;
}

/** Bumps every summary of thread `root` inside `value` for a new reply. */
export function bumpThreadSummaries<T>(value: T, root: string, reply: MessageView): T {
  return mapThreadSummaries(value, root, (s) =>
    s.last && rowKey(s.last) === rowKey(reply)
      ? s
      : {
          ...s,
          replies: s.replies + 1,
          last: reply,
          lastActivityAt: Math.max(s.lastActivityAt, reply.createdAt),
        },
  );
}

/** Counts one reply fewer in every summary of thread `root` inside `value`. */
export function dropReplyFromSummaries<T>(value: T, root: string, reply: string): T {
  return mapThreadSummaries(value, root, (s) => ({
    ...s,
    replies: Math.max(0, s.replies - 1),
    last: s.last?.id === reply ? null : s.last,
  }));
}

/**
 * Shows a reply at once: at the end of the open thread, and in every summary of the thread
 * (the channel's thread row, task and inbox rows). A thread opened by a reply's number
 * (?thread=<reply>) holds the root's thread too, so threads are matched by their root.
 */
export function addReplyEverywhere(
  store: OptimisticLocalStore,
  board: string,
  root: string,
  reply: MessageView,
): void {
  for (const { args, value } of store.getAllQueries(api.board.thread)) {
    if (!value || args.board !== board || value.root.id !== root) continue;
    const next = threadWithReply(value, reply);
    if (next !== value) store.setQuery(api.board.thread, args, next);
  }
  eachBoardQuery(store, [api.board.threads, api.board.tasks, api.board.inbox], board, (value) =>
    bumpThreadSummaries(value, root, reply),
  );
}

/**
 * Shows a send at once and returns the pending row. A new root (post or createTask) goes on
 * front of newest-first thread pages (the timeline's bottom), and a task into only the task lists and counts; a reply goes at
 * the end of its thread and into every summary of it. Your own new root leaves the channel read,
 * so the sidebar row does not change.
 */
export function addPendingPost(
  store: OptimisticLocalStore,
  post: PendingPost,
  me: Actor,
  now: number,
): MessageView {
  if (post.re) {
    const reply = pendingMessage(post, me, now);
    addReplyEverywhere(store, post.board, post.re, reply);
    return reply;
  }
  if (!post.task && post.channel !== null) {
    return addPendingThread(
      store,
      { ...post, channel: post.channel, title: post.title ?? titleOf(post.text) },
      me,
      now,
    ).root;
  }
  const item = pendingMessage(post, me, now);
  if (item.task) addTaskEverywhere(store, post.board, item);
  return item;
}

// ---------- tasks ----------

/**
 * One change to a task, as updateTask and setBlockers take it: any of status, assignee (null
 * clears) and priority, or the full new list of blockers.
 */
export interface TaskChange {
  status?: TaskStatus;
  assignee?: string | null;
  priority?: TaskPriority;
  /** The blockers' IDs after the change. */
  blockedBy?: readonly string[];
}

const STARTED: readonly TaskStatus[] = ["in_progress", "in_review"];

/**
 * A task after a change, as the server makes it (lib/tasks.ts updateTask): a status move sets its
 * times, and a move into In Progress or In Review assigns the mover when nobody is assigned
 * (Linear's "assign to self when started"). Returns the task itself when nothing changes.
 * `statuses` gives a new blocker's status when the cache knows it.
 */
export function applyTaskUpdate(
  task: TaskView,
  change: TaskChange,
  me: Actor,
  now: number,
  statuses: (id: string) => TaskStatus | undefined = () => undefined,
): TaskView {
  let next = task;
  const set = (patch: Partial<TaskView>) => {
    next = { ...next, ...patch, updatedAt: now };
  };
  if (change.status !== undefined && change.status !== task.status) {
    set({
      status: change.status,
      statusChangedAt: now,
      completedAt: change.status === "done" ? now : null,
      canceledAt: change.status === "canceled" ? now : null,
    });
    if (
      change.assignee === undefined &&
      next.assignee === null &&
      STARTED.includes(change.status)
    ) {
      set({ assignee: me.principal });
    }
  }
  if (change.assignee !== undefined && change.assignee !== next.assignee) {
    set({ assignee: change.assignee });
  }
  if (change.priority !== undefined && change.priority !== next.priority) {
    set({ priority: change.priority });
  }
  if (change.blockedBy !== undefined) {
    const ids = change.blockedBy;
    const same =
      ids.length === task.blockedBy.length && ids.every((id, i) => task.blockedBy[i]?.id === id);
    if (!same) {
      set({
        blockedBy: ids.map(
          (id) => task.blockedBy.find((b) => b.id === id) ?? { id, status: statuses(id) ?? "todo" },
        ),
      });
    }
  }
  return next;
}

/** A message with its task replaced, keeping the board.task label in step. */
export function withTask(message: MessageView, task: TaskView): MessageView {
  if (message.task === task) return message;
  return { ...message, task, labels: { ...message.labels, "board.task": task.status } };
}

/** Statuses selected by a task list query's `status`, or null for every status. */
export function statusesListed(status: unknown): readonly TaskStatus[] | null {
  if (status === undefined || status === "active") return ACTIVE_STATUSES;
  if (status === "open") return OPEN_STATUSES;
  if (status === "all") return null;
  return typeof status === "string" ? (status.split(",") as TaskStatus[]) : [];
}

/** Task counts after one task moves from one status to another. */
export function moveCount<C extends Record<string, number>>(
  counts: C,
  from: TaskStatus,
  to: TaskStatus,
): C {
  if (from === to) return counts;
  return addCount(addCount(counts, from, -1), to, 1);
}

/** Task counts with one task more (or, with by = -1, one fewer) in `state`. */
export function addCount<C extends Record<string, number>>(
  counts: C,
  state: TaskStatus,
  by: 1 | -1 = 1,
): C {
  const next: Record<string, number> = { ...counts };
  const bump = (key: string) => {
    if (key in next) next[key] = Math.max(0, (next[key] ?? 0) + by);
  };
  bump(state);
  bump("all");
  if (ACTIVE_STATUSES.includes(state)) bump("active");
  return next as C;
}

type TasksData = FunctionReturnType<typeof api.board.tasks>;
type Summary = TasksData["tasks"][number];
type TasksQueryArgs = Partial<FunctionArgs<typeof api.board.tasks>>;

function principalPart(actor: string): string {
  return actor.split("+", 1)[0] ?? actor;
}

/**
 * Whether a task's root fits a `tasks` query's filters, as the server reads them (lib/reads.ts
 * taskFilterSql): true, false, or null when only the server can tell (text search, a channel).
 * `skip` leaves one filter out, as the counts do: status counts ignore the status filter and
 * priority counts the priority filter.
 */
export function taskMatchesArgs(
  args: TasksQueryArgs,
  root: MessageView,
  me: Actor,
  skip?: "status" | "priority",
): boolean | null {
  const task = root.task;
  if (!task || root.deleted) return false;
  if (skip !== "status") {
    const listed = statusesListed(args.status);
    if (listed && !listed.includes(task.status)) return false;
  }
  if (skip !== "priority" && args.priority) {
    if (!args.priority.split(",").includes(task.priority)) return false;
  }
  if (args.assignee) {
    const who =
      args.assignee === "me"
        ? me.principal
        : args.assignee === "none"
          ? null
          : principalPart(args.assignee);
    if (task.assignee !== who) return false;
  }
  if (args.creator) {
    const who = args.creator === "me" ? me.principal : principalPart(args.creator);
    if (principalPart(task.createdBy) !== who) return false;
  }
  if (args.blocked && !task.blockedBy.some((b) => OPEN_STATUSES.includes(b.status))) return false;
  for (const [key, value] of Object.entries(args.labels ?? {})) {
    const have = key === "board.task" ? task.status : root.labels[key];
    if (have === undefined || !value.split("|").includes(have)) return false;
  }
  if (args.run === "active" && !(task.run && task.run.state !== "ended")) return false;
  if (
    args.run === "failed" &&
    !(task.run?.outcome && task.run.outcome !== "completed" && task.run.seenAt === null)
  ) {
    return false;
  }
  if ((args.q && args.q.trim()) || args.channel) return null;
  return true;
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 1,
  high: 2,
  medium: 3,
  low: 4,
  none: 5,
};

function taskNumber(summary: Summary): number {
  const n = Number(summary.root.id);
  // A task still on its way to the server has no number yet: it sorts as the newest.
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/** The order a `tasks` query's sort gives (lib/reads.ts SORTS): negative when a comes first. */
export function compareTasks(a: Summary, b: Summary, sort: string | undefined): number {
  const ta = a.root.task,
    tb = b.root.task;
  if (!ta || !tb) return 0;
  const newest = (x: number, y: number) => y - x || taskNumber(b) - taskNumber(a);
  switch (sort) {
    case "created":
      return newest(a.root.createdAt, b.root.createdAt);
    case "created_asc":
      return a.root.createdAt - b.root.createdAt || taskNumber(a) - taskNumber(b);
    case "status_changed":
      return newest(ta.statusChangedAt ?? a.root.createdAt, tb.statusChangedAt ?? b.root.createdAt);
    case "priority":
      return (
        PRIORITY_RANK[ta.priority] - PRIORITY_RANK[tb.priority] ||
        newest(ta.updatedAt, tb.updatedAt)
      );
    default:
      return newest(ta.updatedAt, tb.updatedAt);
  }
}

/** The list with `summary` put in its sorted place. */
function insertSorted(list: readonly Summary[], summary: Summary, sort: string | undefined) {
  const at = list.findIndex((other) => compareTasks(summary, other, sort) < 0);
  return at < 0 ? [...list, summary] : [...list.slice(0, at), summary, ...list.slice(at)];
}

/** Counts after a task changed from `before` to `after`, for the lists whose filters it fits. */
function countsAfter(
  list: TasksData,
  args: TasksQueryArgs,
  before: MessageView | null,
  after: MessageView,
  me: Actor,
): Pick<TasksData, "counts" | "priorityCounts"> {
  let { counts, priorityCounts } = list;
  const statusFit = (root: MessageView | null) =>
    root ? taskMatchesArgs(args, root, me, "status") : false;
  const priorityFit = (root: MessageView | null) =>
    root ? taskMatchesArgs(args, root, me, "priority") : false;
  const from = before?.task,
    to = after.task!;
  const sb = statusFit(before),
    sa = statusFit(after);
  if (sb !== null && sa !== null) {
    if (sb && from) counts = addCount(counts, from.status, -1);
    if (sa) counts = addCount(counts, to.status, 1);
  }
  const pb = priorityFit(before),
    pa = priorityFit(after);
  if (pb !== null && pa !== null) {
    const next = { ...priorityCounts };
    if (pb && from) next[from.priority] = Math.max(0, next[from.priority] - 1);
    if (pa) next[to.priority] += 1;
    priorityCounts = next;
  }
  return { counts, priorityCounts };
}

/**
 * A `tasks` list after a task changed from `before` (null for a new task) to `after`: it leaves
 * lists whose filters it no longer fits, joins the first page of lists it now fits in its sorted
 * place, and every count follows. A later page (args.next) never gains a row.
 */
export function tasksListAfterUpdate(
  list: TasksData,
  args: TasksQueryArgs,
  before: MessageView | null,
  summary: Summary,
  me: Actor,
): TasksData {
  const after = summary.root;
  const id = after.id;
  const index = list.tasks.findIndex((s) => s.root.id === id);
  const fits = taskMatchesArgs(args, after, me);
  let tasks = list.tasks;
  if (index >= 0) {
    if (fits === false) tasks = tasks.filter((_, i) => i !== index);
    else {
      const rest = tasks.filter((_, i) => i !== index);
      tasks = insertSorted(rest, { ...list.tasks[index]!, root: after }, args.sort);
    }
  } else if (fits === true && !args.next) {
    tasks = insertSorted(tasks, summary, args.sort);
  }
  const { counts, priorityCounts } = countsAfter(list, args, before, after, me);
  if (tasks === list.tasks && counts === list.counts && priorityCounts === list.priorityCounts) {
    return list;
  }
  return { ...list, tasks, counts, priorityCounts };
}

type TasksPage = { args: FunctionArgs<typeof api.board.tasks>; value: TasksData };

/** Whether two `tasks` queries share the filters only the server can match: text and channel. */
function sameServerFilters(a: TasksQueryArgs, b: TasksQueryArgs): boolean {
  return (a.q?.trim() ?? "") === (b.q?.trim() ?? "") && (a.channel ?? null) === (b.channel ?? null);
}

/**
 * A query's args for matching a changed task: with `known` (the server listed the task under the
 * same text search and channel, which a change of status, assignee, priority or labels never
 * changes), those filters are left out, so the rest decides.
 */
function decidableArgs<A extends TasksQueryArgs>(args: A, known: boolean): A {
  if (!known || (!args.q?.trim() && !args.channel)) return args;
  const { q: _q, channel: _channel, ...rest } = args;
  return rest as A;
}

/** A `tasks` query's args without its page cursor: every page of one list shares it. */
function listFamily(args: TasksQueryArgs): string {
  const { next: _next, ...rest } = args;
  return JSON.stringify(
    Object.keys(rest)
      .sort()
      .map((key) => [key, rest[key as keyof typeof rest]]),
  );
}

/**
 * The pages of one list ("Show 50 more" loads the next) after a task changed: the task shows
 * on one page only. It leaves every page, then joins the page where it now sorts: the first
 * page whose rows it comes before, or the last loaded page when that is the list's end. A task
 * that sorts past the loaded pages is not shown until its page loads. A task only the server
 * can match (fits null) stays only when a page held it. Counts follow on every page.
 */
export function taskPagesAfterUpdate(
  pages: readonly TasksPage[],
  before: MessageView | null,
  summary: Summary,
  me: Actor,
  known = false,
): TasksData[] {
  const after = summary.root;
  const id = after.id;
  const first = pages.find((page) => !page.args.next);
  // Without its first page the chain is unknown: each page keeps to itself.
  if (!first) {
    return pages.map((page) =>
      tasksListAfterUpdate(page.value, decidableArgs(page.args, known), before, summary, me),
    );
  }
  const chain: TasksPage[] = [first];
  for (let page = first; page.value.next;) {
    const following = pages.find((other) => other.args.next === page.value.next);
    if (!following || chain.includes(following)) break;
    chain.push(following);
    page = following;
  }
  const held = pages.find((page) => page.value.tasks.some((s) => s.root.id === id));
  const shown = held
    ? { ...held.value.tasks.find((s) => s.root.id === id)!, root: after }
    : summary;
  const fits = taskMatchesArgs(decidableArgs(first.args, known), after, me);
  const place = fits === true || (fits === null && held !== undefined);
  const sort = first.args.sort;
  let target: TasksPage | undefined;
  if (place) {
    target = chain.find((page) => {
      const rest = page.value.tasks.filter((s) => s.root.id !== id);
      return rest.some((other) => compareTasks(shown, other, sort) < 0);
    });
    const last = chain.at(-1)!;
    if (!target && !last.value.next) target = last;
  }
  return pages.map((page) => {
    const index = page.value.tasks.findIndex((s) => s.root.id === id);
    let tasks = index >= 0 ? page.value.tasks.filter((_, i) => i !== index) : page.value.tasks;
    if (page === target) tasks = insertSorted(tasks, shown, sort);
    else if (!chain.includes(page) && index >= 0 && place) {
      // A page the chain does not reach keeps its row in place.
      tasks = insertSorted(tasks, shown, sort);
    }
    const { counts, priorityCounts } = countsAfter(
      page.value,
      decidableArgs(page.args, known),
      before,
      after,
      me,
    );
    const same =
      tasks.length === page.value.tasks.length &&
      tasks.every((task, i) => task === page.value.tasks[i]) &&
      counts === page.value.counts &&
      priorityCounts === page.value.priorityCounts;
    return same ? page.value : { ...page.value, tasks, counts, priorityCounts };
  });
}

/**
 * Each task a change in this tab moved, as it showed it last, by board and id, with the lists the
 * server had put it in. A task that leaves every loaded list (Todo was loaded, In Review was not)
 * is still here, so the group it now fits shows it at once (cachedTasksFor). Forgotten once this
 * tab's writes have answered and the lists were fetched again (data/writes.ts).
 */
const movedTasks = new Map<string, Map<string, { summary: Summary; listed: TasksQueryArgs[] }>>();

function noteMovedTask(board: string, summary: Summary, listed: TasksQueryArgs[]): void {
  let tasks = movedTasks.get(board);
  if (!tasks) {
    tasks = new Map();
    movedTasks.set(board, tasks);
  }
  const before = tasks.get(summary.root.id);
  tasks.set(summary.root.id, {
    summary,
    listed: listed.length > 0 ? listed : (before?.listed ?? []),
  });
}

/** Forgets the tasks changes moved: the lists hold them as the server has them now. */
export function forgetMovedTasks(): void {
  movedTasks.clear();
}

/** Forgets one moved task: it was deleted, so no group shows it again. */
function forgetMovedTask(board: string, id: string): void {
  movedTasks.get(board)?.delete(id);
}

/** The summaries made by withRoot, so the same moved task and root give the same summary. */
const summariesWithRoot = new WeakMap<Summary, { root: MessageView; summary: Summary }>();

/**
 * A moved task's summary with its newest loaded root: any other copy the cache still holds, such
 * as the task's thread (its side panel, open or closed in the last few minutes), the Inbox or a
 * channel's thread list. The same summary object for the same two, so the rows read from the cache
 * stay the same until the cache changes: the Tasks list reads them through useSyncExternalStore,
 * and a new object on every read makes React render again and again (error #185).
 */
function withRoot(summary: Summary, root: MessageView): Summary {
  if (root === summary.root) return summary;
  const made = summariesWithRoot.get(summary);
  if (made?.root === root) return made.summary;
  const next = { ...summary, root };
  summariesWithRoot.set(summary, { root, summary: next });
  return next;
}

/**
 * The rows a `tasks` query not loaded yet would show, from the task lists already loaded and the
 * tasks a change in this tab moved: each task that fits its filters (the text search and channel
 * only when the server listed the task under the same ones), the newest copy of each, in the
 * query's order. A task group a change just filled shows its rows from these while its own page
 * loads. Reading again with the cache unchanged gives the same row objects.
 */
export function cachedTasksFor(
  store: OptimisticLocalStore,
  args: FunctionArgs<typeof api.board.tasks>,
  me: Actor,
): Summary[] {
  const found = new Map<string, { summary: Summary; known: boolean }>();
  const add = (summary: Summary, same: boolean) => {
    const had = found.get(summary.root.id);
    const newer =
      !had ||
      summary.root.version > had.summary.root.version ||
      (summary.root.version === had.summary.root.version &&
        summary.root.revision > had.summary.root.revision);
    found.set(summary.root.id, {
      summary: newer ? summary : had.summary,
      known: same || (had?.known ?? false),
    });
  };
  for (const { args: listed, value } of store.getAllQueries(api.board.tasks)) {
    if (!value || listed.board !== args.board) continue;
    const same = sameServerFilters(listed, args);
    for (const summary of value.tasks) add(summary, same);
  }
  // A moved task a loaded list still holds is there as the change made it already. Any other
  // shows as its newest loaded copy (a thread's), when there is one: a failed change put that
  // back, or a delete marked it; else as the change left it.
  for (const { summary, listed } of movedTasks.get(args.board)?.values() ?? []) {
    if (found.has(summary.root.id)) continue;
    const root = findMessage(store, args.board, summary.root.id) ?? summary.root;
    if (root.deleted || !root.task) continue;
    add(
      withRoot(summary, root),
      listed.some((other) => sameServerFilters(other, args)),
    );
  }
  const rows = [...found.values()]
    .filter(
      ({ summary, known }) =>
        taskMatchesArgs(decidableArgs(args, known), summary.root, me) === true,
    )
    .map(({ summary }) => summary)
    .toSorted((a, b) => compareTasks(a, b, args.sort));
  return args.limit === undefined ? rows : rows.slice(0, args.limit);
}

/** The summary the task lists show for a root: a loaded one when any list has it. */
function summaryFor(store: OptimisticLocalStore, board: string, root: MessageView): Summary {
  for (const { args, value } of store.getAllQueries(api.board.tasks)) {
    if (!value || args.board !== board) continue;
    const found = value.tasks.find((s) => s.root.id === root.id);
    if (found) return { ...found, root };
  }
  return {
    root,
    title: root.title ?? titleOf(root.text),
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
    replies: 0,
    last: null,
    lastActivityAt: root.createdAt,
  };
}

/** The sidebar's task counts after a task changed from `before` (null: new) to `after`. */
function sidebarAfter(
  sidebar: SidebarData,
  before: TaskView | null,
  after: TaskView,
  me: Actor,
): SidebarData {
  const active = (task: TaskView | null) => Boolean(task && ACTIVE_STATUSES.includes(task.status));
  const mine = (task: TaskView | null) => active(task) && task?.assignee === me.principal;
  const activeBy = Number(active(after)) - Number(active(before));
  const mineBy = Number(mine(after)) - Number(mine(before));
  if (activeBy === 0 && mineBy === 0) return sidebar;
  return {
    ...sidebar,
    openTasks: {
      active: Math.max(0, sidebar.openTasks.active + activeBy),
      assignedToMe: Math.max(0, sidebar.openTasks.assignedToMe + mineBy),
    },
  };
}

/** A thread's links, blockers and dependents with a task's new status. */
function threadWithTaskStatus(thread: ThreadData, id: string, status: TaskStatus): ThreadData {
  let changed = false;
  const relink = <T extends object>(items: readonly T[]): T[] =>
    items.map((item) => {
      const ref = item as { id?: string; status?: TaskStatus };
      if (ref.id !== id || ref.status === undefined || ref.status === status) return item;
      changed = true;
      return { ...item, status };
    });
  const links = relink(thread.links);
  const needs = relink(thread.needs);
  const dependents = relink(thread.dependents);
  return changed ? { ...thread, links, needs, dependents } : thread;
}

/**
 * Applies a task change everywhere at once: the message in every view, the task's place in
 * every task list (it moves between status and priority groups) with their counts, the
 * sidebar's task counts, and the task's status where other threads list it.
 */
export function patchTaskEverywhere(
  store: OptimisticLocalStore,
  board: string,
  id: string,
  change: TaskChange,
  me: Actor,
  now: number,
): void {
  const message = findMessage(store, board, id);
  const current = message?.task;
  if (!message || !current) return;
  const next = applyTaskUpdate(
    current,
    change,
    me,
    now,
    (blocker) => findMessage(store, board, blocker)?.task?.status,
  );
  if (next === current) return;
  patchMessageEverywhere(store, board, id, (m) => withTask(m, next));
  const after = withTask(message, next);
  const summary = summaryFor(store, board, after);
  // Each list with its "Show 50 more" pages together, so the task shows on one page only.
  const families = new Map<string, TasksPage[]>();
  // The lists the server put the task in: it matches their text search and channel.
  const listedIn: TasksQueryArgs[] = [];
  for (const { args, value } of store.getAllQueries(api.board.tasks)) {
    if (!value || args.board !== board) continue;
    const key = listFamily(args);
    families.set(key, [...(families.get(key) ?? []), { args, value }]);
    if (value.tasks.some((s) => s.root.id === id)) listedIn.push(args);
  }
  noteMovedTask(board, summary, listedIn);
  for (const pages of families.values()) {
    const args = pages[0]!.args;
    const known = listedIn.some((listed) => sameServerFilters(listed, args));
    const updated = taskPagesAfterUpdate(pages, message, summary, me, known);
    pages.forEach((page, i) => {
      const value = updated[i]!;
      if (value !== page.value) store.setQuery(api.board.tasks, page.args, value);
    });
  }
  for (const { args, value } of store.getAllQueries(api.board.sidebar)) {
    if (!value || args.board !== board) continue;
    const updated = sidebarAfter(value, current, next, me);
    if (updated !== value) store.setQuery(api.board.sidebar, args, updated);
  }
  if (next.status !== current.status) {
    for (const { args, value } of store.getAllQueries(api.board.thread)) {
      if (!value || args.board !== board) continue;
      const updated = threadWithTaskStatus(value, id, next.status);
      if (updated !== value) store.setQuery(api.board.thread, args, updated);
    }
  }
}

/**
 * Shows tasks as they are in `views` (a task's status, assignee, priority and labels): a change
 * to many tasks at once, or its rollback for the tasks the server refused. Each task moves
 * between groups and counts as one change by hand would.
 */
export function setTasksEverywhere(
  store: OptimisticLocalStore,
  board: string,
  views: readonly MessageView[],
  me: Actor,
  now: number,
): void {
  for (const view of views) {
    const task = view.task;
    if (!task) continue;
    patchMessageEverywhere(store, board, view.id, (m) => {
      const labels = Object.fromEntries(
        Object.entries(view.labels).filter(([key]) => !key.startsWith("board.")),
      );
      for (const [key, value] of Object.entries(m.labels)) {
        if (key.startsWith("board.")) labels[key] = value;
      }
      const same =
        Object.keys(labels).length === Object.keys(m.labels).length &&
        Object.entries(labels).every(([key, value]) => m.labels[key] === value);
      return same ? m : { ...m, labels };
    });
    patchTaskEverywhere(
      store,
      board,
      view.id,
      { status: task.status, assignee: task.assignee, priority: task.priority },
      me,
      now,
    );
  }
}

/** A task's latest run, as task views carry it (Send to agent, D150). */
export type RunSummary = NonNullable<TaskView["run"]>;

/**
 * Shows Send to agent at once: the task gets a "starting" run (the run chip says so), a task in
 * Backlog or Todo moves to In Progress, and a task nobody is assigned to is assigned to the
 * sender, whatever its status, as the server's start does (taskRuns.ts, serverStatusMove and
 * serverAssign, cause agent_run). A refused Send puts everything back (data/writes.ts).
 */
export function startRunEverywhere(
  store: OptimisticLocalStore,
  board: string,
  id: string,
  run: RunSummary,
  me: Actor,
  now: number,
): void {
  const task = findMessage(store, board, id)?.task;
  if (!task) return;
  const change: TaskChange = {
    ...(task.status === "backlog" || task.status === "todo"
      ? { status: "in_progress" as const }
      : {}),
    ...(task.assignee === null ? { assignee: me.principal } : {}),
  };
  // The run first, so the move carries it: a task that leaves every loaded list (Todo was loaded,
  // In Progress was not) shows in its new group as the move left it, with the run.
  patchMessageEverywhere(store, board, id, (m) =>
    m.task ? { ...m, task: { ...m.task, run } } : m,
  );
  if (change.status !== undefined || change.assignee !== undefined) {
    patchTaskEverywhere(store, board, id, change, me, now);
  }
}

/** Counts a new task everywhere: task lists and the sidebar's task counts. */
export function addTaskEverywhere(
  store: OptimisticLocalStore,
  board: string,
  root: MessageView,
  me: Actor = { actor: root.author.actor, principal: root.author.principal },
): void {
  const task = root.task;
  if (!task) return;
  const summary = summaryFor(store, board, root);
  for (const { args, value } of store.getAllQueries(api.board.tasks)) {
    if (!value || args.board !== board) continue;
    if (value.tasks.some((s) => s.root.id === root.id)) continue;
    store.setQuery(api.board.tasks, args, tasksListAfterUpdate(value, args, null, summary, me));
  }
  for (const { args, value } of store.getAllQueries(api.board.sidebar)) {
    if (!value || args.board !== board) continue;
    store.setQuery(api.board.sidebar, args, sidebarAfter(value, null, task, me));
  }
}

/**
 * Shows a delete at once: the message becomes a deleted row everywhere, a reply leaves its
 * thread's counts, and an open task root becomes canceled in every list and count.
 */
export function removeMessageEverywhere(
  store: OptimisticLocalStore,
  board: string,
  id: string,
  me: Actor,
  now: number,
): void {
  const found = findMessage(store, board, id);
  if (found?.task && found.task.status !== "done" && found.task.status !== "canceled") {
    patchTaskEverywhere(store, board, id, { status: "canceled" }, me, now);
  }
  patchMessageEverywhere(store, board, id, (m) => (m.deleted ? m : deletedMessage(m, me, now)));
  forgetMovedTask(board, id);
  if (found?.re === null) {
    eachBoardQuery(store, MESSAGE_QUERIES, board, (value) =>
      mapThreadSummaries(value, id, (summary) => ({
        ...summary,
        title: "",
        linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
      })),
    );
  }
  const root = found?.re;
  if (root && !found.deleted) {
    eachBoardQuery(store, [api.board.threads, api.board.tasks, api.board.inbox], board, (value) =>
      dropReplyFromSummaries(value, root, id),
    );
    for (const { args, value } of store.getAllQueries(api.board.thread)) {
      if (!value || args.board !== board || value.root.id !== root) continue;
      store.setQuery(api.board.thread, args, threadWithoutReply(value));
    }
  }
}

// ---------- read state ----------

/**
 * A loaded thread's read mark: the newest message number read, null with none, or undefined
 * when the value is not a loaded thread or the server does not send the mark.
 */
export function threadReadThrough(thread: unknown): number | null | undefined {
  if (thread === null || typeof thread !== "object" || !("readThrough" in thread)) return undefined;
  const mark = (thread as { readThrough?: unknown }).readThrough;
  return typeof mark === "number" || mark === null ? mark : undefined;
}

/** Whether marking a loaded thread read through `through` would move its mark. */
export function threadMarkChanges(thread: unknown, through: number): boolean {
  const mark = threadReadThrough(thread);
  return mark === undefined || mark === null || through > mark;
}

/**
 * A thread page after its read mark moves, as the server moves it: read moves it forward only;
 * unread from message `through` sets it to just before that message. Once the mark reaches the
 * page's first reply, nothing above the page is unread. No change when the server does not send
 * the mark.
 */
export function threadWithReadMark(
  thread: ThreadData,
  through: number,
  unread: boolean,
): ThreadData {
  const current = threadReadThrough(thread);
  if (current === undefined) return thread;
  const mark = unread ? Math.max(0, through - 1) : Math.max(current ?? 0, through);
  if (mark === current) return thread;
  const first = Number(thread.replies[0]?.id);
  const clearsAbove =
    !unread && thread.unreadOlder > 0 && Number.isInteger(first) && mark >= first - 1;
  return { ...thread, readThrough: mark, ...(clearsAbove ? { unreadOlder: 0 } : {}) };
}

/**
 * A channel timeline page after a thread's mark moves, for its topic card's "N new replies"
 * (reads.ts newRepliesOf): reading through the newest reply clears the count; marking unread
 * from message `through` counts the live replies from there among `loaded`, the thread's pages
 * in the cache. The server's count replaces it once the write answers (data/writes.ts fetches
 * the board's queries again), so a reply not loaded here is counted then.
 */
export function timelineWithThreadMark(
  page: FunctionReturnType<typeof api.board.threads>,
  root: string,
  through: number,
  unread: boolean,
  loaded: readonly ThreadData[],
): FunctionReturnType<typeof api.board.threads> {
  const index = page.threads.findIndex((thread) => thread.root.id === root);
  const thread = page.threads[index];
  if (!thread) return page;
  let count = thread.newReplies ?? 0;
  if (unread) {
    const fresh = new Set<string>();
    for (const each of loaded) {
      if (each.root.id !== root) continue;
      for (const reply of each.replies) {
        const n = Number(reply.id);
        if (Number.isInteger(n) && n >= through && !reply.deleted) fresh.add(reply.id);
      }
    }
    count = Math.max(fresh.size, count);
  } else {
    const newest = Number(thread.last?.id);
    if (Number.isInteger(newest) && through >= newest) count = 0;
  }
  if (count === (thread.newReplies ?? 0)) return page;
  const { newReplies: _old, ...rest } = thread;
  const threads = [...page.threads];
  threads[index] = count > 0 ? { ...rest, newReplies: count } : rest;
  return { ...page, threads };
}

/**
 * The sidebar after a channel mark moves, as the server moves it (ops.markChannelRead):
 * marking read moves the mark forward to `through` only; marking unread from root `through`
 * sets it to just before that root. Unread follows from the channel's newest root, and the
 * mention pill clears once the channel is read to its end.
 */
export function sidebarWithChannelMark(
  sidebar: SidebarData,
  channel: string,
  through: number,
  unread: boolean,
): SidebarData {
  let changed = false;
  const channels = sidebar.channels.map((c) => {
    if (c.path !== channel) return c;
    const mark = unread ? Math.max(0, through - 1) : Math.max(c.readThroughN ?? 0, through);
    const isUnread = unread || (c.lastRootN !== null && c.lastRootN > mark);
    const mentions = isUnread ? c.mentions : 0;
    if (mark === c.readThroughN && isUnread === c.unread && mentions === c.mentions) return c;
    changed = true;
    return { ...c, readThroughN: mark, unread: isUnread, mentions };
  });
  return changed ? { ...sidebar, channels } : sidebar;
}

/** Whether marking a channel read through `through` would move the stored mark. */
export function channelMarkChanges(
  sidebar: SidebarData | undefined,
  channel: string,
  through: number,
): boolean {
  const row = sidebar?.channels.find((c) => c.path === channel);
  if (!row) return true;
  return row.readThroughN === null || through > row.readThroughN;
}

interface Unreadable {
  unread?: boolean;
}

function readItem<T extends Unreadable>(item: T, wanted: (item: T) => boolean): T {
  return item.unread && wanted(item) ? { ...item, unread: false } : item;
}

/**
 * The inbox after threads are read: `root` alone, or every thread when `root` is null.
 * Returns how many unread mention items were cleared, for the sidebar's count.
 */
export function inboxWithRead(
  inbox: InboxData,
  root: string | null,
): { inbox: InboxData; mentionsCleared: number } {
  const wanted = (rootId: string) => root === null || rootId === root;
  let mentionsCleared = 0;
  const mentions = inbox.mentions.map((m) => {
    const next = readItem(m, (x) => wanted(x.thread.root.id));
    if (next !== m) mentionsCleared++;
    return next;
  });
  const runs = inbox.runs.map((s) => readItem(s, (x) => wanted(x.thread.root.id)));
  const assigned = inbox.assigned.map((s) => readItem(s, (x) => wanted(x.root.id)));
  const changed =
    mentionsCleared > 0 ||
    runs.some((s, i) => s !== inbox.runs[i]) ||
    assigned.some((s, i) => s !== inbox.assigned[i]);
  if (!changed) return { inbox, mentionsCleared: 0 };
  const unreadRoots = new Set<string>();
  for (const m of mentions) if (m.unread) unreadRoots.add(m.thread.root.id);
  for (const s of assigned) if (s.unread) unreadRoots.add(s.root.id);
  for (const run of runs) if (run.unread) unreadRoots.add(run.thread.root.id);
  const next: InboxData = { ...inbox, mentions, runs, assigned };
  if (inbox.unreadCount !== undefined) next.unreadCount = unreadRoots.size;
  return { inbox: next, mentionsCleared };
}

/** The sidebar with fewer unread mentions. */
export function sidebarWithMentionsRead(
  sidebar: SidebarData,
  cleared: number | "all",
): SidebarData {
  const unreadMentions = cleared === "all" ? 0 : Math.max(0, sidebar.unreadMentions - cleared);
  return unreadMentions === sidebar.unreadMentions ? sidebar : { ...sidebar, unreadMentions };
}
