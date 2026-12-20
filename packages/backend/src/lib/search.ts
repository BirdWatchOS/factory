// Full-text search over message titles and text, with the messages_search_title and
// messages_search_text indexes (migrations/0001_init.sql). A message matches when any of the
// search terms does, the last one as a prefix. Title matches come first, then text matches, each
// in relevance order; unreadable channels and deleted messages never appear.
import type { Board, Message, Task } from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import { taskView } from "./board";
import { viewChannel, isTaskScope } from "./scope";
import { loadPaths } from "./access";
import { can, type Caller } from "./caller";
import { fail } from "./errors";
import { plainText, titleOf } from "./text";
import * as check from "./validate";

type Reader = Db;

/** A search uses at most 16 terms. */
const MAX_TERMS = 16;
const EXCERPT = 200;

/**
 * The index expressions: a query must use these exactly for Postgres to use the indexes. ASCII
 * punctuation becomes a space first, so a path, link, email or version number is searchable by
 * each of its parts (src/lib/reads.ts matches "reads").
 */
const TITLE_VECTOR = sql.raw(
  "to_tsvector('simple', regexp_replace(coalesce(title, ''), '[[:punct:]]+', ' ', 'g'))",
);
const TEXT_VECTOR = sql.raw(
  "to_tsvector('simple', regexp_replace(text, '[[:punct:]]+', ' ', 'g'))",
);

/** The search's words, split like the indexed text: at spaces and at ASCII punctuation. */
function terms(q: string): string[] {
  return q
    .split(/[\s!-/:-@[-`{-~]+/)
    .filter((t) => t.length > 0)
    .slice(0, MAX_TERMS);
}

/**
 * The terms as a tsquery that matches any of them, the last one as a prefix. Each term is
 * quoted, so tsquery syntax in it (& | ! ( ) < > : * ' and backslash) is plain text. A term with
 * no letter or digit makes no lexeme, so it is dropped. null when no term is left.
 */
function anyTermQuery(words: string[]): string | null {
  const kept = words.filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (kept.length === 0) return null;
  return kept
    .map((word, i) => {
      const quoted = `'${word.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
      return i === kept.length - 1 ? `${quoted}:*` : quoted;
    })
    .join(" | ");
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
  board: Board,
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
  if (channel !== null) {
    await loadPaths(db, caller.access!, [channel]);
    if (!can(caller, channel, "read")) return [];
  }
  const words = terms(q);
  const query = anyTermQuery(words);
  if (query === null) return [];
  // 200 rows from each index, then the readable ones. The search that matches every word moves
  // the access rule into this query (lib/access.ts readableChannelsSql).
  const take = 200;
  const hits = async (vector: SqlQuery) =>
    await db.many<Message>(
      sql`select * from messages
          where board_id = ${board.id} and deleted = false
            ${channel === null ? sql.empty : sql`and channel = ${channel}`}
            and ${vector} @@ to_tsquery('simple', ${query})
          order by ts_rank(${vector}, to_tsquery('simple', ${query})) desc, n desc
          limit ${take}`,
    );
  const titleHits = await hits(TITLE_VECTOR);
  const textHits = await hits(TEXT_VECTOR);
  const rows = [...new Map([...titleHits, ...textHits].map((m) => [m.n, m])).values()];

  // The first `limit` readable hits, then their roots and the roots' tasks, one read each.
  await loadPaths(
    db,
    caller.access!,
    rows.map((m) => m.channel),
  );
  const shown = rows.filter((m) => can(caller, m.channel, "read")).slice(0, limit);
  const roots = new Map<number, Message>();
  for (const m of shown) if (m.re === null) roots.set(m.n, m);
  const missing = [
    ...new Set(shown.flatMap((m) => (m.re !== null && !roots.has(m.re) ? [m.re] : []))),
  ];
  if (missing.length > 0) {
    const found = await db.many<Message>(
      sql`select * from messages where board_id = ${board.id} and n = any(${missing}::bigint[])`,
    );
    for (const root of found) roots.set(root.n, root);
  }
  const taskNs = [...roots.values()].filter((root) => root.isTask).map((root) => root.n);
  const tasks = new Map<number, Task>();
  if (taskNs.length > 0) {
    const found = await db.many<Task>(
      sql`select * from tasks where board_id = ${board.id} and n = any(${taskNs}::bigint[])`,
    );
    for (const task of found) tasks.set(task.n, task);
  }

  const now = Date.now();
  return shown.map((m) => {
    const rootN = m.re ?? m.n;
    const root = roots.get(rootN) ?? null;
    const task = root?.isTask ? (tasks.get(rootN) ?? null) : null;
    return {
      ...(task ? { state: taskView(task, now).state } : {}),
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
    };
  });
}
