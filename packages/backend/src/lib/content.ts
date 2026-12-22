// Channels, messages, reactions, labels and mentions: the write rules in
// docs/plans/board/03-model.md.
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

import type { Channel, Message } from "../db/rows";
import { sql } from "../db/sql";
import { isTaskScope } from "./scope";
import { titleOf } from "./text";
import { markPrivate, principalPasses, privateOnPath } from "./access";
import {
  type BoardWrite,
  findMessage,
  findTask,
  messageView,
  type MessageView,
  recentReplyActors,
  withRelations,
} from "./board";
import { can, hidden, need, principalOf } from "./caller";
import { emojiName } from "./emoji";
import { fail } from "./errors";
import {
  attachedIds,
  checkAttachmentList,
  checkAttachments,
  fileTitle,
  markFilesDeleted,
  messageFiles,
  replaceMessageFiles,
  writeMessageFiles,
} from "./files";
import { insertMember, type Visibility } from "./members";
import { actorListedOn } from "./people";
import { advanceOwnReads } from "./readState";
import { deleteDescriptionHistory, keepFilesInHistory, writeDescription } from "./description";
import { onRootDeleted } from "./tasks";
import { TASK_RUN_PROFILE } from "./runScope";
import { taskRunHooks } from "./taskRuns";
import * as check from "./validate";

/** What a new channel starts with, beyond its path. */
export interface NewChannel {
  topic?: string | null;
  description?: string | null;
  /** Only for a members-only channel: who may find it, and the members besides the creator. */
  members?: { visibility: Visibility; principals: string[] };
}

/**
 * The channel at this path, made if missing. Posting, tasks and a bare create make an
 * everyone channel; `fresh.members` makes a members-only one, with the creator as a member.
 */
export async function ensureChannel(
  w: BoardWrite,
  path: string,
  fresh: NewChannel = {},
): Promise<Channel> {
  const existing = await w.db.maybe<Channel>(
    sql`select * from channels where board_id = ${w.board.id} and path = ${path}`,
  );
  if (existing) return existing;
  await w.see(path);
  need(w.caller, path, "post");
  need(w.caller, path, "read");
  const members = fresh.members;
  if (members?.visibility === "private") {
    // A new private channel would hide channels already under it from their own people.
    const below = await w.db.maybe<{ id: string }>(
      sql`select id from channels
          where board_id = ${w.board.id} and starts_with(path, ${`${path}/`}) limit 1`,
    );
    if (below) {
      fail("conflict", `Channels already exist under #${path}, so it cannot start private.`);
    }
  }
  const { id } = await w.db.insert("channels", {
    boardId: w.board.id,
    path,
    createdAt: w.now,
    createdBy: w.caller.actor,
    threadCount: 0,
    lastActivityAt: w.now,
    visibility: members ? members.visibility : null,
    memberCount: members ? 0 : null,
    topic: fresh.topic || null,
    description: fresh.description || null,
    updatedAt: null,
  });
  const added: string[] = [];
  if (members) {
    const creator = principalOf(w.caller.actor);
    for (const principal of [creator, ...members.principals.filter((p) => p !== creator)]) {
      if (await insertMember(w, path, principal)) added.push(principal);
    }
    await w.db.patch("channels", id, { memberCount: added.length });
    if (members.visibility === "private") {
      markPrivate(w.caller.access!, path, added.includes(w.caller.principal));
    }
  }
  await w.event("channel.created", {
    channel: path,
    payload: {
      path,
      kind: members ? "members" : "everyone",
      visibility: members?.visibility ?? "public",
      ...(members ? { members: added } : {}),
    },
  });
  return (await w.db.get("channels", id))!;
}

// ---------- mentions ----------

/** Source ranges of plain text, outside code spans, fenced and indented code blocks. */
function textRanges(source: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const walk = (node: Nodes) => {
    if (node.type === "text" && node.position?.start.offset !== undefined) {
      ranges.push([
        node.position.start.offset,
        node.position.end.offset ?? node.position.start.offset,
      ]);
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(fromMarkdown(source));
  return ranges;
}

/**
 * Finds the mentions in a post's text: `@[actor]` and `@handle`. Load-test people of other boards
 * and their agents are not listed on this board (lib/people.ts), so their mentions stay plain text.
 * `max` is the longest text the post may hold once handles become `@[actor]` (a task
 * description's is longer than a message's).
 */
export async function resolveMentions(
  w: Pick<BoardWrite, "db" | "board">,
  text: string,
  max: number = check.LIMITS.text,
): Promise<{
  text: string;
  mentions: string[];
  warnings: Array<{ handle: string; candidates: string[] }>;
}> {
  const mentions = new Set<string>();
  const warnings: Array<{ handle: string; candidates: string[] }> = [];
  const replacements: Array<{ from: number; to: number; actor: string }> = [];
  const seen = new Map<string, string[]>();

  for (const [from, to] of textRanges(text)) {
    const slice = text.slice(from, to);
    for (const m of slice.matchAll(/(^|[^\w@])@(\[[^\]\s]{1,120}\]|[A-Za-z][A-Za-z0-9-]{0,31})/g)) {
      const token = m[2]!;
      const at = from + m.index + m[1]!.length;
      if (token.startsWith("[")) {
        const actor = token.slice(1, -1);
        const found = await w.db.maybe<{ id: string }>(
          sql`select id from actors a where actor = ${actor} and ${actorListedOn(w.board.id)}`,
        );
        if (found) mentions.add(actor);
        continue;
      }
      const handle = token.toLowerCase();
      let candidates = seen.get(handle);
      if (!candidates) {
        const rows = await w.db.many<{ actor: string }>(
          sql`select actor from actors a
              where handle = ${handle} and ${actorListedOn(w.board.id)}
              order by first_seen_at, id limit 10`,
        );
        candidates = rows.map((r) => r.actor);
        seen.set(handle, candidates);
      }
      if (candidates.length === 1) {
        replacements.push({ from: at, to: at + 1 + token.length, actor: candidates[0]! });
        mentions.add(candidates[0]!);
      } else if (!warnings.some((x) => x.handle === handle)) {
        warnings.push({ handle, candidates });
      }
    }
  }

  if (mentions.size > check.LIMITS.mentions) {
    fail("too_large", `A message mentions at most ${check.LIMITS.mentions} people and agents.`);
  }
  let out = text;
  for (const r of replacements.toReversed()) {
    out = `${out.slice(0, r.from)}@[${r.actor}]${out.slice(r.to)}`;
  }
  if (out.length > max) {
    return {
      text,
      mentions: [...mentions].filter((a) => text.includes(`@[${a}]`)),
      warnings: replacements.map((r) => ({ handle: r.actor, candidates: [r.actor] })),
    };
  }
  return { text: out, mentions: [...mentions], warnings };
}

/**
 * Writes a mention row (an inbox item) for each mentioned actor who can see the channel, except
 * the writer; none on a direct board.
 * In a private channel, actors whose principal is not a member get none; they are returned,
 * so the writer can be told. Checks are point reads, one per private channel on the path. The
 * writer has already loaded the path (BoardWrite.see).
 */
async function recordMentions(
  w: BoardWrite,
  where: { n: number; root: number; channel: string },
  mentions: string[],
): Promise<string[]> {
  // A direct message writes no mention rows: the conversation's unread count is its signal, so
  // nothing counts twice and the Inbox never lists direct messages (D152).
  if (w.board.kind === "direct") return [];
  const notInChannel: string[] = [];
  const guarded = privateOnPath(w.caller.access!, where.channel).length > 0;
  const passes = new Map<string, boolean>();
  for (const actor of mentions) {
    // Mentioning yourself is no news to you: it never makes an Inbox item, as in Slack.
    if (actor === w.caller.actor) continue;
    if (guarded) {
      const principal = principalOf(actor);
      let ok = passes.get(principal);
      if (ok === undefined) {
        ok =
          principal === w.caller.principal ||
          (await principalPasses(w.db, w.board.id, w.caller.access!, where.channel, principal));
        passes.set(principal, ok);
      }
      if (!ok) {
        notInChannel.push(actor);
        continue;
      }
    }
    await w.db.insert("mentions", {
      boardId: w.board.id,
      n: where.n,
      root: where.root,
      actor,
      principal: principalOf(actor),
      by: w.caller.actor,
      at: w.now,
      channel: where.channel,
    });
  }
  return notInChannel;
}

/** Deletes every mention row of a message. */
async function clearMentions(w: BoardWrite, n: number) {
  await w.db.exec(sql`delete from mentions where board_id = ${w.board.id} and n = ${n}`);
}

/**
 * After an edit: keeps the rows of actors still mentioned (with their first `at`, so nobody
 * is pinged again), deletes rows of actors no longer mentioned, and adds rows only for new ones.
 */
export async function syncMentions(
  w: BoardWrite,
  where: { n: number; root: number; channel: string },
  mentions: string[],
) {
  const wanted = new Set(mentions);
  const kept = new Set<string>();
  // One message has at most LIMITS.mentions rows; 1000 also covers rows from before the limit.
  const rows = await w.db.many<{ id: string; actor: string; channel: string | null }>(
    sql`select id, actor, channel from mentions where board_id = ${w.board.id} and n = ${where.n}
        order by at, id limit 1000`,
  );
  const gone: string[] = [];
  for (const row of rows) {
    if (wanted.has(row.actor) && !kept.has(row.actor)) {
      kept.add(row.actor);
      if (row.channel === null) await w.db.patch("mentions", row.id, { channel: where.channel });
    } else {
      gone.push(row.id);
    }
  }
  if (gone.length > 0) await w.db.exec(sql`delete from mentions where id = any(${gone}::uuid[])`);
  return await recordMentions(
    w,
    where,
    mentions.filter((a) => !kept.has(a)),
  );
}

// ---------- posting ----------

export interface PostInput {
  channel?: string;
  re?: number;
  text: string;
  title?: string;
  labels?: Record<string, string>;
  after?: number;
  /** For task creates: post a root as a task in the same write. */
  asTask?: boolean;
  /** The request's idempotency key, kept so a client can match its pending row. */
  clientKey?: string | null;
  /** IDs of ready files to carry, in order (lib/files.ts checkAttachments). */
  attachments?: string[];
}

export interface PostResult {
  message: Message;
  warnings: Array<{ handle: string; candidates: string[] }>;
  /** Mentioned actors who are not in this private channel, so got no inbox item. */
  notInChannel: string[];
}

export async function postMessage(w: BoardWrite, input: PostInput): Promise<PostResult> {
  if ((input.channel === undefined) === (input.re === undefined)) {
    fail("invalid_request", "A post names exactly one of channel (a new thread) or re (a reply).");
  }
  const attachments = input.attachments ?? [];
  checkAttachmentList(attachments);
  // A message needs text or a file; a task's description may be empty, and is longer (D153).
  const taskRoot = Boolean(input.asTask && input.re === undefined);
  const max = taskRoot ? check.LIMITS.taskDescription : check.LIMITS.text;
  check.text(input.text, { allowEmpty: attachments.length > 0 || taskRoot, max });
  if (input.re !== undefined && input.title !== undefined)
    fail("invalid_request", "Replies cannot have a title.");
  const labels = input.labels ?? {};
  if (Object.keys(labels).length > check.LIMITS.labels) {
    fail("too_large", `A message has at most ${check.LIMITS.labels} labels.`);
  }
  const resolved = await resolveMentions(w, input.text, max);
  const n = w.takeMessageNumber();

  let channel: string;
  let re: number | null = null;
  let replyTo: number | null = null;
  let root: Message | null = null;

  if (input.channel !== undefined) {
    channel =
      input.asTask && isTaskScope(input.channel) ? input.channel : check.channelPath(input.channel);
    await w.see(channel);
    need(w.caller, channel, "post");
    if (!isTaskScope(channel)) await ensureChannel(w, channel);
  } else {
    const target = await findMessage(w.db, w.board, input.re!);
    await w.see(target.channel);
    if (!can(w.caller, target.channel, "read"))
      fail("message_not_found", `No message #${input.re}.`);
    need(w.caller, target.channel, "post");
    channel = target.channel;
    root = target.re === null ? target : await findMessage(w.db, w.board, target.re);
    re = root.n;
    replyTo = target.re === null ? null : target.n;
    if (input.after !== undefined && input.after !== root.lastPostN) {
      fail(
        "newer_message",
        "A newer message arrived in this thread. Read the thread by its root ID, with no cursor, " +
          "for the newest message; then send again with that message's ID as after.",
      );
    }
  }
  if (Object.keys(labels).length > 0) need(w.caller, channel, "label");
  const files = await checkAttachments(w, { channel, root: re ?? n }, attachments);

  const seq = w.peekSeq();
  const message = await w.db.insert("messages", {
    boardId: w.board.id,
    n,
    channel,
    re,
    replyTo,
    title:
      re === null
        ? input.title === undefined
          ? titleOf(resolved.text) || (files[0] ? fileTitle(files[0].name) : `#${n}`)
          : check.title(input.title)
        : null,
    text: resolved.text,
    author: w.by,
    labels: Object.entries(labels).map(([key, value]) => ({ key, value })),
    reactions: [],
    mentions: resolved.mentions,
    createdAt: w.now,
    editedAt: null,
    deleted: false,
    deletedBy: null,
    revision: 1,
    version: seq,
    replyCount: 0,
    lastReplyN: null,
    lastPostN: n,
    lastActivityAt: w.now,
    isTask: Boolean(input.asTask),
    replyActors: null,
    clientKey: input.clientKey || null,
  });
  await writeMessageFiles(w, message, attachments);
  await w.event("message.posted", {
    subject: n,
    channel,
    payload: {
      re: re === null ? null : String(re),
      replyTo: replyTo === null ? null : String(replyTo),
      // File IDs only, never names: a deleted file's name never stays in the events table.
      ...(attachments.length > 0 ? { files: attachments } : {}),
    },
  });

  const channelDoc = await w.db.maybe<Channel>(
    sql`select * from channels where board_id = ${w.board.id} and path = ${channel}`,
  );
  if (channelDoc) {
    await w.db.patch("channels", channelDoc.id, {
      lastActivityAt: w.now,
      threadCount: channelDoc.threadCount + (re === null ? 1 : 0),
    });
  }
  if (root) {
    const prior =
      root.replyActors ??
      (root.replyCount > 0 ? await recentReplyActors(w.db, w.board.id, root.n) : []);
    await w.db.patch("messages", root.id, {
      replyCount: root.replyCount + 1,
      lastReplyN: n,
      lastPostN: n,
      lastActivityAt: w.now,
      replyActors: [w.caller.actor, ...prior.filter((a) => a !== w.caller.actor)].slice(0, 5),
    });
  }
  const notInChannel = await recordMentions(w, { n, root: re ?? n, channel }, resolved.mentions);
  await advanceOwnReads(w, { channel, root: re ?? n, n });
  if (
    root &&
    w.caller.kind === "person" &&
    !w.caller.onlyTask &&
    w.caller.profile !== TASK_RUN_PROFILE
  ) {
    await afterTaskReply(w, root.n, n);
  }
  return { message, warnings: resolved.warnings, notInChannel };
}

/**
 * A person replied in a task (D150): when the task has a run, the web app's server acts on the
 * reply once the post commits (taskRuns.afterReply: continue, note or start again, by the stored
 * message's mentions). Never a run's own reply, and never a service.
 */
async function afterTaskReply(w: BoardWrite, task: number, n: number): Promise<void> {
  const replied = taskRunHooks().replied;
  if (!replied) return;
  const has = await w.db.maybe<{ id: string }>(
    sql`select id from task_runs where board_id = ${w.board.id}::uuid and task_n = ${task}::bigint
        limit 1`,
  );
  if (!has) return;
  const board = w.board.key;
  w.ctx.after(async () => {
    try {
      await replied({ board, task, n });
    } catch (error) {
      console.error("task run reply", error);
    }
  });
}

// ---------- edit and delete ----------

function ownsMessage(w: BoardWrite, m: Message): boolean {
  if (m.author.actor === w.caller.actor) return true;
  // A principal may change what its profiles wrote.
  return w.caller.profile === null && m.author.principal === w.caller.principal;
}

/**
 * A message the caller may address. An author may still edit or delete their own message
 * in a channel they cannot read (a post-only key), but never in one a private channel hides.
 */
async function readableMessage(w: BoardWrite, n: number): Promise<Message> {
  const m = await findMessage(w.db, w.board, n);
  await w.see(m.channel);
  if (
    !can(w.caller, m.channel, "read") &&
    (m.author.actor !== w.caller.actor || hidden(w.caller, m.channel))
  ) {
    fail("message_not_found", `No message #${n}.`);
  }
  return m;
}

/** A message as the caller sees it after a change. */
async function viewAfter(w: BoardWrite, m: Message, n: number): Promise<MessageView> {
  const fresh = (await w.db.get("messages", m.id))!;
  const files = fresh.deleted ? [] : await messageFiles(w.db, w.board.id, n);
  const task = await findTask(w.db, w.board, n);
  const view = messageView(w.board, fresh, task, w.now, files);
  return await withRelations(w.db, w.board, w.caller, view, task);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Edits a message's text, title or files. `attachments` is the full new list of file IDs, in
 * order: files it adds pass the attach rules (lib/files.ts checkAttachments), and files it drops
 * are deleted once no message carries them. A message keeps text or a file.
 *
 * A task root is the task's description (D153): anyone who may post in the task edits it, as in
 * Linear, and new text goes through the description's save (lib/description.ts), with its
 * history. `revision` here is the message's: every description save raises it too, so an edit
 * that names the revision it read conflicts when anyone saved the description since. The
 * description's own revision is checked by its own route (POST tasks/<id>/description).
 */
export async function editMessage(
  w: BoardWrite,
  n: number,
  input: { text?: string; title?: string; revision?: number; attachments?: string[] },
): Promise<MessageView> {
  const m = await readableMessage(w, n);
  if (m.deleted) fail("message_deleted", `#${n} was deleted.`);
  const taskRoot = m.isTask && m.re === null;
  if (taskRoot) need(w.caller, m.channel, "post");
  else if (!ownsMessage(w, m)) fail("forbidden", "Only the author may edit a message.");
  if (input.revision !== undefined && input.revision !== m.revision) {
    fail("revision_conflict", `#${n} is at revision ${m.revision}, not ${input.revision}.`);
  }
  if (input.text === undefined && input.title === undefined && input.attachments === undefined)
    fail("invalid_request", "Send text, title or attachments to edit.");
  if (taskRoot && input.text !== undefined) {
    await writeDescription(w, n, {
      text: input.text,
      ...(input.attachments !== undefined ? { attachments: input.attachments } : {}),
    });
    if (input.title === undefined) return await viewAfter(w, m, n);
    return await editMessage(w, n, { title: input.title });
  }
  if (input.title !== undefined && m.re !== null)
    fail("invalid_request", "Replies cannot have a title.");
  const title = input.title === undefined ? undefined : check.title(input.title);
  const before = await attachedIds(w, n);
  const after = input.attachments ?? before;
  checkAttachmentList(after);
  if (input.text !== undefined)
    check.text(input.text, { allowEmpty: taskRoot || after.length > 0 });
  if (!taskRoot && after.length === 0 && (input.text ?? m.text).trim().length === 0) {
    fail("invalid_request", "A message needs text or a file.");
  }
  const filesChanged = !sameList(before, after);
  // A task's files leave it but stay in its description's history (Remove from task).
  if (filesChanged && taskRoot) await keepFilesInHistory(w, n);
  if (filesChanged) {
    await checkAttachments(
      w,
      { channel: m.channel, root: m.re ?? n },
      after.filter((id) => !before.includes(id)),
    );
  }
  const resolved = input.text === undefined ? null : await resolveMentions(w, input.text);
  const seq = w.peekSeq();
  await w.db.patch("messages", m.id, {
    ...(resolved ? { text: resolved.text, mentions: resolved.mentions } : {}),
    ...(title !== undefined ? { title } : {}),
    editedAt: w.now,
    revision: m.revision + 1,
    version: seq,
  });
  await w.event("message.edited", {
    subject: n,
    channel: m.channel,
    payload: {
      revision: m.revision + 1,
      ...(title !== undefined ? { title: true } : {}),
      ...(filesChanged ? { files: after } : {}),
    },
  });
  if (filesChanged) await markFilesDeleted(w.ctx, await replaceMessageFiles(w, m, after));
  if (resolved)
    await syncMentions(w, { n, root: m.re ?? n, channel: m.channel }, resolved.mentions);
  return await viewAfter(w, m, n);
}

export async function deleteMessage(
  w: BoardWrite,
  n: number,
  input: { revision?: number },
): Promise<MessageView> {
  const m = await readableMessage(w, n);
  if (m.deleted) fail("message_deleted", `#${n} was already deleted.`);
  if (!ownsMessage(w, m) && !can(w.caller, m.channel, "manage")) {
    fail("forbidden", "Only the author, or someone with manage, may delete a message.");
  }
  if (input.revision !== undefined && input.revision !== m.revision) {
    fail("revision_conflict", `#${n} is at revision ${m.revision}, not ${input.revision}.`);
  }
  if (m.re === null && m.isTask) {
    await onRootDeleted(w, n);
    // Its description's history goes with it, so its files can go too.
    await deleteDescriptionHistory(w, n);
  }
  const seq = w.peekSeq();
  await w.db.patch("messages", m.id, {
    text: "",
    ...(m.re === null ? { title: null } : {}),
    labels: [],
    reactions: [],
    mentions: [],
    deleted: true,
    deletedBy: w.caller.actor,
    revision: m.revision + 1,
    version: seq,
  });
  await w.event("message.deleted", { subject: n, channel: m.channel, payload: {} });
  await clearMentions(w, n);
  // Its files lose this carrier; those no other message carries are deleted.
  await markFilesDeleted(w.ctx, await replaceMessageFiles(w, m, []));
  if (m.re !== null) {
    const root = await findMessage(w.db, w.board, m.re);
    let lastReplyN = root.lastReplyN;
    if (lastReplyN === n) {
      const previous = await w.db.many<{ n: number; deleted: boolean }>(
        sql`select n, deleted from messages
            where board_id = ${w.board.id} and re = ${root.n} and n < ${n}
            order by n desc limit 200`,
      );
      lastReplyN = previous.find((p) => !p.deleted)?.n ?? null;
    }
    await w.db.patch("messages", root.id, {
      replyCount: Math.max(0, root.replyCount - 1),
      lastReplyN,
      replyActors: await recentReplyActors(w.db, w.board.id, root.n),
    });
  }
  return await viewAfter(w, m, n);
}

// ---------- reactions ----------

/** The stored name of an emoji (lib/emoji.ts), or an invalid_request error. */
export function canonicalEmoji(value: unknown): string {
  if (typeof value !== "string" || value.length === 0)
    fail("invalid_request", "emoji is required.");
  const name = emojiName(value);
  if (name === null) {
    fail(
      "invalid_request",
      `Unknown emoji "${value}". Use an emoji or a short name such as eyes or thumbs_up.`,
    );
  }
  return name;
}

export async function react(
  w: BoardWrite,
  n: number,
  input: { emoji: string; remove?: boolean },
): Promise<MessageView> {
  const m = await readableMessage(w, n);
  need(w.caller, m.channel, "react");
  if (m.deleted) fail("message_deleted", `#${n} was deleted.`);
  const emoji = canonicalEmoji(input.emoji);
  const reactions = m.reactions.map((r) => ({ emoji: r.emoji, actors: [...r.actors] }));
  let entry = reactions.find((r) => r.emoji === emoji);
  let changed = false;
  if (input.remove) {
    if (entry && entry.actors.includes(w.caller.actor)) {
      entry.actors = entry.actors.filter((a) => a !== w.caller.actor);
      changed = true;
    }
  } else {
    if (!entry) {
      if (reactions.length >= check.LIMITS.reactionKinds) {
        fail(
          "too_large",
          `A message has at most ${check.LIMITS.reactionKinds} different reactions.`,
        );
      }
      entry = { emoji, actors: [] };
      reactions.push(entry);
    }
    if (!entry.actors.includes(w.caller.actor)) {
      entry.actors.push(w.caller.actor);
      changed = true;
    }
  }
  if (changed) {
    const seq = w.peekSeq();
    await w.db.patch("messages", m.id, {
      reactions: reactions.filter((r) => r.actors.length > 0),
      version: seq,
    });
    await w.event(input.remove ? "reaction.removed" : "reaction.added", {
      subject: n,
      channel: m.channel,
      payload: { emoji },
    });
  }
  return await viewAfter(w, m, n);
}

// ---------- labels ----------

export async function changeLabels(
  w: BoardWrite,
  n: number,
  input: { set?: Record<string, string>; unset?: string[]; if?: Record<string, string | null> },
  opts: { bulk?: string } = {},
): Promise<MessageView> {
  const m = await readableMessage(w, n);
  need(w.caller, m.channel, "label");
  if (m.deleted) fail("message_deleted", `#${n} was deleted.`);
  const set = check.labelMap(input.set);
  const unset = (input.unset ?? []).map((k) => check.labelKey(k));
  for (const key of unset) {
    if (key in set) fail("invalid_request", `Label "${key}" is both set and unset.`);
  }
  const conditions = Object.entries(input.if ?? {});
  if (conditions.length > check.LIMITS.labelConditions) {
    fail("invalid_request", "At most 16 label conditions.");
  }
  const current = new Map(m.labels.map((l) => [l.key, l.value]));
  for (const [key, expected] of conditions) {
    check.labelKey(key, { allowReserved: true });
    const actual = current.get(key) ?? null;
    if (actual !== expected) {
      fail("label_conflict", `Label "${key}" is ${actual === null ? "unset" : `"${actual}"`}.`);
    }
  }
  const before = JSON.stringify([...current.entries()].sort());
  for (const [key, value] of Object.entries(set)) current.set(key, value);
  for (const key of unset) current.delete(key);
  if (current.size > check.LIMITS.labels) {
    fail("too_large", `A message has at most ${check.LIMITS.labels} labels.`);
  }
  if (JSON.stringify([...current.entries()].sort()) !== before) {
    const seq = w.peekSeq();
    await w.db.patch("messages", m.id, {
      labels: [...current.entries()].map(([key, value]) => ({ key, value })),
      version: seq,
    });
    // A change to many tasks at once tags its events with the call's id (lib/tasks.ts updateTasks).
    const tag = opts.bulk ? { bulk: opts.bulk } : {};
    await w.event("labels.changed", {
      subject: n,
      channel: m.channel,
      payload: { set, unset, ...tag },
    });
  }
  return await viewAfter(w, m, n);
}
