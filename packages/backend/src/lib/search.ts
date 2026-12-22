// Full-text search over message titles and text, with the messages_search index
// (migrations/0005_search.sql). Every word must match, in the title or the text. The language:
// "exact phrase" keeps words together, -word (or -"phrase") leaves a word out, and word* matches
// the start of a word. Every other ASCII punctuation mark splits words, as in the indexed text.
// Results come open work first, then best match first (a title match outranks a text match):
// a hit in a done or canceled task comes after every other hit, as in Linear, so closed tasks
// never push an open match off a page. Only the channels the caller may read count, checked in
// SQL before the limit, and pages follow an opaque `next`.
import { base64urlnopad } from "@scure/base";

import type { Board, Message, Task } from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import { readableChannelsSql } from "./access";
import type { Caller } from "./caller";
import { fail } from "./errors";
import { isTaskScope, viewChannel } from "./scope";
import { plainText, titleOf } from "./text";
import * as check from "./validate";

type Reader = Db;

/** A search uses at most 16 terms: words, phrases and exclusions. */
const MAX_TERMS = 16;
const EXCERPT = 200;

/**
 * The index expression: a query must use it exactly, with `deleted = false`, for Postgres to use
 * messages_search. ASCII punctuation becomes a space first, so a path, link, email or version
 * number is searchable by each of its parts (src/lib/reads.ts matches "reads"). The title is
 * weighted A and the text D, so one ts_rank puts title matches above text matches.
 */
const SEARCH_VECTOR = sql.raw(
  "(setweight(to_tsvector('simple', regexp_replace(coalesce(m.title, ''), '[[:punct:]]+', ' ', 'g')), 'A')" +
    " || setweight(to_tsvector('simple', regexp_replace(m.text, '[[:punct:]]+', ' ', 'g')), 'D'))",
);

/**
 * Splits a term into words, like the indexed text: at spaces and at ASCII punctuation. Control
 * characters split too: Postgres refuses a NUL in a query.
 */
const SPLIT = /[\s\p{Cc}!-/:-@[-`{-~]+/u;

interface Term {
  /** The term's words, in order: one word, or a phrase whose words must be next to each other. */
  parts: string[];
  prefix: boolean;
  negate: boolean;
  /** Typed in quotes: "exact phrase". */
  quoted: boolean;
  /** A quoted phrase with no closing quote yet: still being typed. */
  open: boolean;
}

/** How a search reads its words. */
export interface SearchOptions {
  /**
   * Words match the start of a word, as a filter does while you type: every word of an unquoted
   * term ("b" and "bul" find "bulk", "e2e-p" finds "e2e-p4"), and the last word of a quoted
   * phrase with no closing quote yet ('"bul' finds "bulk"). A closed phrase and an excluded word
   * match whole words. Only for a list that is limited and paged: a word start of one character
   * reads many words.
   */
  wordStarts?: boolean;
}

/** A word quoted for to_tsquery, so tsquery syntax in it (& | ! ( ) < > : * ') is plain text. */
function quote(part: string): string {
  return `'${part.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
}

function termQuery(term: Term, { wordStarts = false }: SearchOptions): string {
  const last = term.parts.length - 1;
  const typing = wordStarts && !term.negate;
  const parts = term.parts.map((part, i) => {
    const prefix =
      typing && !term.quoted
        ? true
        : typing && term.open
          ? i === last
          : // A 1-character prefix is matched as a whole word, so `a*` never reads every word on a.
            i === last && term.prefix && [...part].length >= 2;
    return prefix ? `${quote(part)}:*` : quote(part);
  });
  const body = parts.length === 1 ? parts[0]! : `(${parts.join(" <-> ")})`;
  return term.negate ? `!${body}` : body;
}

/**
 * The search language as one to_tsquery: every term must match, excluded terms must not.
 * `tsquery` is null when no term would match anything: an empty query, only punctuation, or only
 * exclusions (a search for what is missing would read the whole board). `words` are the words to
 * match, for excerpts. `required` holds each of them quoted for to_tsquery: Postgres makes no
 * word of some characters the parser keeps (superscripts such as ¹, fractions such as ½, circled
 * numbers such as ①), so the search checks in SQL that each one is a word, and finds nothing when
 * one is not. Otherwise Postgres would drop it, and "¹ -x" would read the whole board.
 */
export function parseSearch(
  q: string,
  options: SearchOptions = {},
): {
  tsquery: string | null;
  words: string[];
  required: string[];
} {
  const terms: Term[] = [];
  let i = 0;
  while (i < q.length && terms.length < MAX_TERMS) {
    const c = q[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    let negate = false;
    if (c === "-") {
      i++;
      // A lone "-" is ignored.
      if (i >= q.length || /\s/.test(q[i]!)) continue;
      negate = true;
    }
    let raw: string;
    let prefix = false;
    let open = false;
    const quoted = q[i] === '"';
    if (quoted) {
      // A phrase runs to the next quote, or to the end. A * inside it is punctuation.
      const end = q.indexOf('"', i + 1);
      open = end < 0;
      raw = q.slice(i + 1, end < 0 ? q.length : end);
      i = end < 0 ? q.length : end + 1;
    } else {
      let end = i;
      while (end < q.length && !/\s/.test(q[end]!) && q[end] !== '"') end++;
      raw = q.slice(i, end);
      i = end;
      prefix = raw.endsWith("*");
    }
    const parts = raw.split(SPLIT).filter((part) => /[\p{L}\p{N}]/u.test(part));
    if (parts.length > 0) terms.push({ parts, prefix, negate, quoted, open });
  }
  const positive = terms.filter((term) => !term.negate);
  if (positive.length === 0) return { tsquery: null, words: [], required: [] };
  const negative = terms.filter((term) => term.negate);
  const words = positive.flatMap((term) => term.parts);
  return {
    tsquery: [...positive, ...negative].map((term) => termQuery(term, options)).join(" & "),
    words,
    required: words.map(quote),
  };
}

/**
 * The search's match on messages aliased `m`, for other lists that search (the task list's q):
 * null when the query matches nothing (an empty query, or only exclusions).
 */
export function messageMatchSql(q: string, options: SearchOptions = {}): SqlQuery | null {
  const text = q.trim();
  if (text.length > check.LIMITS.searchQuery) {
    fail("invalid_request", `A search is at most ${check.LIMITS.searchQuery} characters.`);
  }
  const { tsquery, required } = parseSearch(text, options);
  if (tsquery === null) return null;
  return sql`m.deleted = false
    and ${SEARCH_VECTOR} @@ to_tsquery('simple', ${tsquery})
    and (select bool_and(numnode(to_tsquery('simple', w)) > 0)
         from unnest(${required}::text[]) as w)`;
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

/**
 * The paging cursor: whether the last result is in a closed task, its rank and its message
 * number. Opaque to callers. The rank is a real (ts_rank); it travels as Postgres prints it as a
 * double, which names the real exactly, and comes back cast to real, so a page boundary between
 * equal ranks neither repeats nor skips a hit.
 */
interface Cursor {
  /** 1 when the hit is in a done or canceled task; left out otherwise. */
  c?: 1;
  r: string;
  n: number;
  /** The hit's board, when the search spans direct message conversations too. */
  b?: string;
}

const RANK = /^\d+(\.\d+)?(e[+-]?\d+)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The range of Postgres's real: a rank outside it fails the cast. */
const REAL_MAX = 3.4e38;
const REAL_MIN = 1.2e-38;

/** A rank Postgres can cast to real: 0, or a finite number within the real's range. */
function fitsReal(rank: string): boolean {
  const value = Number(rank);
  return value === 0 || (Number.isFinite(value) && value >= REAL_MIN && value <= REAL_MAX);
}

function encodeCursor(cursor: Cursor): string {
  return base64urlnopad.encode(new TextEncoder().encode(JSON.stringify(cursor)));
}

function decodeCursor(value: string): Cursor {
  const bad = () => fail("invalid_request", "next is not a value this search returned.");
  if (value.length > check.LIMITS.searchCursor) bad();
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(base64urlnopad.decode(value)),
    );
  } catch {
    bad();
  }
  const { c, r, n, b } = (parsed ?? {}) as Partial<Cursor>;
  if (typeof r !== "string" || !RANK.test(r) || !fitsReal(r) || !Number.isSafeInteger(n) || n! < 1)
    bad();
  if (c !== undefined && c !== 1) bad();
  if (b !== undefined && (typeof b !== "string" || !UUID.test(b))) bad();
  return { ...(c === 1 ? { c } : {}), r: r!, n: n!, ...(b !== undefined ? { b } : {}) };
}

export interface SearchInput {
  q: string;
  channel?: string;
  limit?: number;
  next?: string;
  /**
   * The caller's own direct message conversations (lib/direct.ts directBoardsOf), searched with
   * the board; their hits carry kind "direct" and the conversation's key as `board`.
   */
  direct?: readonly Board[];
  /**
   * Also count the hits from the cursor on (`total`, the quick switcher), up to
   * SEARCH_COUNT_CAP; `totalCapped` says there are more.
   */
  count?: boolean;
}

/**
 * The most hits a search counts. The count is a second, cheaper read: with no cursor it reads only
 * which rows match, never their rank or their columns, and it stops one past the cap. A count in
 * the page's own query (a window over every hit) would hold every matching row, all its columns
 * included, before the first one returned: a two-letter prefix on a big board wrote hundreds of
 * megabytes to disk.
 */
export const SEARCH_COUNT_CAP = 1000;

/**
 * A page of hits, open work first and then best match first, and the cursor for the next page
 * (null at the end). On a direct board (a search in one conversation), every hit is a direct
 * message. With `count`, `total` is how many hits there are from the cursor on, this page's
 * included, up to SEARCH_COUNT_CAP, and `totalCapped` is true when there are more.
 */
export async function searchMessages(db: Reader, board: Board, caller: Caller, input: SearchInput) {
  const direct = input.direct ?? [];
  const q = input.q.trim();
  if (q.length > check.LIMITS.searchQuery) {
    fail("invalid_request", `A search is at most ${check.LIMITS.searchQuery} characters.`);
  }
  const limit = input.limit ?? check.LIMITS.searchLimitDefault;
  if (!Number.isInteger(limit) || limit < 1 || limit > check.LIMITS.searchLimitMax) {
    fail("invalid_request", `limit is a whole number from 1 to ${check.LIMITS.searchLimitMax}.`);
  }
  const scope = check.channelScope(input.channel);
  const after = input.next === undefined || input.next === "" ? null : decodeCursor(input.next);
  const { tsquery, words, required } = parseSearch(q);
  if (tsquery === null) {
    return { results: [], next: null, ...(input.count ? { total: 0, totalCapped: false } : {}) };
  }

  // One query: the matches in channels the caller may read, ranked, then one page. The readable
  // set (lib/access.ts) is checked before the limit, so hidden hits never take a page's places.
  // A direct message conversation is readable to its members, who are the only ones it is
  // searched for; its hidden root is never a hit.
  const directIds = direct.filter((b) => b.kind === "direct" && b.id !== board.id).map((b) => b.id);
  const spans = directIds.length > 0;
  const match = sql`m.deleted = false
            and ${SEARCH_VECTOR} @@ to_tsquery('simple', ${tsquery})
            and (select bool_and(numnode(to_tsquery('simple', w)) > 0)
                 from unnest(${required}::text[]) as w)`;
  const onBoard = sql`m.board_id = ${board.id} and ${match}
            ${board.kind === "direct" ? sql`and m.re is not null` : sql.empty}
            and m.channel in (${readableChannelsSql(caller, board.id)})
            ${
              scope === null
                ? sql.empty
                : scope.subtree
                  ? sql`and (m.channel = ${scope.path}::text or starts_with(m.channel, ${`${scope.path}/`}::text))`
                  : sql`and m.channel = ${scope.path}::text`
            }`;
  const ranked = sql`ts_rank(${SEARCH_VECTOR}, to_tsquery('simple', ${tsquery}), 1) as rank`;
  // A hit in a done or canceled task (its root's task, by the tasks table's (board_id, n) key)
  // sorts after every other hit before the limit too, so a page of closed tasks never hides an
  // open one.
  const closed = sql`exists (select 1 from tasks t
            where t.board_id = m.board_id and t.n = coalesce(m.re, m.n)
              and t.status in ('done', 'canceled')) as closed`;
  const boardOrder = sql.raw(spans ? ", hit.board_id desc" : "");
  // After the cursor: a later group (closed after open), or the same group and a lower place.
  const afterClosed = after?.c === 1;
  const below =
    after === null
      ? sql.empty
      : spans
        ? sql`(hit.rank, hit.n, hit.board_id) < (${after.r}::real, ${after.n}::bigint, ${after.b ?? "ffffffff-ffff-ffff-ffff-ffffffffffff"}::uuid)`
        : sql`(hit.rank, hit.n) < (${after.r}::real, ${after.n}::bigint)`;
  const afterCursor =
    after === null
      ? sql.empty
      : afterClosed
        ? sql`where hit.closed and ${below}`
        : sql`where hit.closed or ${below}`;
  const hits = await db.many<Message & { rankKey: string; closed: boolean }>(
    sql`select hit.*, hit.rank::float8::text as rank_key from (
          select m.*, ${ranked}, ${closed} from messages m where ${onBoard}
          ${
            spans
              ? sql`union all
                    select m.*, ${ranked}, false as closed from messages m
                    where m.board_id = any(${directIds}::uuid[]) and m.re is not null and ${match}`
              : sql.empty
          }
        ) hit
        ${afterCursor}
        order by hit.closed, hit.rank desc, hit.n desc${boardOrder}
        limit ${limit + 1}`,
  );
  // The count reads the same matches, stopping one past the cap. Only a cursor needs each hit's
  // rank and group (closed or open), to count from the cursor on.
  let counted = 0;
  if (input.count) {
    const row = await db.one<{ total: number }>(
      sql`select count(*)::int as total from (
            select 1 from (
              select ${after === null ? sql`1` : sql`m.n, ${ranked}, ${closed}`}${
                spans ? sql`, m.board_id` : sql.empty
              } from messages m where ${onBoard}
              ${
                spans
                  ? sql`union all
                        select ${after === null ? sql`1` : sql`m.n, ${ranked}, false as closed`},
                          m.board_id
                        from messages m
                        where m.board_id = any(${directIds}::uuid[]) and m.re is not null and ${match}`
                  : sql.empty
              }
            ) hit
            ${afterCursor}
            limit ${SEARCH_COUNT_CAP + 1}
          ) capped`,
    );
    counted = row.total;
  }
  const shown = hits.slice(0, limit);
  const last = shown.at(-1);
  const next =
    hits.length > limit && last
      ? encodeCursor({
          ...(last.closed ? { c: 1 as const } : {}),
          r: last.rankKey,
          n: last.n,
          ...(spans ? { b: last.boardId } : {}),
        })
      : null;
  const directKeys = new Map(direct.map((b) => [b.id, b.key]));
  if (board.kind === "direct") directKeys.set(board.id, board.key);

  // The hits' roots and the roots' tasks, one read each.
  const roots = new Map<number, Message>();
  for (const m of shown) if (m.re === null && m.boardId === board.id) roots.set(m.n, m);
  const missing = [
    ...new Set(
      shown.flatMap((m) =>
        m.boardId === board.id && m.re !== null && !roots.has(m.re) ? [m.re] : [],
      ),
    ),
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

  const results = shown.map((m) => {
    const rootN = m.re ?? m.n;
    const conversation = directKeys.get(m.boardId);
    if (conversation !== undefined) {
      // A direct message: the web app names the conversation by its members.
      return {
        id: String(m.n),
        root: String(rootN),
        channel: null,
        kind: "direct" as const,
        board: conversation,
        author: m.author,
        createdAt: m.createdAt,
        excerpt: excerptOf(m.text, words),
        rootTitle: "Direct message",
      };
    }
    const root = roots.get(rootN) ?? null;
    const task = root?.isTask ? (tasks.get(rootN) ?? null) : null;
    return {
      ...(task ? { status: task.status } : {}),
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
  if (!input.count) return { results, next };
  return {
    results,
    next,
    total: Math.min(counted, SEARCH_COUNT_CAP),
    totalCapped: counted > SEARCH_COUNT_CAP,
  };
}
