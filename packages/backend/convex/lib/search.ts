// Full-text search over message text (the messages.search_text index). Results come in
// relevance order; unreadable channels and deleted messages never appear.
import type { GenericDatabaseReader } from "convex/server";

import type { DataModel, Doc } from "../_generated/dataModel";
import { findTask, taskView } from "./board";
import { viewChannel, isTaskScope } from "./scope";
import { hidesAnything } from "./access";
import { can, type Caller } from "./caller";
import { fail } from "./errors";
import { plainText, titleOf } from "./text";
import * as check from "./validate";

type Reader = GenericDatabaseReader<DataModel>;

/** Convex search takes at most 16 terms. */
const MAX_TERMS = 16;
const EXCERPT = 200;

function terms(q: string): string[] {
  return q
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .slice(0, MAX_TERMS);
}

/** Plain text around the first matching term, about 200 characters, with … where it cuts. */
export function excerptOf(text: string, words: string[]): string {
  const plain = plainText(text, undefined, true).replace(/\s+/g, " ").trim();
  if (plain.length <= EXCERPT) return plain;
  const lower = plain.toLowerCase();
  let at = -1;
  for (const word of words) {
    const i = lower.indexOf(word.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const start = Math.max(0, Math.min(at - 60, plain.length - EXCERPT));
  const slice = plain.slice(start, start + EXCERPT);
  return `${start > 0 ? "…" : ""}${slice}${start + EXCERPT < plain.length ? "…" : ""}`;
}

export async function searchMessages(
  db: Reader,
  board: Doc<"boards">,
  caller: Caller,
  input: { q: string; channel?: string; limit?: number },
) {
  const q = input.q.trim();
  if (q.length === 0) return [];
  if (q.length > check.LIMITS.searchQuery) {
    fail("invalid_request", `A search is at most ${check.LIMITS.searchQuery} characters.`);
  }
  const limit = input.limit ?? check.LIMITS.searchLimitDefault;
  if (!Number.isInteger(limit) || limit < 1 || limit > check.LIMITS.searchLimitMax) {
    fail("invalid_request", `limit is a whole number from 1 to ${check.LIMITS.searchLimitMax}.`);
  }
  const channel =
    input.channel === undefined || input.channel === "" ? null : check.channelPath(input.channel);
  if (channel !== null && !can(caller, channel, "read")) return [];
  const words = terms(q);
  const take =
    caller.kind === "service" || hidesAnything(caller.access!) ? 200 : Math.min(limit * 4, 200);
  const titleHits = await db
    .query("messages")
    .withSearchIndex("search_title", (s) => {
      const base = s.search("title", words.join(" ")).eq("boardId", board._id).eq("deleted", false);
      return channel === null ? base : base.eq("channel", channel);
    })
    .take(take);
  const textHits = await db
    .query("messages")
    .withSearchIndex("search_text", (s) => {
      const base = s.search("text", words.join(" ")).eq("boardId", board._id).eq("deleted", false);
      return channel === null ? base : base.eq("channel", channel);
    })
    .take(take);
  const rows = [...new Map([...titleHits, ...textHits].map((m) => [m.n, m])).values()];

  const roots = new Map<number, Doc<"messages"> | null>();
  const rootOf = async (m: Doc<"messages">) => {
    if (m.re === null) return m;
    if (!roots.has(m.re)) {
      roots.set(
        m.re,
        await db
          .query("messages")
          .withIndex("by_board_n", (x) => x.eq("boardId", board._id).eq("n", m.re!))
          .unique(),
      );
    }
    return roots.get(m.re) ?? null;
  };

  const results = [];
  for (const m of rows) {
    if (results.length >= limit) break;
    if (!can(caller, m.channel, "read")) continue;
    const root = await rootOf(m);
    const rootN = m.re ?? m.n;
    const task = root?.isTask ? await findTask(db, board, rootN) : null;
    results.push({
      ...(task ? { state: taskView(task, Date.now()).state } : {}),
      id: String(m.n),
      root: String(rootN),
      channel: viewChannel(m.channel),
      kind:
        root && (root.isTask || isTaskScope(root.channel))
          ? ("task" as const)
          : ("thread" as const),
      author: m.author,
      createdAt: m.createdAt,
      excerpt: excerptOf(m.text, words),
      rootTitle: (root && !root.deleted ? (root.title ?? titleOf(root.text)) : "") || `#${rootN}`,
    });
  }
  return results;
}
