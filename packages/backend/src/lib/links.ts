// Links between roots: task-thread, thread-thread and task-task (D83, P106, P107). A link is
// stored once, with a < b. A linked root in a channel the reader cannot read shows only as
// { kind: "thread", private: true }.
import type * as z from "zod";

import type { Board, Link, Message, Task } from "../db/rows";
import { type Db, sql } from "../db/sql";
import { loadPaths, readRoot } from "./access";
import { type BoardWrite, taskView } from "./board";
import { can, type Caller } from "./caller";
import { fail } from "./errors";
import { viewChannel, isTaskScope } from "./scope";
import { titleOf } from "./text";
import { LIMITS, inScope } from "./validate";
import type { linkViewV } from "./validators";

type Reader = Db;
export type LinkView = z.infer<typeof linkViewV>;
const OPEN = new Set(["waiting", "ready", "claimed", "blocked"]);

export async function storedLinks(db: Reader, board: Board, n: number): Promise<Link[]> {
  const [a, b] = await Promise.all([
    db.many<Link>(
      sql`select * from links where board_id = ${board.id} and a = ${n}
          order by at, id limit ${LIMITS.links + 1}`,
    ),
    db.many<Link>(
      sql`select * from links where board_id = ${board.id} and b = ${n}
          order by at, id limit ${LIMITS.links + 1}`,
    ),
  ]);
  return [...a, ...b];
}

/**
 * The messages at the other end of these links, by number, with their channels loaded into the
 * caller's access cache in one query (at most 50 per root).
 */
async function otherEnds(
  db: Reader,
  board: Board,
  caller: Caller,
  links: Link[],
  n: number,
): Promise<Map<number, Message>> {
  const others = links.map((link) => (link.a === n ? link.b : link.a));
  if (others.length === 0) return new Map();
  const rows = await db.many<Message>(
    sql`select * from messages where board_id = ${board.id} and n = any(${others}::bigint[])`,
  );
  await loadPaths(
    db,
    caller.access!,
    rows.map((m) => m.channel),
  );
  return new Map(rows.map((m) => [m.n, m]));
}

export async function checkEnd(w: BoardWrite, n: number) {
  // A reply reads as its root: readable when the root is, but never a link end.
  const m = await readRoot(w.db, w.board, w.caller, n);
  if (!m) fail("message_not_found", `No message #${n}.`);
  if (m.n !== n || m.deleted) fail("invalid_request", "Links need live thread or task roots.");
  if (!can(w.caller, m.channel, "post"))
    fail("forbidden", "Linking needs post access on both ends.");
  return m;
}

async function ends(w: BoardWrite, from: number, to: number) {
  if (from === to) fail("invalid_request", "A root cannot link to itself.");
  const root = await checkEnd(w, from);
  await checkEnd(w, to);
  const a = Math.min(from, to),
    b = Math.max(from, to);
  const pair = await w.db.maybe<Link>(
    sql`select * from links where board_id = ${w.board.id} and a = ${a} and b = ${b}`,
  );
  return { root, a, b, pair };
}

export async function linkRoots(w: BoardWrite, from: number, to: number, by: string) {
  const { root, a, b, pair } = await ends(w, from, to);
  if (pair) return pair;
  for (const n of [from, to]) {
    if ((await storedLinks(w.db, w.board, n)).length >= LIMITS.links)
      fail("too_large", "A root has at most 50 links.");
  }
  const link = await w.db.insert("links", { boardId: w.board.id, a, b, by, at: w.now });
  await w.event("link.added", {
    subject: from,
    channel: root.channel,
    payload: { from: String(from), to: String(to) },
  });
  return link;
}

export async function unlinkRoots(w: BoardWrite, from: number, to: number) {
  const { root, pair } = await ends(w, from, to);
  if (!pair) return { removed: false };
  await w.db.delete("links", pair.id);
  await w.event("link.removed", {
    subject: from,
    channel: root.channel,
    payload: { from: String(from), to: String(to) },
  });
  return { removed: true };
}

export async function linkViews(
  db: Reader,
  board: Board,
  caller: Caller,
  n: number,
  now: number,
): Promise<LinkView[]> {
  const source = await db.maybe<{ deleted: boolean }>(
    sql`select deleted from messages where board_id = ${board.id} and n = ${n}`,
  );
  if (!source || source.deleted) return [];
  const links = await storedLinks(db, board, n);
  const messages = await otherEnds(db, board, caller, links, n);
  const taskNs = [...messages.values()]
    .filter((m) => m.isTask && !m.deleted && can(caller, m.channel, "read"))
    .map((m) => m.n);
  const tasks = new Map<number, Task>();
  if (taskNs.length > 0) {
    const rows = await db.many<Task>(
      sql`select * from tasks where board_id = ${board.id} and n = any(${taskNs}::bigint[])`,
    );
    for (const t of rows) tasks.set(t.n, t);
  }
  const rows: LinkView[] = [];
  for (const link of links) {
    const other = link.a === n ? link.b : link.a;
    const m = messages.get(other);
    if (!m || m.deleted) continue;
    if (!can(caller, m.channel, "read")) {
      rows.push({ kind: "thread", private: true });
      continue;
    }
    const task = m.isTask ? (tasks.get(other) ?? null) : null;
    const view = task ? taskView(task, now) : null;
    const assignee = view?.claim?.actor ?? view?.for;
    rows.push({
      id: String(other),
      kind: m.isTask || isTaskScope(m.channel) ? "task" : "thread",
      title: m.title ?? (titleOf(m.text) || `#${other}`),
      channel: viewChannel(m.channel),
      ...(view ? { state: view.state } : {}),
      ...(assignee ? { assignee } : {}),
      replyCount: m.replyCount,
      lastActivityAt: m.lastActivityAt,
      by: link.by,
      at: link.at,
    });
  }
  return rows.sort((a, b) => {
    if ("private" in a) return "private" in b ? 0 : 1;
    if ("private" in b) return -1;
    if (a.kind !== b.kind) return a.kind === "task" ? -1 : 1;
    if (a.kind === "task")
      return (
        Number(OPEN.has(b.state ?? "")) - Number(OPEN.has(a.state ?? "")) ||
        Number(a.id) - Number(b.id)
      );
    return b.lastActivityAt - a.lastActivityAt || Number(a.id) - Number(b.id);
  });
}

export async function linkedSummary(
  db: Reader,
  board: Board,
  caller: Caller,
  n: number,
  now: number,
) {
  const views = await linkViews(db, board, caller, n, now);
  const tasks = views.filter((v) => !("private" in v) && v.kind === "task");
  const threads = views.filter((v) => !("private" in v) && v.kind === "thread");
  return {
    tasks: tasks
      .flatMap((v) => ("id" in v && v.state ? [{ id: v.id, title: v.title, state: v.state }] : []))
      .slice(0, 3),
    threads: threads
      .flatMap((v) => ("id" in v ? [{ id: v.id, title: v.title, channel: v.channel }] : []))
      .slice(0, 3),
    taskCount: tasks.length,
    threadCount: threads.length,
    privateCount: views.filter((v) => "private" in v).length,
  };
}

/** Channel filters on tasks match readable linked threads. */
export async function taskInScope(
  db: Reader,
  board: Board,
  caller: Caller,
  n: number,
  scope: { path: string; subtree: boolean } | null,
) {
  if (!scope) return true;
  const links = await storedLinks(db, board, n);
  const messages = await otherEnds(db, board, caller, links, n);
  for (const link of links) {
    const other = link.a === n ? link.b : link.a;
    const m = messages.get(other);
    if (
      m &&
      !m.deleted &&
      !m.isTask &&
      !isTaskScope(m.channel) &&
      can(caller, m.channel, "read") &&
      inScope(m.channel, scope)
    )
      return true;
  }
  return false;
}
