// Links between roots: task-thread, thread-thread and task-task (D83, P106, P107). A link is
// stored once, with a < b. A linked root in a channel the reader cannot read shows only as
// { kind: "thread", private: true }.
import type { GenericDatabaseReader } from "convex/server";
import type { Infer } from "convex/values";
import type { DataModel, Doc } from "../_generated/dataModel";
import { type BoardWrite, findMessage, findTask, taskView } from "./board";
import { can, type Caller } from "./caller";
import { fail } from "./errors";
import { viewChannel, isTaskScope } from "./scope";
import { titleOf } from "./text";
import { LIMITS, inScope } from "./validate";
import type { linkViewV } from "./validators";

type Reader = GenericDatabaseReader<DataModel>;
export type LinkView = Infer<typeof linkViewV>;
const OPEN = new Set(["waiting", "ready", "claimed", "blocked"]);

export async function storedLinks(db: Reader, board: Doc<"boards">, n: number) {
  const [a, b] = await Promise.all([
    db
      .query("links")
      .withIndex("by_board_a", (q) => q.eq("boardId", board._id).eq("a", n))
      .take(LIMITS.links + 1),
    db
      .query("links")
      .withIndex("by_board_b", (q) => q.eq("boardId", board._id).eq("b", n))
      .take(LIMITS.links + 1),
  ]);
  return [...a, ...b];
}

export async function checkEnd(w: BoardWrite, n: number) {
  const m = await findMessage(w.db, w.board, n);
  if (!can(w.caller, m.channel, "read")) fail("message_not_found", `No message #${n}.`);
  if (m.re !== null || m.deleted) fail("invalid_request", "Links need live thread or task roots.");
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
  const pair = await w.db
    .query("links")
    .withIndex("by_board_pair", (q) => q.eq("boardId", w.board._id).eq("a", a).eq("b", b))
    .unique();
  return { root, a, b, pair };
}

export async function linkRoots(w: BoardWrite, from: number, to: number, by: string) {
  const { root, a, b, pair } = await ends(w, from, to);
  if (pair) return pair;
  for (const n of [from, to]) {
    if ((await storedLinks(w.db, w.board, n)).length >= LIMITS.links)
      fail("too_large", "A root has at most 50 links.");
  }
  const id = await w.db.insert("links", { boardId: w.board._id, a, b, by, at: w.now });
  await w.event("link.added", {
    subject: from,
    channel: root.channel,
    payload: { from: String(from), to: String(to) },
  });
  return (await w.db.get(id))!;
}

export async function unlinkRoots(w: BoardWrite, from: number, to: number) {
  const { root, pair } = await ends(w, from, to);
  if (!pair) return { removed: false };
  await w.db.delete(pair._id);
  await w.event("link.removed", {
    subject: from,
    channel: root.channel,
    payload: { from: String(from), to: String(to) },
  });
  return { removed: true };
}

export async function linkViews(
  db: Reader,
  board: Doc<"boards">,
  caller: Caller,
  n: number,
  now: number,
): Promise<LinkView[]> {
  const source = await db
    .query("messages")
    .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", n))
    .unique();
  if (!source || source.deleted) return [];
  const rows: LinkView[] = [];
  for (const link of await storedLinks(db, board, n)) {
    const other = link.a === n ? link.b : link.a;
    const m = await db
      .query("messages")
      .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", other))
      .unique();
    if (!m || m.deleted) continue;
    if (!can(caller, m.channel, "read")) {
      rows.push({ kind: "thread", private: true });
      continue;
    }
    const task = m.isTask ? await findTask(db, board, other) : null;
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
  board: Doc<"boards">,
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
  board: Doc<"boards">,
  caller: Caller,
  n: number,
  scope: { path: string; subtree: boolean } | null,
) {
  if (!scope) return true;
  for (const link of await storedLinks(db, board, n)) {
    const other = link.a === n ? link.b : link.a;
    const m = await db
      .query("messages")
      .withIndex("by_board_n", (q) => q.eq("boardId", board._id).eq("n", other))
      .unique();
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
