// Optimistic changes: pure functions over backend query results, applied through the optimistic
// local store over the TanStack Query cache (data/local-store.ts). data/writes.ts keeps them until
// the server's results replace them, and puts the earlier results back when the write fails.
//
// Every function here builds new objects and returns the input itself when nothing changed, so
// unrelated rows keep their identity and do not re-render.
import type { OptimisticLocalStore } from "~/data/local-store";
import { api, type FunctionReference, type FunctionReturnType } from "~/lib/api";
import { titleOf, type MessageView, type TaskState, type TaskView } from "~/lib/board";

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

/** The states that count as open, as in the server's `open` filter. */
export const OPEN_STATES: readonly TaskState[] = ["waiting", "ready", "claimed", "blocked"];

/** The default claim lease, in seconds (the server's LIMITS.leaseDefault). */
export const DEFAULT_LEASE_SECONDS = 900;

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
  task?: { needs?: string[]; for?: string | null };
  /** The files it carries, as this tab uploaded them (features/files/local-previews.ts). */
  attachments?: NonNullable<MessageView["attachments"]>;
}

const MENTION = /@\[([^\]\s]{1,120})\]/g;

/** The stored mentions in a text ("@[user:toan+claude]"), in order, without repeats. */
export function mentionsIn(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(MENTION), (m) => m[1]!))];
}

/** The task a new create makes: waiting when it needs other tasks, otherwise ready. */
export function newTaskView(
  me: Actor,
  now: number,
  input: { needs?: string[]; for?: string | null } = {},
): TaskView {
  const needs = input.needs ?? [];
  return {
    state: needs.length > 0 ? "waiting" : "ready",
    owner: me.principal,
    createdBy: me.actor,
    for: input.for ?? null,
    needs,
    epoch: 0,
    claim: null,
    hold: null,
    result: null,
    reason: null,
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
    labels["board.task"] = task.state;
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
    if (["before", "labels", "state", "by", "text"].some((key) => filters[key] !== undefined))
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
  if (next.task && next.task.state !== "completed" && next.task.state !== "canceled") {
    next = withTask(
      next,
      applyTaskTransition(next.task, { kind: "cancel", reason: "deleted" }, me, now),
    );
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

export type TaskTransition =
  | { kind: "claim"; lease?: number }
  | { kind: "renew"; lease?: number }
  | { kind: "release" }
  | { kind: "complete"; result?: string | null }
  | { kind: "fail"; reason: string }
  | { kind: "cancel"; reason: string }
  | { kind: "block"; reason: string; holdKind?: string | null }
  | { kind: "unblock"; needsMet?: boolean }
  | { kind: "reopen"; needsMet?: boolean }
  | { kind: "assign"; for: string | null }
  | { kind: "needs"; needs: string[]; needsMet?: boolean };

/** Open again after a hold or a failure: ready when its needs are met, else waiting. */
function openState(needs: string[], needsMet: boolean | undefined): TaskState {
  return (needsMet ?? needs.length === 0) ? "ready" : "waiting";
}

/**
 * The task after a change, as the server will make it (lib/tasks.ts). Claim moves the epoch
 * on by one with a lease of `lease` seconds (900 by default). The server stays the judge: if
 * it refuses, the write puts back the earlier results (data/writes.ts).
 */
export function applyTaskTransition(
  task: TaskView,
  change: TaskTransition,
  me: Pick<Actor, "actor">,
  now: number,
): TaskView {
  const base = { ...task, updatedAt: now };
  switch (change.kind) {
    case "claim": {
      const epoch = task.epoch + 1;
      const until = now + (change.lease ?? DEFAULT_LEASE_SECONDS) * 1000;
      return { ...base, state: "claimed", epoch, claim: { actor: me.actor, until, epoch } };
    }
    case "renew":
      if (!task.claim) return task;
      return {
        ...base,
        claim: { ...task.claim, until: now + (change.lease ?? DEFAULT_LEASE_SECONDS) * 1000 },
      };
    case "release":
      return { ...base, state: "ready", claim: null };
    case "complete":
      return { ...base, state: "completed", claim: null, result: change.result ?? null };
    case "fail":
      return { ...base, state: "failed", claim: null, reason: change.reason };
    case "cancel":
      return { ...base, state: "canceled", claim: null, hold: null, reason: change.reason };
    case "block":
      return {
        ...base,
        state: "blocked",
        claim: null,
        hold: { kind: change.holdKind ?? null, reason: change.reason, by: me.actor, at: now },
      };
    case "unblock":
      if (task.state !== "blocked") return task;
      return { ...base, state: openState(task.needs, change.needsMet), hold: null };
    case "reopen":
      if (task.state !== "failed") return task;
      return { ...base, state: openState(task.needs, change.needsMet), reason: null };
    case "assign":
      return { ...base, for: change.for };
    case "needs":
      return {
        ...base,
        needs: change.needs,
        state: task.state === "blocked" ? "blocked" : openState(change.needs, change.needsMet),
      };
  }
}

/** A message with its task replaced, keeping the board.task label in step. */
export function withTask(message: MessageView, task: TaskView): MessageView {
  if (message.task === task) return message;
  return { ...message, task, labels: { ...message.labels, "board.task": task.state } };
}

/** Which states a `tasks` query lists, from its `state` argument. */
export function statesListed(state: unknown): readonly TaskState[] | null {
  if (state === undefined || state === "open") return OPEN_STATES;
  if (state === "all") return null;
  return [state as TaskState];
}

/** Task counts after one task moves from one state to another. */
export function moveCount<C extends Record<string, number>>(
  counts: C,
  from: TaskState,
  to: TaskState,
): C {
  if (from === to) return counts;
  const next: Record<string, number> = { ...counts };
  const bump = (key: string, by: number) => {
    if (key in next) next[key] = Math.max(0, (next[key] ?? 0) + by);
  };
  bump(from, -1);
  bump(to, 1);
  const wasOpen = OPEN_STATES.includes(from);
  const isOpen = OPEN_STATES.includes(to);
  if (wasOpen !== isOpen) bump("open", isOpen ? 1 : -1);
  return next as C;
}

/** Task counts after a new task in `state`. */
export function addCount<C extends Record<string, number>>(counts: C, state: TaskState): C {
  const next: Record<string, number> = { ...counts };
  const bump = (key: string) => {
    if (key in next) next[key] = (next[key] ?? 0) + 1;
  };
  bump(state);
  bump("all");
  if (OPEN_STATES.includes(state)) bump("open");
  return next as C;
}

type TasksData = FunctionReturnType<typeof api.board.tasks>;
type Summary = TasksData["tasks"][number];

/** A `tasks` list after a task changed: it leaves lists that no longer show its state. */
export function tasksListAfterChange(
  list: TasksData,
  args: { state?: string },
  id: string,
  from: TaskState,
  to: TaskState,
): TasksData {
  const listed = statesListed(args.state);
  const index = list.tasks.findIndex((s) => s.root.id === id);
  let tasks = list.tasks;
  if (index >= 0 && listed && !listed.includes(to)) {
    tasks = tasks.filter((_, i) => i !== index);
  }
  const counts = moveCount(list.counts, from, to);
  return tasks === list.tasks && counts === list.counts ? list : { ...list, tasks, counts };
}

/** A `tasks` list with a task added in order of its number, when the list shows its state. */
export function tasksListWithTask(
  list: TasksData,
  args: Record<string, unknown>,
  summary: Summary,
): TasksData {
  const state = summary.root.task?.state;
  if (!state) return list;
  const counts = addCount(list.counts, state);
  const listed = statesListed(args.state);
  const filtered = ["channel", "labels", "for", "owner", "claimedBy"].some(
    (k) => args[k] !== undefined,
  );
  if (
    (listed && !listed.includes(state)) ||
    filtered ||
    list.tasks.some((s) => s.root.id === summary.root.id)
  ) {
    return { ...list, counts };
  }
  const n = Number(summary.root.id);
  const at = list.tasks.findIndex((s) => Number(s.root.id) > n);
  const tasks =
    at < 0
      ? [...list.tasks, summary]
      : [...list.tasks.slice(0, at), summary, ...list.tasks.slice(at)];
  return { ...list, tasks, counts };
}

/**
 * Applies a task change everywhere at once: the message in every view, the task's place in
 * the task lists and every count (task lists and the sidebar's open tasks).
 */
export function patchTaskEverywhere(
  store: OptimisticLocalStore,
  board: string,
  id: string,
  change: TaskTransition,
  me: Pick<Actor, "actor">,
  now: number,
): void {
  const current = findMessage(store, board, id)?.task;
  if (!current) return;
  const next = applyTaskTransition(current, change, me, now);
  if (next === current) return;
  patchMessageEverywhere(store, board, id, (m) =>
    withTask(m, m.task ? applyTaskTransition(m.task, change, me, now) : next),
  );
  if (current.state === next.state) return;
  for (const { args, value } of store.getAllQueries(api.board.tasks)) {
    if (!value || args.board !== board) continue;
    const updated = tasksListAfterChange(value, args, id, current.state, next.state);
    if (updated !== value) store.setQuery(api.board.tasks, args, updated);
  }
  for (const { args, value } of store.getAllQueries(api.board.sidebar)) {
    if (!value || args.board !== board) continue;
    const openTasks = moveCount(value.openTasks, current.state, next.state);
    if (openTasks !== value.openTasks)
      store.setQuery(api.board.sidebar, args, { ...value, openTasks });
  }
}

/** Counts a new task everywhere: task lists and the sidebar's open tasks. */
export function addTaskEverywhere(
  store: OptimisticLocalStore,
  board: string,
  root: MessageView,
): void {
  const state = root.task?.state;
  if (!state) return;
  const summary: Summary = {
    root,
    title: root.title ?? titleOf(root.text),
    linked: { tasks: [], threads: [], taskCount: 0, threadCount: 0, privateCount: 0 },
    replies: 0,
    last: null,
    lastActivityAt: root.createdAt,
  };
  for (const { args, value } of store.getAllQueries(api.board.tasks)) {
    if (!value || args.board !== board) continue;
    store.setQuery(api.board.tasks, args, tasksListWithTask(value, args, summary));
  }
  for (const { args, value } of store.getAllQueries(api.board.sidebar)) {
    if (!value || args.board !== board) continue;
    store.setQuery(api.board.sidebar, args, {
      ...value,
      openTasks: addCount(value.openTasks, state),
    });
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
  if (found?.task && found.task.state !== "completed" && found.task.state !== "canceled") {
    patchTaskEverywhere(store, board, id, { kind: "cancel", reason: "deleted" }, me, now);
  }
  patchMessageEverywhere(store, board, id, (m) => (m.deleted ? m : deletedMessage(m, me, now)));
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
  const needsYou = inbox.needsYou.map((s) => readItem(s, (x) => wanted(x.root.id)));
  const assigned = inbox.assigned.map((s) => readItem(s, (x) => wanted(x.root.id)));
  const changed =
    mentionsCleared > 0 ||
    needsYou.some((s, i) => s !== inbox.needsYou[i]) ||
    assigned.some((s, i) => s !== inbox.assigned[i]);
  if (!changed) return { inbox, mentionsCleared: 0 };
  const unreadRoots = new Set<string>();
  for (const m of mentions) if (m.unread) unreadRoots.add(m.thread.root.id);
  for (const s of [...needsYou, ...assigned]) if (s.unread) unreadRoots.add(s.root.id);
  const next: InboxData = { ...inbox, mentions, needsYou, assigned };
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
