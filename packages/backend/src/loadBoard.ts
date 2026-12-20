// The load-test board `load` (docs/plans/board/12-completeness.md#the-quality-bar): a board on the
// dev database big enough to show every cap, for the speed and scale checks. scripts/load-board.ts
// runs it; the tests drive the same code on PGlite at a small scale (loadBoard.test.ts).
//
// Every row is made by set-based SQL inside Postgres (insert ... select ... from generate_series),
// so no rows travel from this machine. The work runs in phases, each its own transaction, so a
// long seed shows progress and no transaction holds locks for minutes. Phases share temporary
// tables (lt_*), so they must all run on one connection, in one session.
//
// Its people are load-test people (people.load_board_id, lib/people.ts listedOn): listed only on
// this board, with addresses under .invalid that never receive email and no password, so nobody
// can sign in as them. Their agents are profiles ltbot-NN of lt-00NN. The board also holds the
// cases that make each cap show: the thread with 5,000 replies, the task 1,200 others need,
// 1,500 ready tasks ltbot-01 may not take that are older than the one it may, and the search
// word `quasar`, whose strongest hits sit in private channels.
import { base64urlnopad } from "@scure/base";
import { randomBytes } from "@noble/hashes/utils.js";

import type { Board, FileRow, Person } from "./db/rows";
import { type Db, sql, type SqlQuery } from "./db/sql";
import { objectKeysOf } from "./lib/files";
import type { FileStore } from "./lib/fileStore";
import { sha256Hex } from "./lib/hash";
import { LOAD_TEST_DOMAIN } from "./lib/people";
import { getRuntime } from "./runtime";

/** The board's name and key. */
export const LOAD_BOARD = "load";
/** boards.created_by of the load-test board. remove refuses any other board named `load`. */
export const LOAD_CREATED_BY = "system:load-test";
/** The search word planted in private and readable channels. */
export const NEEDLE = "quasar";
/** The topic of the private channels that hold the needle's strong hits. */
export const NEEDLE_TOPIC = "Load test: search hits that only members can read.";
/** Titles that find the planted cases again (loadFacts). */
export const LONG_TITLE = "Load test: the thread with the most replies";
export const MANY_NEED_TITLE = "Load test: the task many others need";
export const TAKABLE_TITLE = "Load test: the one ready task ltbot-01 may take";
/** Where the long thread lives. */
export const LONG_CHANNEL = "area-01/c-01";
/** The agent that may take exactly one ready task. */
export const TAKER = { principal: "user:lt-0001", profile: "ltbot-01" } as const;

const DAY = 86_400_000;
/** Seeded messages spread over the last 120 days. */
const SPAN = 120 * DAY;
/** Messages and events are written and deleted in chunks of this many numbers. */
const CHUNK = 50_000;
/**
 * The board's message and event counters while the seed runs. The board is visible from its first
 * phase, and a post takes its number from these counters (lib/board.ts), so they start far above
 * every number the seed plans: a post made meanwhile cannot take a number a later chunk needs.
 * The last phase moves them to just past the newest row.
 */
export const SEEDING_MARK = 1_000_000_000;

/** How many rows of each kind. Full size is the plan's board; tests run at a small scale. */
export interface LoadSizes {
  people: number;
  agents: number;
  tokens: number;
  areas: number;
  areaChildren: number;
  clubs: number;
  privateChannels: number;
  needleChannels: number;
  privateMembers: number;
  engMembers: number;
  secretMembers: number;
  allHandsMembers: number;
  threadRoots: number;
  threadReplies: number;
  longReplies: number;
  longUnread: number;
  taskReplies: number;
  completed: number;
  canceled: number;
  failed: number;
  blocked: number;
  waitingOnMany: number;
  waitingOther: number;
  readyUntakable: number;
  readyRest: number;
}

/** Needle hits: 10 strong ones in each needle channel, and readable ones in two channels. */
const NEEDLE_PER_CHANNEL = 10;
const NEEDLE_READABLE = [
  { channel: "ci/build", count: 20 },
  { channel: "area-02", count: 10 },
] as const;

/**
 * The sizes at a scale (0 < scale <= 1). Each bulk count shrinks with the scale but keeps a small
 * minimum, so every planted case exists at any scale. privateChannels defaults to 3,000 at full
 * size; a board has no limit on them (lib/access.ts).
 */
export function loadSizes(scale = 1, privateChannels?: number): LoadSizes {
  if (!(scale > 0 && scale <= 1)) throw new Error("The scale is a number above 0 and at most 1.");
  const at = (full: number, min: number) => Math.max(min, Math.round(full * scale));
  const priv = privateChannels ?? at(3_000, 12);
  if (!Number.isInteger(priv) || priv < 6 || priv > 9_000) {
    throw new Error("--private-channels is a whole number from 6 to 9,000.");
  }
  const longReplies = at(5_000, 40);
  return {
    people: at(600, 80),
    agents: at(50, 10),
    tokens: at(70, 10),
    areas: at(40, 2),
    areaChildren: at(20, 2),
    clubs: at(153, 2),
    privateChannels: priv,
    // eng and eng/secret are private too; the rest are p-0001, p-0002, ...
    needleChannels: Math.max(1, Math.min(40, Math.floor((priv - 2) / 4))),
    privateMembers: 8,
    engMembers: at(40, 8),
    secretMembers: at(10, 3),
    allHandsMembers: at(300, 10),
    threadRoots: at(52_000, 40),
    threadReplies: at(403_000, 200),
    longReplies,
    longUnread: Math.max(2, Math.round(longReplies * 0.06)),
    taskReplies: at(20_000, 20),
    completed: at(12_000, 10),
    canceled: at(1_500, 3),
    failed: at(300, 2),
    blocked: at(200, 3),
    waitingOnMany: at(1_200, 5),
    waitingOther: at(300, 2),
    readyUntakable: at(1_500, 5),
    readyRest: at(2_998, 5),
  };
}

/** Tasks in all: every state's count, the task many others need and the one ltbot-01 may take. */
export function taskCount(s: LoadSizes): number {
  return (
    s.completed +
    s.canceled +
    s.failed +
    s.blocked +
    s.waitingOnMany +
    s.waitingOther +
    s.readyUntakable +
    s.readyRest +
    2
  );
}

/** Rows the seed makes, before any viewer: the tests compare these with the tables. */
export function expectedCounts(s: LoadSizes) {
  const tasks = taskCount(s);
  const needles =
    s.needleChannels * NEEDLE_PER_CHANNEL + NEEDLE_READABLE.reduce((sum, r) => sum + r.count, 0);
  const messages =
    s.threadRoots + s.threadReplies + 1 + s.longReplies + needles + tasks + s.taskReplies;
  return {
    people: s.people,
    actors: s.people + s.agents,
    tokens: s.tokens,
    channels: s.areas * (s.areaChildren + 1) + 5 + 2 + s.clubs + s.privateChannels,
    privateChannels: s.privateChannels,
    messages,
    tasks,
    taskNeeds: s.waitingOnMany + s.waitingOther,
    // One message.posted per message, task.created per task, and a last event for every task
    // that is not waiting.
    events: messages + tasks + (tasks - s.waitingOnMany - s.waitingOther),
  };
}

/**
 * Runs one phase in its own transaction on the seed's one connection. name is for progress lines.
 * The script commits each phase; the tests run each in a PGlite write.
 */
export type Phase = <T>(name: string, work: (db: Db) => Promise<T>) => Promise<T>;

/** A seeded token. The secret is shown once, written to .envs/load-test.json, never printed. */
export interface LoadToken {
  handle: string;
  /** The agent profile to send as X-Board-Profile, when this person has one. */
  profile: string | null;
  token: string;
}

/** What the checks need to know about the board, found again from its rows. */
export interface LoadFacts {
  board: string;
  boardId: string;
  privateChannels: number;
  messages: number;
  longThread: { n: number; channel: string; replies: number };
  manyNeed: { n: number; dependents: number };
  takable: { n: number; actor: string };
  needle: { word: string; privateHits: number; readableHits: number };
  /** Handles of the real people given the viewer state. */
  viewers: string[];
}

export interface SeedOptions {
  scale?: number;
  privateChannels?: number;
  /** Emails of real people to give the viewer state on this board only (decision 16). */
  viewers?: string[];
  /** Remove an existing load-test board first. Without it, an existing board is refused. */
  replace?: boolean;
  now?: number;
}

const pad = (value: number, width: number) => String(value).padStart(width, "0");

/** Runs a phase with a 15-minute statement limit, longer than any one statement should need. */
async function step<T>(phase: Phase, name: string, work: (db: Db) => Promise<T>): Promise<T> {
  return await phase(name, async (db) => {
    await db.exec(sql`set local statement_timeout = '15min'`);
    return await work(db);
  });
}

// ---------- words ----------

const FIRST = [
  "Ada",
  "Ben",
  "Cleo",
  "Dev",
  "Elif",
  "Femi",
  "Gus",
  "Hana",
  "Ivo",
  "Jun",
  "Kira",
  "Leo",
  "Mina",
  "Noor",
  "Otis",
  "Pia",
  "Quinn",
  "Rafa",
  "Sana",
  "Teo",
  "Uma",
  "Vik",
  "Wren",
  "Xiu",
  "Yara",
  "Zed",
];
const LAST = [
  "Abe",
  "Brandt",
  "Costa",
  "Diallo",
  "Eze",
  "Fischer",
  "Garcia",
  "Haddad",
  "Ito",
  "Jensen",
  "Khan",
  "Lund",
  "Moreau",
  "Nakamura",
  "Okafor",
  "Petrov",
  "Quist",
  "Rossi",
  "Singh",
  "Tanaka",
];
const COMMON = (
  "the to of and in is it for on with that this we be are as at by from or an not was but have " +
  "will can if so all do no up out new one more about when what which there their them then " +
  "than also into some could would should after before because over only just like time work " +
  "build test check review merge branch release service server client database query index " +
  "cache page list thread task board channel agent person team change issue error log metric " +
  "alert latency request response token session queue worker job schedule backup migration " +
  "schema table column row commit patch fix bug feature flag config secret key retry timeout " +
  "update create delete read write open close start stop run ship plan note idea draft final"
).split(" ");
const SYLLABLES = "ba ke li mo nu ra se ti vo za po ge du fi ha jo ku le mi ne".split(" ");

/**
 * About 2,000 words, the common ones first: the seed picks low indexes more often, so a few words
 * are very common and most are rare, as in real text. None of them is a planted word.
 */
function vocabulary(): string[] {
  const words = [...COMMON];
  for (const c of ["", ...SYLLABLES]) {
    for (const a of SYLLABLES) for (const b of SYLLABLES) words.push(`${a}${b}${c}`);
  }
  return words.slice(0, 2_000);
}

/** The temporary functions the message phases use. plpgsql, so each call draws new numbers. */
async function createFunctions(db: Db): Promise<void> {
  // Words picked with a skew: low indexes (common words) far more often than high ones.
  await db.exec(sql`
    create or replace function pg_temp.lt_words(vocab text[], lo int, hi int) returns text
    language plpgsql volatile as $f$
    declare out text;
    begin
      select string_agg(vocab[1 + floor(power(random(), 2) * cardinality(vocab))::int], ' ')
        into out from generate_series(1, lo + floor(random() * (hi - lo + 1))::int);
      return out;
    end $f$`);
  // A message's text: 8 to 40 words, with "deploy" (about 10 %), "failed" (about 5 %), both
  // together (about 1 %) and "deployed" planted for the all-words and stemming checks.
  await db.exec(sql`
    create or replace function pg_temp.lt_text(vocab text[]) returns text
    language plpgsql volatile as $f$
    declare r float8 := random();
    begin
      return pg_temp.lt_words(vocab, 8, 40) || case
        when r < 0.01 then ' deploy failed'
        when r < 0.09 then ' deploy'
        when r < 0.13 then ' failed'
        when r < 0.15 then ' deployed'
        else '' end;
    end $f$`);
  await db.exec(sql`
    create or replace function pg_temp.lt_title(vocab text[]) returns text
    language plpgsql volatile as $f$
    declare w text := pg_temp.lt_words(vocab, 3, 8);
    begin
      return upper(left(w, 1)) || substr(w, 2);
    end $f$`);
  // An author as {handle, profile}: a member when the channel has members, else a load-test
  // person (skewed, so some write a lot), or one of the agents for about 1 in 10 messages.
  await db.exec(sql`
    create or replace function pg_temp.lt_author(authors text[], people int, agents int)
    returns text[] language plpgsql volatile as $f$
    declare g int;
    begin
      if authors is not null then
        return array[authors[1 + floor(random() * cardinality(authors))::int], null];
      end if;
      if random() < 0.1 then
        g := 1 + floor(random() * agents)::int;
        return array['lt-' || lpad(g::text, 4, '0'), 'ltbot-' || lpad(g::text, 2, '0')];
      end if;
      return array['lt-' || lpad((1 + floor(power(random(), 1.5) * people))::int::text, 4, '0'),
        null];
    end $f$`);
}

async function dropTemporary(db: Db): Promise<void> {
  await db.exec(sql`drop table if exists lt_chan, lt_msg, lt_task, lt_stats, lt_actors`);
  await db.exec(sql`drop function if exists pg_temp.lt_text(text[]), pg_temp.lt_title(text[]),
    pg_temp.lt_words(text[], int, int), pg_temp.lt_author(text[], int, int)`);
}

// ---------- seed ----------

/**
 * Makes the board `load` with its people, agents, tokens, channels, messages, tasks and events.
 * Refuses when it exists, unless replace. Returns the facts and the tokens' secrets.
 */
export async function seedLoadBoard(
  phase: Phase,
  opts: SeedOptions = {},
): Promise<{ facts: LoadFacts; tokens: LoadToken[]; sizes: LoadSizes }> {
  const s = loadSizes(opts.scale, opts.privateChannels);
  const now = opts.now ?? Date.now();
  const t0 = now - SPAN - DAY;
  if (s.agents < 2 || s.agents > 50 || s.people <= s.agents || s.people > 9_999) {
    throw new Error("The seed needs 2 to 50 agents and more people than agents.");
  }
  if (s.tokens < s.agents || s.people - s.tokens < s.privateMembers) {
    throw new Error("The seed needs a token for every agent and enough people beyond the tokens.");
  }
  if (opts.replace) await removeLoadBoard(phase);

  // 1. Checks, then the board.
  const { boardId, viewers } = await step(phase, "board", async (db) => {
    const column = await db.maybe<{ one: number }>(
      sql`select 1 as one from information_schema.columns
          where table_name = 'people' and column_name = 'load_board_id'`,
    );
    if (!column) throw new Error("people.load_board_id is missing: apply migration 0004 first.");
    const existing = await db.maybe<Board>(sql`select * from boards where key = ${LOAD_BOARD}`);
    if (existing) {
      throw new Error(
        `The board ${LOAD_BOARD} exists. Pass --replace to remove it and seed again.`,
      );
    }
    const clash = await db.maybe<{ handle: string }>(
      sql`select handle from actors where handle ~ '^(lt-[0-9]{4}|ltbot-[0-9]{2})$'
          union all
          select handle from people where handle ~ '^(lt-[0-9]{4}|ltbot-[0-9]{2})$'
             or load_board_id is not null or email like ${`%@${LOAD_TEST_DOMAIN}`}
          union all
          select id from auth_user where starts_with(id, 'load-test-')
          limit 1`,
    );
    if (clash) {
      throw new Error(`@${clash.handle} already exists: the load-test handles must be free.`);
    }
    const found: Person[] = [];
    for (const [i, email] of (opts.viewers ?? []).entries()) {
      const person = await db.maybe<Person>(
        sql`select * from people where email = ${email.trim().toLowerCase()}`,
      );
      if (!person || person.loadBoardId !== null || person.disabledAt !== null) {
        throw new Error(`Viewer ${i + 1} is not a person with access on this deployment.`);
      }
      if (!found.some((f) => f.id === person.id)) found.push(person);
    }
    const board = await db.insert("boards", {
      name: LOAD_BOARD,
      key: LOAD_BOARD,
      nextMessage: SEEDING_MARK,
      nextSeq: SEEDING_MARK,
      createdAt: t0,
      createdBy: LOAD_CREATED_BY,
    });
    return { boardId: board.id, viewers: found };
  });

  // 2. People, their actors and agents, and tokens. No auth_account row, so no password.
  const tokens: LoadToken[] = [];
  for (let i = 1; i <= s.tokens; i++) {
    tokens.push({
      handle: `lt-${pad(i, 4)}`,
      profile: i <= s.agents ? `ltbot-${pad(i, 2)}` : null,
      token: `fpt_${base64urlnopad.encode(randomBytes(32))}`,
    });
  }
  await step(phase, "people", async (db) => {
    await db.exec(sql`
      insert into auth_user (id, name, email, email_verified, created_at, updated_at)
      select 'load-test-' || lpad(g::text, 4, '0'),
        (${FIRST}::text[])[1 + (g - 1) % ${FIRST.length}::int] || ' ' ||
          (${LAST}::text[])[1 + ((g - 1) / ${FIRST.length}::int) % ${LAST.length}::int],
        'lt-' || lpad(g::text, 4, '0') || ${`@${LOAD_TEST_DOMAIN}`}::text, false, now(), now()
      from generate_series(1, ${s.people}::int) g`);
    await db.exec(sql`
      insert into people (auth_user_id, email, name, handle, role, created_at, disabled_at,
        load_board_id)
      select id, email, name, split_part(email, '@', 1), 'member', ${t0}::bigint, null,
        ${boardId}::uuid
      from auth_user where starts_with(id, 'load-test-')`);
    await db.exec(sql`
      insert into actors (actor, principal, profile, handle, kind, first_seen_at, last_seen_at)
      select 'user:' || handle, 'user:' || handle, null, handle, 'person', ${t0}::bigint,
        ${t0}::bigint
      from people where load_board_id = ${boardId}::uuid
      union all
      select 'user:lt-' || lpad(g::text, 4, '0') || '+ltbot-' || lpad(g::text, 2, '0'),
        'user:lt-' || lpad(g::text, 4, '0'), 'ltbot-' || lpad(g::text, 2, '0'),
        'ltbot-' || lpad(g::text, 2, '0'), 'agent', ${t0}::bigint, ${t0}::bigint
      from generate_series(1, ${s.agents}::int) g`);
    await db.exec(sql`
      insert into tokens (kind, name, principal, hash, hint, can, created_by, created_at,
        last_used_at, revoked_at)
      select 'person', 'Load test', 'user:' || x.handle, x.hash, x.hint, null,
        ${LOAD_CREATED_BY}, ${now}::bigint, null, null
      from unnest(${tokens.map((t) => t.handle)}::text[], ${tokens.map((t) => sha256Hex(t.token))}::text[],
        ${tokens.map((t) => t.token.slice(-4))}::text[]) as x(handle, hash, hint)`);
  });

  // 3. Channels and members. lt_chan numbers them: hot channels first, private ones last.
  await step(phase, "channels", async (db) => {
    await dropTemporary(db);
    await db.exec(sql`select setseed(0.3)`);
    await db.exec(sql`
      create temp table lt_chan (
        i int primary key,
        path text not null unique,
        kind text not null,
        guarded boolean not null,
        needle boolean not null default false,
        authors text[]
      )`);
    await db.exec(sql`
      insert into lt_chan (i, path, kind, guarded)
      select row_number() over (order by s.ord, s.sub)::int, s.path, s.kind, s.guarded
      from (
        select * from (values
          (1, 0, 'general', 'everyone', false),
          (2, 0, 'ci', 'everyone', false),
          (3, 0, 'ci/build', 'everyone', false),
          (4, 0, 'ci/deploy', 'everyone', false),
          (5, 0, 'all-hands', 'public', false)) v (ord, sub, path, kind, guarded)
        union all
        select 6, a * 100 + c,
          'area-' || lpad(a::text, 2, '0') || case when c = 0 then '' else '/c-' || lpad(c::text, 2, '0') end,
          'everyone', false
        from generate_series(1, ${s.areas}::int) a, generate_series(0, ${s.areaChildren}::int) c
        union all
        select 7, g, 'club-' || lpad(g::text, 3, '0'), 'public', false
        from generate_series(1, ${s.clubs}::int) g
        union all
        select * from (values
          (8, 0, 'eng', 'private', true),
          (8, 1, 'eng/db', 'everyone', true),
          (8, 2, 'eng/api', 'everyone', true),
          (8, 3, 'eng/secret', 'private', true)) v2 (ord, sub, path, kind, guarded)
        union all
        select 9, g, 'p-' || lpad(g::text, 4, '0'), 'private', true
        from generate_series(1, ${s.privateChannels - 2}::int) g
      ) s`);
    // Task chats live in the reserved scope ~tasks, which has no channels row. i = 0 is never
    // picked for a thread.
    await db.exec(
      sql`insert into lt_chan (i, path, kind, guarded) values (0, '~tasks', 'tasks', false)`,
    );
    await db.exec(sql`
      update lt_chan set needle = true
      where starts_with(path, 'p-') and substr(path, 3)::int <= ${s.needleChannels}::int`);
    await db.exec(sql`
      insert into channels (board_id, path, created_at, created_by, thread_count, last_activity_at,
        visibility, member_count, topic, description, updated_at)
      select ${boardId}::uuid, path, ${t0}::bigint, 'user:lt-0001', 0, ${t0}::bigint,
        case kind when 'everyone' then null else kind end,
        case kind when 'everyone' then null else 0 end,
        case when needle then ${NEEDLE_TOPIC} end, null, null
      from lt_chan where kind <> 'tasks'
      on conflict do nothing`);
    // Rows for channel_members (channel, board_id, principal, added_by, added_at).
    const member = (principal: SqlQuery) => sql`
      ${boardId}::uuid, ${principal}, 'user:lt-0001', ${t0}::bigint`;
    // About 8 members in each p-* channel and club. Needle channels take theirs only from the
    // people above the token holders (lt-0001...lt-00NN), so no token call can read their hits.
    await db.exec(sql`
      insert into channel_members (channel, board_id, principal, added_by, added_at)
      select c.path, ${member(sql`'user:lt-' || lpad(x.pick::text, 4, '0')`)}
      from lt_chan c cross join lateral (
        select case when c.needle
            then ${s.tokens + 1}::int + floor(random() * ${s.people - s.tokens}::int)::int
          else 1 + floor(random() * ${s.people}::int)::int end as pick
        from generate_series(1, ${s.privateMembers}::int) g where c.i > 0
      ) x
      where (c.kind = 'private' and starts_with(c.path, 'p-'))
         or (c.kind = 'public' and starts_with(c.path, 'club-'))
      on conflict do nothing`);
    await db.exec(sql`
      insert into channel_members (channel, board_id, principal, added_by, added_at)
      select 'eng', ${member(sql`'user:lt-' || lpad((1 + floor(random() * ${s.people}::int))::int::text, 4, '0')`)}
      from generate_series(1, ${s.engMembers}::int) g
      on conflict do nothing`);
    // Members of eng/secret are members of eng, as the access rule expects.
    await db.exec(sql`
      insert into channel_members (channel, board_id, principal, added_by, added_at)
      select 'eng/secret', ${member(sql`principal`)}
      from (select principal from channel_members
            where board_id = ${boardId}::uuid and channel = 'eng'
            order by random() limit ${s.secretMembers}::int) m`);
    await db.exec(sql`
      insert into channel_members (channel, board_id, principal, added_by, added_at)
      select 'all-hands', ${member(sql`'user:lt-' || lpad(g::text, 4, '0')`)}
      from generate_series(1, ${Math.min(s.allHandsMembers, s.people)}::int) g`);
    await recountMembers(db, boardId);
    await db.exec(sql`
      update lt_chan c set authors = m.authors
      from (select channel, array_agg(substr(principal, 6) order by principal) as authors
            from channel_members where board_id = ${boardId}::uuid group by channel) m
      where m.channel = c.path`);
    await db.exec(sql`
      update lt_chan set authors = (select authors from lt_chan where path = 'eng')
      where path in ('eng/db', 'eng/api')`);
  });

  // 4. Messages, planned in lt_msg: numbered by time, then written in chunks.
  const vocab = vocabulary();
  const counts = await step(phase, "messages: plan", async (db) => {
    await db.exec(sql`select setseed(0.4)`);
    await createFunctions(db);
    await db.exec(sql`
      create temp table lt_msg (
        k bigint primary key,
        kind text not null,
        channel text not null,
        re_k bigint,
        at bigint not null,
        author text,
        bot text,
        title text,
        text text not null,
        mention text,
        n bigint
      )`);
    const { count: channelCount } = await db.one<{ count: number }>(
      sql`select count(*)::int as count from lt_chan where i > 0`,
    );
    let k = 0;
    // Thread roots in channels picked with a skew: a few channels are busy, most are quiet.
    await db.exec(sql`
      with r as materialized (
        select g, 1 + floor(power(random(), 3) * ${channelCount}::int)::int as ci, random() as u
        from generate_series(1, ${s.threadRoots}::int) g
      )
      insert into lt_msg (k, kind, channel, at, title, text)
      select r.g, 'root', c.path, ${now}::bigint - 1 - floor(r.u * ${SPAN}::float8)::bigint,
        pg_temp.lt_title(${vocab}::text[]), pg_temp.lt_text(${vocab}::text[])
      from r join lt_chan c on c.i = r.ci`);
    k += s.threadRoots;
    // Replies, more to some threads than others (the busiest gets a few hundred at full size),
    // mostly soon after the root.
    await db.exec(sql`
      with r as materialized (
        select g, 1 + floor(power(random(), 1.6) * ${s.threadRoots}::int)::int as ri, random() as u
        from generate_series(1, ${s.threadReplies}::int) g
      )
      insert into lt_msg (k, kind, channel, re_k, at, text)
      select ${k}::bigint + r.g, 'reply', p.channel, p.k,
        p.at + floor(power(r.u, 3) * (${now}::bigint - p.at))::bigint,
        pg_temp.lt_text(${vocab}::text[])
      from r join lt_msg p on p.k = r.ri`);
    k += s.threadReplies;
    // The long thread: started 30 days ago, replies spread evenly since.
    const longK = k + 1;
    const longAt = now - 30 * DAY;
    await db.exec(sql`
      insert into lt_msg (k, kind, channel, at, author, title, text)
      values (${longK}::bigint, 'long', ${LONG_CHANNEL}, ${longAt}::bigint, 'lt-0001',
        ${LONG_TITLE}, pg_temp.lt_text(${vocab}::text[]))`);
    await db.exec(sql`
      insert into lt_msg (k, kind, channel, re_k, at, text)
      select ${longK}::bigint + g, 'long-reply', ${LONG_CHANNEL}, ${longK}::bigint,
        ${longAt}::bigint + (g * ${Math.floor((30 * DAY - 3_600_000) / s.longReplies)}::bigint),
        pg_temp.lt_text(${vocab}::text[])
      from generate_series(1, ${s.longReplies}::int) g`);
    k = longK + s.longReplies;
    // The needle: strong hits (5 times in title and text) in private channels nobody checking
    // is in, and weak readable ones (once in the text).
    const strong = Array.from({ length: 5 }, () => NEEDLE).join(" ");
    await db.exec(sql`
      insert into lt_msg (k, kind, channel, at, title, text)
      select ${k}::bigint + row_number() over (order by c.i, g), 'needle', c.path,
        ${now}::bigint - 1 - floor(random() * ${SPAN}::float8)::bigint,
        pg_temp.lt_words(${vocab}::text[], 2, 5) || ' ' || ${strong}::text,
        pg_temp.lt_text(${vocab}::text[]) || ' ' || ${strong}::text
      from lt_chan c, generate_series(1, ${NEEDLE_PER_CHANNEL}::int) g where c.needle`);
    k += s.needleChannels * NEEDLE_PER_CHANNEL;
    for (const { channel, count } of NEEDLE_READABLE) {
      await db.exec(sql`
        insert into lt_msg (k, kind, channel, at, title, text)
        select ${k}::bigint + g, 'needle', ${channel},
          ${now}::bigint - 1 - floor(random() * ${SPAN}::float8)::bigint,
          pg_temp.lt_title(${vocab}::text[]),
          pg_temp.lt_text(${vocab}::text[]) || ' ' || ${NEEDLE}::text
        from generate_series(1, ${count}::int) g`);
      k += count;
    }
    // Task roots in ~tasks, and their chats.
    const tasks = taskCount(s);
    const taskK = k;
    await db.exec(sql`
      insert into lt_msg (k, kind, channel, at, title, text)
      select ${taskK}::bigint + g, 'task', '~tasks',
        ${now}::bigint - 1 - floor(random() * ${SPAN}::float8)::bigint,
        pg_temp.lt_title(${vocab}::text[]), pg_temp.lt_text(${vocab}::text[])
      from generate_series(1, ${tasks}::int) g`);
    k += tasks;
    await db.exec(sql`
      with r as materialized (
        select g, ${taskK}::bigint + 1 + floor(random() * ${tasks}::int)::bigint as rk, random() as u
        from generate_series(1, ${s.taskReplies}::int) g
      )
      insert into lt_msg (k, kind, channel, re_k, at, text)
      select ${k}::bigint + r.g, 'task-reply', '~tasks', p.k,
        p.at + floor(power(r.u, 2) * (${now}::bigint - p.at))::bigint,
        pg_temp.lt_text(${vocab}::text[])
      from r join lt_msg p on p.k = r.rk`);
    // Authors: members in members-only channels, anyone (or an agent) elsewhere.
    await db.exec(sql`
      update lt_msg m set (author, bot) = (
        select a[1], a[2]
        from (select pg_temp.lt_author(c.authors, ${s.people}::int, ${s.agents}::int) as a) x
      )
      from lt_chan c where c.path = m.channel and m.author is null`);
    // About 5 % of messages outside private channels mention a load-test person.
    await db.exec(sql`
      update lt_msg set mention = 'lt-' || lpad((1 + floor(random() * ${s.people}::int))::int::text, 4, '0')
      where random() < 0.05 and channel in (select path from lt_chan where not guarded)`);
    await db.exec(sql`
      update lt_msg set text = text || ' @[user:' || mention || ']' where mention is not null`);
    // Message numbers follow time.
    await db.exec(sql`
      update lt_msg m set n = x.n
      from (select k, row_number() over (order by at, k) as n from lt_msg) x where x.k = m.k`);
    await db.exec(sql`create index lt_msg_n on lt_msg (n)`);
    await db.exec(sql`create index lt_msg_re on lt_msg (re_k)`);
    // Autovacuum never analyzes temporary tables: without statistics the joins below plan badly.
    await db.exec(sql`analyze lt_msg, lt_chan`);
    return await db.one<{ maxN: number; tasks: number }>(
      sql`select max(n) as max_n, count(*) filter (where kind = 'task')::int as tasks from lt_msg`,
    );
  });

  // 5a. The task plan: states by slot in a fixed shuffle, so every list mixes old and new.
  // The newest task is the one ltbot-01 may take; every other ready task is owned by someone
  // else, so it may not, and none is assigned to it.
  await step(phase, "tasks: plan", async (db) => {
    await db.exec(sql`select setseed(0.5)`);
    await db.exec(sql`
      create temp table lt_task (
        k bigint primary key,
        n bigint not null,
        created_at bigint not null,
        slot bigint not null default 0,
        role text,
        state text,
        owner text,
        assignee text,
        need_n bigint,
        updated_at bigint
      )`);
    await db.exec(sql`
      insert into lt_task (k, n, created_at) select k, n, at from lt_msg where kind = 'task'`);
    await db.exec(sql`
      update lt_task t set slot = x.slot
      from (select k, row_number() over (order by md5(n::text), n) as slot from lt_task
            where n < (select max(n) from lt_task)) x
      where x.k = t.k`);
    const ends: number[] = [];
    let total = 0;
    for (const size of [
      s.completed,
      s.canceled,
      s.failed,
      s.blocked,
      s.waitingOnMany,
      s.waitingOther,
      s.readyUntakable,
    ]) {
      total += size;
      ends.push(total);
    }
    const [c1, c2, c3, c4, c5, c6, c7] = ends as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    await db.exec(sql`
      update lt_task set role = case
        when slot = 0 then 'takable'
        when slot <= ${c1}::int then 'completed'
        when slot <= ${c2}::int then 'canceled'
        when slot <= ${c3}::int then 'failed'
        when slot <= ${c4}::int then 'blocked'
        when slot <= ${c5}::int then 'waiting-on-many'
        when slot <= ${c6}::int then 'waiting'
        when slot <= ${c7}::int then 'untakable'
        when slot = ${c7 + 1}::int then 'many-need'
        else 'ready' end`);
    // About 30 % of open tasks are assigned to an agent of their owner (never ltbot-01).
    const agentHandle = (width: number) =>
      sql`lpad((2 + slot % ${s.agents - 1}::int)::text, ${width}::int, '0')`;
    await db.exec(sql`
      update lt_task set
        state = case
          when role in ('completed', 'canceled', 'failed', 'blocked') then role
          when role in ('waiting-on-many', 'waiting') then 'waiting'
          else 'ready' end,
        owner = case
          when role = 'takable' then ${TAKER.principal}
          when role = 'many-need' then 'user:lt-0003'
          when role in ('blocked', 'waiting-on-many', 'waiting', 'ready') and slot % 10 < 3
            then 'user:lt-' || ${agentHandle(4)}
          when role = 'untakable' then 'user:lt-' || ${agentHandle(4)}
          when role in ('completed', 'canceled', 'failed')
            then 'user:lt-' || lpad((1 + slot % ${s.people}::int)::text, 4, '0')
          else 'user:lt-' || lpad((${s.agents + 1}::int + slot % ${s.people - s.agents}::int)::text, 4, '0')
          end,
        assignee = case
          when role in ('blocked', 'waiting-on-many', 'waiting', 'ready') and slot % 10 < 3
            then 'user:lt-' || ${agentHandle(4)} || '+ltbot-' || ${agentHandle(2)}
          end,
        updated_at = case
          when role in ('completed', 'canceled', 'failed', 'blocked')
            then greatest(created_at, ${now}::bigint - 1 - floor(random() * ${90 * DAY}::float8)::bigint)
          else created_at end`);
    await db.exec(sql`
      update lt_task set need_n = (select n from lt_task where role = 'many-need')
      where role = 'waiting-on-many'`);
    await db.exec(sql`
      update lt_task set need_n = (select n from lt_task where role = 'ready' order by slot limit 1)
      where role = 'waiting'`);
    // A task's root is written by its owner.
    await db.exec(sql`
      update lt_msg m set author = substr(t.owner, 6), bot = null,
        title = case t.role when 'many-need' then ${MANY_NEED_TITLE}
          when 'takable' then ${TAKABLE_TITLE} else m.title end
      from lt_task t where t.k = m.k`);
    // Root counters: reply count, newest reply and up to 5 reply authors, newest first.
    await db.exec(sql`
      create temp table lt_stats as
      select re_k as k, count(*)::int as reply_count, max(n) as last_reply_n, max(at) as last_at
      from lt_msg where re_k is not null group by re_k`);
    await db.exec(sql`alter table lt_stats add primary key (k)`);
    await db.exec(sql`
      create temp table lt_actors as
      select re_k as k, jsonb_agg(actor order by last desc) as actors
      from (
        select re_k, actor, last, row_number() over (partition by re_k order by last desc) as rank
        from (
          select re_k, 'user:' || author || coalesce('+' || bot, '') as actor, max(n) as last
          from lt_msg where re_k is not null group by re_k, 2
        ) a
      ) b
      where rank <= 5 group by re_k`);
    await db.exec(sql`alter table lt_actors add primary key (k)`);
    await db.exec(sql`analyze lt_task, lt_stats, lt_actors`);
  });

  // 4b. Messages and their message.posted events (seq = n), in chunks.
  for (let lo = 1; lo <= counts.maxN; lo += CHUNK) {
    const hi = Math.min(counts.maxN, lo + CHUNK - 1);
    await step(phase, `messages ${lo}-${hi}`, async (db) => {
      await db.exec(sql`
        insert into messages (board_id, n, channel, re, reply_to, title, text, author, labels,
          reactions, mentions, created_at, edited_at, deleted, deleted_by, revision, version,
          reply_count, last_reply_n, last_post_n, last_activity_at, is_task, reply_actors,
          client_key)
        select ${boardId}::uuid, m.n, m.channel, r.n, null, m.title, m.text,
          jsonb_build_object('actor', 'user:' || m.author || coalesce('+' || m.bot, ''),
            'principal', 'user:' || m.author, 'profile', m.bot),
          '[]'::jsonb, '[]'::jsonb,
          case when m.mention is null then '[]'::jsonb
            else jsonb_build_array('user:' || m.mention) end,
          m.at, null, false, null, 1, m.n, coalesce(st.reply_count, 0), st.last_reply_n,
          coalesce(st.last_reply_n, m.n), coalesce(st.last_at, m.at), m.kind = 'task',
          a.actors, null
        from lt_msg m
        left join lt_msg r on r.k = m.re_k
        left join lt_stats st on st.k = m.k
        left join lt_actors a on a.k = m.k
        where m.n between ${lo}::bigint and ${hi}::bigint`);
      await db.exec(sql`
        insert into events (board_id, seq, type, at, by, subject, channel, payload, cause)
        select ${boardId}::uuid, m.n, 'message.posted', m.at,
          jsonb_build_object('actor', 'user:' || m.author || coalesce('+' || m.bot, ''),
            'principal', 'user:' || m.author, 'profile', m.bot),
          m.n, m.channel, jsonb_build_object('re', r.n::text, 'replyTo', null), null
        from lt_msg m left join lt_msg r on r.k = m.re_k
        where m.n between ${lo}::bigint and ${hi}::bigint`);
    });
  }

  // 5b. Tasks, their needs and events: task.created, then each finished, blocked or ready
  // task's last event, numbered after every message.
  await step(phase, "tasks", async (db) => {
    await db.exec(sql`
      insert into tasks (board_id, n, channel, state, owner, created_by, assignee,
        assignee_principal, needs, epoch, claim, hold, result, reason, created_at, updated_at)
      select ${boardId}::uuid, n, '~tasks', state, owner, owner, assignee,
        split_part(assignee, '+', 1),
        case when need_n is null then '[]'::jsonb else jsonb_build_array(need_n) end,
        case when state in ('completed', 'failed') then 1 else 0 end, null,
        case when state = 'blocked' then jsonb_build_object('kind', 'question',
          'reason', 'Which environment should this run in?', 'by', owner, 'at', updated_at) end,
        case when state = 'completed' then 'Done. The change is merged.' end,
        case state when 'failed' then 'The build failed.' when 'canceled' then 'No longer needed.' end,
        created_at, updated_at
      from lt_task`);
    await db.exec(sql`
      insert into task_needs (board_id, task, need)
      select ${boardId}::uuid, n, need_n from lt_task where need_n is not null`);
    const by = sql`jsonb_build_object('actor', owner, 'principal', owner, 'profile', null)`;
    await db.exec(sql`
      insert into events (board_id, seq, type, at, by, subject, channel, payload, cause)
      select ${boardId}::uuid, ${counts.maxN}::bigint + row_number() over (order by e.at, e.n, e.ord),
        e.type, e.at, e.by, e.n, '~tasks', e.payload, e.cause
      from (
        select n, 0 as ord, 'task.created' as type, created_at as at, ${by} as by,
          jsonb_build_object('needs', case when need_n is null then '[]'::jsonb
            else jsonb_build_array(need_n::text) end, 'for', assignee) as payload,
          null as cause
        from lt_task
        union all
        select n, 1, 'task.' || state, updated_at,
          case when state = 'ready' then null else ${by} end,
          case state
            when 'completed' then jsonb_build_object('epoch', 1, 'result', 'Done. The change is merged.')
            when 'failed' then jsonb_build_object('epoch', 1, 'reason', 'The build failed.')
            when 'canceled' then jsonb_build_object('reason', 'No longer needed.')
            when 'blocked' then jsonb_build_object('kind', 'question',
              'reason', 'Which environment should this run in?')
            else '{}'::jsonb end,
          case when state = 'ready' then 'created' end
        from lt_task where state <> 'waiting'
      ) e`);
    // A task root's version is the seq of its newest event.
    await db.exec(sql`
      update messages m set version = e.seq
      from (select subject, max(seq) as seq from events
            where board_id = ${boardId}::uuid and seq > ${counts.maxN}::bigint group by subject) e
      where m.board_id = ${boardId}::uuid and m.n = e.subject`);
  });

  // 6. Mentions and channel counters.
  await step(phase, "mentions and counters", async (db) => {
    await db.exec(sql`
      insert into mentions (board_id, n, root, actor, principal, by, at, channel)
      select ${boardId}::uuid, m.n, coalesce(r.n, m.n), 'user:' || m.mention, 'user:' || m.mention,
        'user:' || m.author || coalesce('+' || m.bot, ''), m.at, m.channel
      from lt_msg m left join lt_msg r on r.k = m.re_k where m.mention is not null`);
    await db.exec(sql`
      update channels c set thread_count = x.roots, last_activity_at = greatest(c.last_activity_at, x.last)
      from (select channel, count(*) filter (where re is null)::int as roots, max(created_at) as last
            from messages where board_id = ${boardId}::uuid group by channel) x
      where c.board_id = ${boardId}::uuid and c.path = x.channel`);
  });

  // 7. Viewers: real people given state on this board only.
  for (const [i, person] of viewers.entries()) {
    await step(phase, `viewer ${i + 1}`, async (db) => {
      await applyViewer(db, boardId, person);
    });
  }

  // 8. Counters past every row (a post made during the seed keeps its number above
  // SEEDING_MARK), fresh planner statistics, and no temporary objects left.
  const facts = await step(phase, "finish", async (db) => {
    await db.exec(sql`
      update boards set
        next_message = (select coalesce(max(n), 0) + 1 from messages where board_id = ${boardId}::uuid),
        next_seq = (select coalesce(max(seq), 0) + 1 from events where board_id = ${boardId}::uuid)
      where id = ${boardId}::uuid`);
    await dropTemporary(db);
    await db.exec(sql`analyze messages, tasks, task_needs, events, channels, channel_members,
      mentions, people, actors, tokens, channel_reads, thread_reads`);
    return (await loadFacts(db))!;
  });
  return { facts, tokens, sizes: s };
}

/** Sets each members-only channel's member_count from its rows. */
async function recountMembers(db: Db, boardId: string): Promise<void> {
  await db.exec(sql`
    update channels c set member_count = (
      select count(*)::int from channel_members m
      where m.board_id = c.board_id and m.channel = c.path)
    where c.board_id = ${boardId}::uuid and c.member_count is not null`);
}

// ---------- viewers ----------

/**
 * Gives a real person (the dev admin, the QA account) the state the browser checks need, on this
 * board only: membership in one private channel in ten (viewerPrivateCount: 300 of 3,000), spread
 * over the p-* channels that hold no needle; a read mark that leaves the long thread's last replies
 * unread; read marks on many channels; and mention threads.
 */
async function applyViewer(db: Db, boardId: string, person: Person): Promise<void> {
  const principal = `user:${person.handle}`;
  const now = Date.now();
  const s = await viewerPlan(db, boardId);
  // viewerPrivate p-* channels that hold no needle, spread evenly over them.
  await db.exec(sql`
    with c as (
      select path, row_number() over (order by path) as rn, count(*) over () as total
      from channels
      where board_id = ${boardId}::uuid and visibility = 'private' and path ~ '^p-[0-9]+$'
        and topic is distinct from ${NEEDLE_TOPIC}
    )
    insert into channel_members (board_id, channel, principal, added_by, added_at)
    select ${boardId}::uuid, path, ${principal}, 'user:lt-0001', ${now}::bigint
    from c where rn % greatest(1, total / ${Math.max(1, s.viewerPrivate)}::int) = 0
    order by path limit ${s.viewerPrivate}::int
    on conflict do nothing`);
  await recountMembers(db, boardId);
  await db.exec(sql`
    insert into thread_reads (board_id, principal, root, read_through_n, updated_at)
    select ${boardId}::uuid, ${principal}, root.n, reply.n, ${now}::bigint
    from messages root
    cross join lateral (
      select n from messages
      where board_id = root.board_id and re = root.n
      order by n desc offset ${s.longUnread}::int limit 1
    ) reply
    where root.board_id = ${boardId}::uuid and root.re is null and root.channel = ${LONG_CHANNEL}
      and root.title = ${LONG_TITLE}
    on conflict do nothing`);
  // Read through the newest thread in most everyone channels; the rest stay unread.
  await db.exec(sql`
    insert into channel_reads (board_id, principal, channel, read_through_n, updated_at)
    select ${boardId}::uuid, ${principal}, m.channel, max(m.n), ${now}::bigint
    from messages m join channels c on c.board_id = m.board_id and c.path = m.channel
    where m.board_id = ${boardId}::uuid and m.re is null and c.member_count is null
      and not starts_with(c.path, 'eng/')
    group by m.channel order by m.channel limit ${s.viewerChannelReads}::int
    on conflict do nothing`);
  // Mention threads: the newest roots in the area channels mention the viewer.
  const actor = principal;
  await db.exec(sql`
    with picked as (
      select id, n, author, created_at, channel from messages
      where board_id = ${boardId}::uuid and re is null and starts_with(channel, 'area-')
        and title is distinct from ${LONG_TITLE}
      order by n desc limit ${s.viewerMentions}::int
    ), changed as (
      update messages m set text = m.text || ' @[' || ${actor}::text || ']',
        mentions = m.mentions || jsonb_build_array(${actor}::text)
      from picked p where m.id = p.id
      returning m.n
    )
    insert into mentions (board_id, n, root, actor, principal, by, at, channel)
    select ${boardId}::uuid, p.n, p.n, ${actor}, ${principal}, p.author ->> 'actor', p.created_at,
      p.channel
    from picked p`);
}

/** Removes a viewer's state on the board, then gives it again. */
export async function resetViewer(phase: Phase, email: string): Promise<{ handle: string }> {
  return await step(phase, "viewer", async (db) => {
    const board = await loadBoardRow(db);
    if (!board) throw new Error(`There is no board ${LOAD_BOARD}.`);
    const person = await db.maybe<Person>(
      sql`select * from people where email = ${email.trim().toLowerCase()}`,
    );
    if (!person || person.loadBoardId !== null) {
      throw new Error("The viewer is not a person on this deployment.");
    }
    const principal = `user:${person.handle}`;
    for (const table of ["channel_members", "thread_reads", "channel_reads", "mentions"]) {
      await db.exec(
        sql`delete from ${sql.ident(table)} where board_id = ${board.id}::uuid and principal = ${principal}`,
      );
    }
    await db.exec(sql`
      update messages set text = replace(text, ' @[' || ${principal}::text || ']', ''),
        mentions = mentions - ${principal}::text
      where board_id = ${board.id}::uuid and mentions @> jsonb_build_array(${principal}::text)`);
    await applyViewer(db, board.id, person);
    return { handle: person.handle };
  });
}

/** How much viewer state, from the board's rows, so a reset gives the same state again. */
/** How many private channels a viewer is in: one in ten of the board's, so 300 of 3,000. */
export function viewerPrivateCount(privateChannels: number): number {
  return Math.round(privateChannels / 10);
}

export async function viewerPlan(db: Db, boardId: string) {
  const row = await db.one<{ replies: number | null; channels: number; privates: number }>(sql`
    select (select reply_count from messages where board_id = ${boardId}::uuid and re is null
              and channel = ${LONG_CHANNEL} and title = ${LONG_TITLE}) as replies,
           (select count(*)::int from channels where board_id = ${boardId}::uuid
              and member_count is null and not starts_with(path, 'eng/')) as channels,
           (select count(*)::int from channels where board_id = ${boardId}::uuid
              and visibility = 'private') as privates`);
  return {
    /** Private channels the viewer is in: 300 of 3,000 (viewerPrivateCount). */
    viewerPrivate: viewerPrivateCount(row.privates),
    /** Replies of the long thread after the read mark: 300 of 5,000. */
    longUnread: Math.max(2, Math.round((row.replies ?? 0) * 0.06)),
    /** Three in four everyone channels are read through their newest thread. */
    viewerChannelReads: Math.round(row.channels * 0.75),
    /** Threads that mention the viewer: 100 at full size. */
    viewerMentions: Math.min(100, Math.max(5, Math.round(row.channels / 8))),
  };
}

// ---------- facts ----------

async function loadBoardRow(db: Db): Promise<Board | null> {
  return await db.maybe<Board>(sql`select * from boards where key = ${LOAD_BOARD}`);
}

/** The load-test board's facts, from its rows, or null when there is no such board. */
export async function loadFacts(db: Db): Promise<LoadFacts | null> {
  const board = await loadBoardRow(db);
  if (!board || board.createdBy !== LOAD_CREATED_BY) return null;
  const b = board.id;
  const row = await db.one<{
    privateChannels: number;
    messages: number;
    longN: number | null;
    longReplies: number | null;
    manyN: number | null;
    dependents: number;
    takableN: number | null;
    privateHits: number;
    readableHits: number;
  }>(sql`
    select
      (select count(*)::int from channels where board_id = ${b}::uuid and visibility = 'private') as private_channels,
      (select count(*)::int from messages where board_id = ${b}::uuid) as messages,
      (select n from messages where board_id = ${b}::uuid and re is null and channel = ${LONG_CHANNEL}
         and title = ${LONG_TITLE}) as long_n,
      (select reply_count from messages where board_id = ${b}::uuid and re is null
         and channel = ${LONG_CHANNEL} and title = ${LONG_TITLE}) as long_replies,
      (select n from messages where board_id = ${b}::uuid and is_task and title = ${MANY_NEED_TITLE}) as many_n,
      (select count(*)::int from task_needs where board_id = ${b}::uuid and need = (
         select n from messages where board_id = ${b}::uuid and is_task and title = ${MANY_NEED_TITLE})) as dependents,
      (select n from messages where board_id = ${b}::uuid and is_task and title = ${TAKABLE_TITLE}) as takable_n,
      (select count(*)::int from messages m join channels c on c.board_id = m.board_id and c.path = m.channel
         where m.board_id = ${b}::uuid and c.topic = ${NEEDLE_TOPIC}
           and m.text like ${`%${NEEDLE}%`}) as private_hits,
      (select count(*)::int from messages where board_id = ${b}::uuid
         and channel in ('ci/build', 'area-02') and text like ${`%${NEEDLE}%`}) as readable_hits`);
  const viewers = await db.many<{ handle: string }>(sql`
    select p.handle from thread_reads r join people p on 'user:' || p.handle = r.principal
    where r.board_id = ${b}::uuid and r.root = ${row.longN ?? -1}::bigint and p.load_board_id is null
    order by p.handle`);
  return {
    board: board.name,
    boardId: b,
    privateChannels: row.privateChannels,
    messages: row.messages,
    longThread: { n: row.longN ?? 0, channel: LONG_CHANNEL, replies: row.longReplies ?? 0 },
    manyNeed: { n: row.manyN ?? 0, dependents: row.dependents },
    takable: { n: row.takableN ?? 0, actor: `${TAKER.principal}+${TAKER.profile}` },
    needle: { word: NEEDLE, privateHits: row.privateHits, readableHits: row.readableHits },
    viewers: viewers.map((v) => v.handle),
  };
}

// ---------- remove ----------

/** Files whose objects one "remove: files" step removes. */
const FILES_CHUNK = 1000;

/**
 * Removes the load-test board, its people (with their auth users, tokens, actors, memberships,
 * read marks and mentions on any board) and every row of the board. Its files' S3 objects go
 * first, through `files` (the runtime's file store by default); when the board has files and
 * there is no store, or S3 refuses, it stops with an error rather than drop rows whose objects
 * stay. Refuses a board named `load` that the seed did not make. Returns false when there is no
 * board to remove.
 */
export async function removeLoadBoard(
  phase: Phase,
  files?: () => FileStore | null,
): Promise<{ removed: boolean }> {
  const board = await step(phase, "remove: check", async (db) => {
    const found = await loadBoardRow(db);
    if (found && found.createdBy !== LOAD_CREATED_BY) {
      throw new Error(
        `The board ${LOAD_BOARD} was not made by the load-test seed (created by ${found.createdBy}). Remove refuses it.`,
      );
    }
    if (!found) return null;
    // The few rows numbered from SEEDING_MARK (posts made while a seed ran) go at once, so the
    // chunks below cover only the seeded numbers.
    await db.exec(sql`
      delete from messages where board_id = ${found.id}::uuid and n >= ${SEEDING_MARK}::bigint`);
    await db.exec(sql`
      delete from events where board_id = ${found.id}::uuid and seq >= ${SEEDING_MARK}::bigint`);
    // From the rows, not the board's counters: a seed that stopped early never set them.
    const ends = await db.one<{ messages: number; events: number }>(sql`
      select (select coalesce(max(n), 0) + 1 from messages where board_id = ${found.id}::uuid) as messages,
             (select coalesce(max(seq), 0) + 1 from events where board_id = ${found.id}::uuid) as events`);
    return { id: found.id, ends };
  });
  if (!board) return { removed: false };
  const b = board.id;
  // Messages and events are most of the rows: delete them in chunks of numbers.
  for (const [table, column, end] of [
    ["messages", "n", board.ends.messages],
    ["events", "seq", board.ends.events],
  ] as const) {
    for (let lo = 1; lo < end; lo += CHUNK) {
      await step(phase, `remove: ${table} ${lo}-${lo + CHUNK - 1}`, async (db) => {
        await db.exec(sql`
          delete from ${sql.ident(table)}
          where board_id = ${b}::uuid and ${sql.ident(column)} >= ${lo}::bigint
            and ${sql.ident(column)} < ${lo + CHUNK}::bigint`);
      });
    }
  }
  await step(phase, "remove: people", async (db) => {
    const principals = sql`(select 'user:' || handle from people where load_board_id = ${b}::uuid)`;
    for (const table of [
      "tokens",
      "actors",
      "channel_members",
      "thread_reads",
      "channel_reads",
      "mentions",
    ]) {
      await db.exec(sql`delete from ${sql.ident(table)} where principal in ${principals}`);
    }
    await db.exec(sql`
      delete from idempotency where split_part(actor, '+', 1) in ${principals}`);
    await db.exec(sql`
      with gone as (delete from people where load_board_id = ${b}::uuid returning auth_user_id)
      delete from auth_user where id in (select auth_user_id from gone)`);
  });
  for (let done = false; !done;) {
    done = await step(phase, "remove: files", async (db) => {
      const rows = await db.many<Pick<FileRow, "id" | "boardId" | "key">>(sql`
        select id, board_id, key from files
        where board_id = ${b}::uuid and purged_at is null
        order by id limit ${FILES_CHUNK}`);
      if (rows.length === 0) return true;
      const store = (files ?? (() => getRuntime().files))();
      if (!store) {
        throw new Error(
          "The board has files, but this server has no file store (AWS_ROLE_ARN, FILES_BUCKET, FILES_REGION). Remove stops so their objects are not left behind.",
        );
      }
      await store.remove(rows.flatMap(objectKeysOf));
      const now = Date.now();
      await db.exec(sql`
        update files set state = 'deleted', deleted_at = coalesce(deleted_at, ${now}::bigint),
          purged_at = ${now}::bigint
        where id = any(${rows.map((r) => r.id)}::text[])`);
      return rows.length < FILES_CHUNK;
    });
  }
  await step(phase, "remove: board", async (db) => {
    await db.exec(sql`delete from boards where id = ${b}::uuid`);
  });
  return { removed: true };
}
