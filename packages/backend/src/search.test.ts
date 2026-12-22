// Search that matches every word (lib/search.ts): the language, ranking, paging with next, the
// index, and the HTTP route. Access in search is tested in access.test.ts.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import type { Board } from "./db/rows";
import { type Db, sql, type SqlQuery } from "./db/sql";
import { handleBoardApi } from "./http";
import { withAccess, personCaller } from "./lib/caller";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { SEARCH_COUNT_CAP, searchMessages } from "./lib/search";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";
import type { Person } from "./db/rows";

const board = "main";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + 24 * 60 * 60 * 1000);
});
afterEach(() => {
  vi.useRealTimers();
});

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof BoardError) return (error.data as { code: string }).code;
    throw error;
  }
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  await toan.mutation(api.board.createChannel, { board, path: "general" });
  await toan.mutation(api.board.createChannel, { board, path: "ops" });
  return { t, toan, ana };
}

/** Starts a thread and returns its root's id. */
async function thread(
  who: Awaited<ReturnType<typeof setup>>["toan"],
  text: string,
  opts: { title?: string; channel?: string } = {},
): Promise<string> {
  const { message } = await who.mutation(api.board.post, {
    board,
    channel: opts.channel ?? "general",
    ...(opts.title ? { title: opts.title } : {}),
    text,
  });
  return message.id;
}

/** Runs searchMessages as ana, inside one read. */
async function asAna(t: Test, input: Parameters<typeof searchMessages>[3]) {
  return await t.run(async (db) => {
    const b = await db.one<Board>(sql`select * from boards where key = 'main'`);
    const ana = await db.one<Person>(sql`select * from people where handle = 'ana'`);
    const caller = await withAccess(db, b, personCaller(ana, null));
    return await searchMessages(db, b, caller, input);
  });
}

const ids = (hits: Array<{ id: string }>) => hits.map((h) => h.id);

test("every word must match, in the title or the text", async () => {
  const { toan, ana } = await setup();
  const both = await thread(toan, "e2e deploy failed on staging");
  await thread(toan, "e2e deploy finished");
  await thread(toan, "failed again");
  const split = await thread(toan, "It failed twice", { title: "Deploy notes" });
  const q = (text: string) => ana.query(api.board.search, { board, q: text });
  expect(ids(await q("deploy failed")).toSorted()).toEqual([both, split].toSorted());
  // A phrase keeps its words together and in order.
  expect(ids(await q('"deploy failed"'))).toEqual([both]);
  expect(ids(await q('"failed deploy"'))).toEqual([]);
  // An exclusion removes a hit.
  expect(ids(await q("deploy failed -staging"))).toEqual([split]);
  // A prefix needs its star.
  expect(ids(await q("deplo"))).toEqual([]);
  expect((await q("deplo*")).length).toBe(3);
  // Only exclusions, or nothing to match, finds nothing.
  expect(await q("-deploy")).toEqual([]);
});

test("a word Postgres cannot index finds nothing, rather than being dropped", async () => {
  const { toan, ana } = await setup();
  await thread(toan, "orbit one");
  await thread(toan, "orbit two");
  await thread(toan, "something else");
  const q = (text: string) => ana.query(api.board.search, { board, q: text });
  expect((await q("orbit")).length).toBe(2);
  // Superscripts, fractions and circled numbers make no word in to_tsquery('simple'). Without the
  // check, "⁰ -zzz" would be a pure exclusion that reads every message on the board.
  for (const text of ["⁰ -zzz", "¹ -orbit", "orbit ¹", "½", "① foo", '"orbit ²"', "²*"]) {
    expect(await q(text), text).toEqual([]);
  }
});

test("a reply matches on its own text, and a deleted message never matches", async () => {
  const { toan, ana } = await setup();
  const root = await thread(toan, "Kubernetes rollout plan");
  const { message: reply } = await ana.mutation(api.board.post, {
    board,
    re: root,
    text: "kubernetes upgrade done",
  });
  const gone = await thread(toan, "kubernetes upgrade scratch");
  await toan.mutation(api.board.remove, { board, id: gone });
  const found = await ana.query(api.board.search, { board, q: "kubernetes upgrade" });
  expect(found).toEqual([
    expect.objectContaining({ id: reply.id, root, rootTitle: "Kubernetes rollout plan" }),
  ]);
});

test("each matching reply is a hit of its own, so one reply in a thread can be found", async () => {
  const { toan, ana } = await setup();
  const root = await thread(toan, "Filler thread");
  const replies: string[] = [];
  for (let i = 1; i <= 6; i++) {
    const { message } = await ana.mutation(api.board.post, {
      board,
      re: root,
      text: `filler ${i}\n\nsecond line ${i}`,
    });
    replies.push(message.id);
  }
  const q = (text: string) => ana.query(api.board.search, { board, q: text });
  // Every match: the opening post first (its title matches), then the replies, newest first
  // among equal ranks, each naming its thread.
  const all = await q("filler*");
  expect(ids(all)).toEqual([root, ...replies.toReversed()]);
  expect(all.every((hit) => hit.root === root && hit.rootTitle === "Filler thread")).toBe(true);
  // A word that only one reply has finds that reply alone (the web app sends a one-digit last
  // word whole: features/search/queries.ts).
  expect(ids(await q("filler 2"))).toEqual([replies[1]]);
  expect(ids(await q("second line 2"))).toEqual([replies[1]]);
});

test("a title match outranks a match in the text", async () => {
  const { toan, ana } = await setup();
  // A root's title defaults to its first line, so this one names its own.
  const inText = await thread(toan, "the zephyr build is green", { title: "Status" });
  const inTitle = await thread(toan, "Details follow in the replies, with logs attached.", {
    title: "Zephyr build",
  });
  const found = await ana.query(api.board.search, { board, q: "zephyr" });
  expect(ids(found)).toEqual([inTitle, inText]);
});

test("next pages exactly across equal ranks, with no repeats or gaps", async () => {
  const { t, toan } = await setup();
  // Seven roots with the same words and lengths rank the same.
  const made: string[] = [];
  for (let i = 0; i < 7; i++) made.push(await thread(toan, `quokka report ${i}`));
  const better = await thread(toan, "quokka", { title: "Quokka" });
  const seen: string[] = [];
  let next: string | undefined;
  for (let page = 0; page < 10; page++) {
    const found = await asAna(t, { q: "quokka", limit: 2, ...(next ? { next } : {}) });
    expect(found.results.length).toBeLessThanOrEqual(2);
    seen.push(...ids(found.results));
    if (found.next === null) break;
    next = found.next;
  }
  // The best match first, then equal ranks newest first.
  expect(seen).toEqual([better, ...made.toReversed()]);
  // A last page that ends exactly at the limit says so with next: null.
  const all = await asAna(t, { q: "quokka", limit: 8 });
  expect(all.results).toHaveLength(8);
  expect(all.next).toBeNull();
});

test("searchWithTotal counts every hit the reader may see, past the page's limit", async () => {
  const { toan, ana } = await setup();
  for (let i = 0; i < 5; i++) await thread(toan, `wombat note ${i}`);
  await toan.mutation(api.board.createChannel, { board, path: "hidden", visibility: "private" });
  await thread(toan, "wombat secret", { channel: "hidden" });
  const page = await ana.query(api.board.searchWithTotal, { board, q: "wombat", limit: 2 });
  expect(page.results).toHaveLength(2);
  expect(page.total).toBe(5);
  // Toan, who is in the private channel, counts its hit too.
  expect((await toan.query(api.board.searchWithTotal, { board, q: "wombat" })).total).toBe(6);
  expect(await ana.query(api.board.searchWithTotal, { board, q: "   " })).toEqual({
    results: [],
    total: 0,
    totalCapped: false,
  });
  // The plain search and the HTTP API's answer keep their shapes, with no total.
  expect(await ana.query(api.board.search, { board, q: "wombat", limit: 2 })).toHaveLength(2);
});

test("the count runs from the cursor on, and stops past SEARCH_COUNT_CAP", async () => {
  const { t, toan } = await setup();
  for (let i = 0; i < 5; i++) await thread(toan, `wombat note ${i}`);
  const first = await asAna(t, { q: "wombat", limit: 2, count: true });
  expect(first).toMatchObject({ total: 5, totalCapped: false });
  const second = await asAna(t, { q: "wombat", limit: 2, next: first.next!, count: true });
  expect(second.results).toHaveLength(2);
  expect(second).toMatchObject({ total: 3, totalCapped: false });

  // Copies of one thread's root, written straight to the table: more hits than the count reads.
  const root = Number(await thread(toan, "numbat census"));
  await t.run(async (db) => {
    await db.exec(sql`insert into messages (board_id, n, channel, re, reply_to, title, text, author,
        labels, reactions, mentions, created_at, edited_at, deleted, deleted_by, revision, version,
        reply_count, last_reply_n, last_post_n, last_activity_at, is_task, reply_actors)
      select board_id, n + 100000 + g, channel, re, reply_to, title, text, author, labels,
        reactions, mentions, created_at, edited_at, deleted, deleted_by, revision, version,
        reply_count, last_reply_n, n + 100000 + g, last_activity_at, is_task, reply_actors
      from messages, generate_series(1, ${SEARCH_COUNT_CAP + 4}) as g
      where n = ${root}`);
  });
  const many = await asAna(t, { q: "numbat", count: true });
  expect(many.results).toHaveLength(20);
  expect(many).toMatchObject({ total: SEARCH_COUNT_CAP, totalCapped: true });
});

test("open work comes first: a done or canceled task never pushes an open match off a page", async () => {
  const { t, toan } = await setup();
  // The open task is the oldest and the weakest match, in its description only: the closed ones
  // match in their title too, and are newer.
  const open = (
    await toan.mutation(api.board.createTask, {
      board,
      title: "Count the animals",
      description: "a pangolin",
    })
  ).task.id;
  const closed: string[] = [];
  for (const status of ["canceled", "done", "canceled"]) {
    const { id } = (
      await toan.mutation(api.board.createTask, {
        board,
        title: `pangolin ${status}`,
        description: "pangolin pangolin",
      })
    ).task;
    await toan.mutation(api.board.updateTask, { board, id, status });
    closed.push(id);
  }
  // A reply in a closed task counts as closed work too; a thread is open.
  const { message: reply } = await toan.mutation(api.board.post, {
    board,
    re: closed[0]!,
    text: "pangolin",
  });
  const plain = await thread(toan, "pangolin");
  const first = await asAna(t, { q: "pangolin", limit: 2 });
  expect(ids(first.results).toSorted()).toEqual([open, plain].toSorted());
  // Paging carries the order on: the closed hits follow, best match first, each once.
  const seen = [...ids(first.results)];
  let next = first.next;
  while (next !== null) {
    const page = await asAna(t, { q: "pangolin", limit: 2, next });
    seen.push(...ids(page.results));
    next = page.next;
  }
  expect(seen.slice(2).toSorted()).toEqual([...closed, reply.id].toSorted());
  expect(new Set(seen).size).toBe(seen.length);
  // One page: open first, then closed.
  const all = await asAna(t, { q: "pangolin", limit: 10 });
  expect(ids(all.results).slice(0, 2).toSorted()).toEqual([open, plain].toSorted());
  expect(ids(all.results).slice(2).toSorted()).toEqual([...closed, reply.id].toSorted());
});

test("channel takes one channel, a subtree or every channel", async () => {
  const { toan, ana } = await setup();
  await toan.mutation(api.board.createChannel, { board, path: "ops/db" });
  const general = await thread(toan, "lantern");
  const ops = await thread(toan, "lantern", { channel: "ops" });
  const opsDb = await thread(toan, "lantern", { channel: "ops/db" });
  const q = async (channel?: string) =>
    ids(
      await ana.query(api.board.search, {
        board,
        q: "lantern",
        ...(channel !== undefined ? { channel } : {}),
      }),
    ).toSorted();
  expect(await q()).toEqual([general, ops, opsDb].toSorted());
  expect(await q("*")).toEqual([general, ops, opsDb].toSorted());
  expect(await q("ops")).toEqual([ops]);
  expect(await q("ops/")).toEqual([ops, opsDb].toSorted());
  expect(await q("other")).toEqual([]);
});

test("bad input fails with invalid_request", async () => {
  const { t, ana } = await setup();
  const q = (args: { q?: string; limit?: number; next?: string; channel?: string }) =>
    codeOf(ana.query(api.board.search, { board, q: "deploy", ...args }));
  expect(await q({ limit: 0 })).toBe("invalid_request");
  expect(await q({ limit: 51 })).toBe("invalid_request");
  expect(await q({ limit: 2.5 })).toBe("invalid_request");
  expect(await q({ q: "x".repeat(201) })).toBe("invalid_request");
  expect(await q({ channel: "Bad Path" })).toBe("invalid_request");
  const forged = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  for (const next of [
    "nope",
    "%%%",
    forged({ r: "1; drop table messages", n: 1 }),
    forged({ r: "0.5", n: -1 }),
    forged({ r: "0.5" }),
    forged(["0.5", 1]),
    forged({ c: true, r: "0.5", n: 1 }),
    // Ranks a real cannot hold: Postgres would fail the cast.
    forged({ r: "1e400", n: 1 }),
    forged({ r: "1e-60", n: 1 }),
    forged({ r: "9".repeat(60), n: 1 }),
    "x".repeat(201),
  ]) {
    expect(await q({ next }), next).toBe("invalid_request");
  }
  // A blank query finds nothing, without an error.
  expect(await asAna(t, { q: "   " })).toEqual({ results: [], next: null });
  expect(await q({ limit: 50 })).toBeNull();
});

test("the query uses the messages_search index", async () => {
  const { t, toan } = await setup();
  await thread(toan, "a rare walrus");
  // Enough other messages on the board, with fresh statistics, that the board's own indexes
  // are no shortcut.
  await t.run(async (db) => {
    const b = await db.one<Board>(sql`select * from boards where key = 'main'`);
    const first = b.nextMessage;
    const by = sql.json({ actor: "user:toan", principal: "user:toan", profile: null });
    await db.exec(
      sql`insert into messages (board_id, n, channel, re, reply_to, title, text, author, labels,
            reactions, mentions, created_at, edited_at, deleted, deleted_by, revision, version,
            reply_count, last_reply_n, last_post_n, last_activity_at, is_task, reply_actors,
            client_key)
          select ${b.id}::uuid, ${first}::bigint + g, 'general', null, null, 'filler ' || g,
            'filler message ' || g || ' about other things', ${by}::jsonb, '[]'::jsonb,
            '[]'::jsonb, '[]'::jsonb, ${Date.now()}::bigint, null, false, null, 1, 1, 0, null,
            ${first}::bigint + g, ${Date.now()}::bigint, false, null, null
          from generate_series(0, 1999) g`,
    );
    await db.patch("boards", b.id, { nextMessage: first + 2000 });
  });
  await t.pglite.exec("analyze messages");
  await t.run(async (db) => {
    const b = await db.one<Board>(sql`select * from boards where key = 'main'`);
    const ana = await db.one<Person>(sql`select * from people where handle = 'ana'`);
    const caller = await withAccess(db, b, personCaller(ana, null));
    const queries: SqlQuery[] = [];
    const recording: Db = {
      ...db,
      many: async <T>(q: SqlQuery): Promise<T[]> => {
        queries.push(q);
        return await db.many<T>(q);
      },
    };
    const found = await searchMessages(recording, b, caller, { q: '"rare walrus"' });
    expect(found.results).toHaveLength(1);
    await db.exec(sql`set local enable_seqscan = off`);
    const plan = await db.many<Record<string, string>>(sql`explain ${queries[0]!}`);
    expect(plan.map((row) => Object.values(row).join(" ")).join("\n")).toContain("messages_search");
  });
});

test("GET /search answers { results, next } and honours channel, limit and next", async () => {
  const { t, toan } = await setup();
  const token = "fpt_search-test";
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "test",
      principal: "user:ana",
      hash: sha256Hex(token),
      hint: "test",
      can: null,
      createdBy: "user:ana",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  const a = await thread(toan, "orbit check");
  const b = await thread(toan, "orbit check", { channel: "ops" });
  const c = await thread(toan, "orbit check", { channel: "ops" });
  const get = async (query: string) => {
    const response = await handleBoardApi(
      new Request(`https://factory.test/api/v1/boards/main/search?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const all = await get("q=orbit%20check");
  expect(all.status).toBe(200);
  expect(ids(all.body.results as Array<{ id: string }>).toSorted()).toEqual([a, b, c].toSorted());
  expect(all.body.next).toBeNull();
  expect((all.body.results as Array<{ createdAt: unknown }>)[0]!.createdAt).toMatch(/Z$/);

  const first = await get("q=orbit&channel=ops&limit=1");
  expect(ids(first.body.results as Array<{ id: string }>)).toEqual([c]);
  expect(typeof first.body.next).toBe("string");
  const second = await get(
    `q=orbit&channel=ops&limit=1&next=${encodeURIComponent(first.body.next as string)}`,
  );
  expect(ids(second.body.results as Array<{ id: string }>)).toEqual([b]);
  expect(second.body.next).toBeNull();

  expect(await get("")).toEqual({ status: 200, body: { results: [], next: null } });
  expect((await get("q=orbit&limit=51")).status).toBe(400);
  expect((await get("q=orbit&next=bad")).body).toEqual({
    error: { code: "invalid_request", message: "next is not a value this search returned." },
  });
  const huge = Buffer.from(JSON.stringify({ r: "1e400", n: 1 })).toString("base64url");
  expect((await get(`q=orbit&next=${huge}`)).status).toBe(400);
});
