import sharp from "sharp";
import { afterEach, describe, expect, test, vi } from "vitest";

import { api as fns } from "./api";
import { sql } from "./db/sql";
import { expireUploads } from "./fileJobs";
import { handleBoardApi } from "./http";
import { sha256Hex } from "./lib/hash";
import { serverTiming } from "./lib/timing";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

const TIMING = /^app;dur=\d+(\.\d+)?;desc="([^"]*)"$/;

const fetchApi = (path: string, init?: RequestInit) =>
  handleBoardApi(new Request(`https://factory.test${path}`, init));

async function withToken() {
  const t = await newTest();
  await addBoard(t);
  await addPerson(t, "ada", "owner");
  const token = "fpt_http-test";
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "test",
      principal: "user:ada",
      hash: sha256Hex(token),
      hint: "test",
      can: null,
      createdBy: "user:ada",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

test("a successful answer reports its server time and route", async () => {
  const token = await withToken();
  const response = await fetchApi("/api/v1/boards/main/channels", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  const timing = response.headers.get("Server-Timing") ?? "";
  expect(timing).toMatch(TIMING);
  expect(TIMING.exec(timing)?.[2]).toBe("GET /api/v1/boards/main/channels");
});

test("error answers report their server time too", async () => {
  const token = await withToken();
  const unauthorized = await fetchApi("/api/v1/boards/main/channels", {
    headers: { Authorization: "Bearer fpt_wrong" },
  });
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get("Server-Timing")).toMatch(TIMING);

  const missing = await fetchApi("/api/v1/boards/nope/channels", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(missing.status).toBe(404);
  expect(missing.headers.get("Server-Timing")).toMatch(TIMING);

  const noAuth = await fetchApi("/api/v1/me");
  expect(noAuth.status).toBe(401);
  expect(TIMING.exec(noAuth.headers.get("Server-Timing") ?? "")?.[2]).toBe("GET /api/v1/me");
});

test("the description stays a valid header value", async () => {
  const response = await fetchApi('/api/v1/boards/caf\u00e9/"x"', { method: "PUT" });
  expect(response.status).toBe(404);
  expect(response.headers.get("Server-Timing")).toMatch(TIMING);
});

test("serverTiming replaces quotes, backslashes and non-ASCII in the description", () => {
  const header = serverTiming(performance.now(), 'board.caf\u00e9 "x" \\ \n\u{1f600}');
  expect(header).toMatch(TIMING);
  // The emoji is two UTF-16 units, so two underscores; the newline is the third.
  expect(TIMING.exec(header)?.[2]).toBe("board.caf_ _x_ _ ___");
  expect(TIMING.exec(serverTiming(performance.now(), "y".repeat(300)))?.[2]).toHaveLength(200);
});

// ---------- files: the token routes (docs/board/api.md#files) ----------

const T0 = Date.parse("2026-12-20T12:00:00Z");

afterEach(() => {
  vi.useRealTimers();
});

/** Moves Date (only Date: PGlite's own timers keep running) to T0 plus ms. */
function clock(ms = 0): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0 + ms);
}

async function addToken(t: Test, principal: string, secret: string, read = ["*"]) {
  const service = principal.startsWith("service:");
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: service ? "service" : "person",
      name: secret,
      principal,
      hash: sha256Hex(secret),
      hint: "test",
      can: service ? read.map((channel) => ({ channel, can: ["read", "post"] as const })) : null,
      createdBy: "user:ada",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    } as never);
  });
  return secret;
}

/** main (general, and ops/secret private to ada) and side (its own private vault, ada only). */
async function filesBoard() {
  const t = await newTest();
  await addBoard(t);
  await addBoard(t, "side");
  const ada = await addPerson(t, "ada", "owner");
  await addPerson(t, "bob");
  await ada.mutation(fns.board.createChannel, { board: "main", path: "general" });
  await ada.mutation(fns.board.createChannel, {
    board: "main",
    path: "secret",
    visibility: "private",
  });
  await ada.mutation(fns.board.createChannel, {
    board: "side",
    path: "vault",
    visibility: "private",
  });
  return {
    t,
    ada: await addToken(t, "user:ada", "fpt_files-ada"),
    bob: await addToken(t, "user:bob", "fpt_files-bob"),
    ci: await addToken(t, "service:ci", "fsk_files-ci"),
  };
}

const call = (token: string, path: string, init: RequestInit = {}) =>
  fetchApi(`/api/v1/boards/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) },
  });
const postJson = (token: string, path: string, body: unknown) =>
  call(token, path, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

type Started = {
  id: string;
  state: string;
  url: string;
  fields: Record<string, string>;
  expiresAt: string;
  replayed?: true;
  file?: { id: string };
};

/** Starts, uploads and finishes a file through the token routes. Returns its ID. */
async function tokenUpload(
  t: Test,
  token: string,
  name: string,
  data: Uint8Array,
  type = "text/plain",
  board = "main",
) {
  const start = await postJson(token, `${board}/files`, { name, type, size: data.length });
  expect(start.status).toBe(201);
  const started = (await start.json()) as Started;
  await t.files.upload(started.fields, data);
  const finish = await postJson(token, `${board}/files/${started.id}/finish`, {});
  expect(finish.status).toBe(200);
  return started.id;
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe("the token file routes", () => {
  test("start, upload, finish and read a file, with ISO times and the file route's headers", async () => {
    clock();
    const { t, ada } = await filesBoard();
    const start = await postJson(ada, "main/files", {
      name: "build.log",
      type: "text/plain",
      size: 5,
    });
    expect(start.status).toBe(201);
    const started = (await start.json()) as Started;
    expect(started).toMatchObject({
      state: "pending",
      expiresAt: new Date(T0 + 600_000).toISOString(),
    });
    await t.files.upload(started.fields, bytes("hello"));
    const finish = await postJson(ada, `main/files/${started.id}/finish`, {});
    expect(finish.status).toBe(200);
    const { file } = (await finish.json()) as { file: Record<string, unknown> };
    expect(file).toMatchObject({ id: started.id, name: "build.log", type: "text/plain", size: 5 });
    // A second finish answers the same file.
    expect(
      (
        (await (await postJson(ada, `main/files/${started.id}/finish`, {})).json()) as {
          file: unknown;
        }
      ).file,
    ).toEqual(file);

    const redirect = await call(ada, `main/files/${started.id}`);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("cache-control")).toBe("private, max-age=240");
    expect(redirect.headers.get("server-timing")).toMatch(TIMING);
    const location = new URL(redirect.headers.get("location") ?? "");
    expect(location.pathname).toMatch(/^\/attachment\//);
    // Text is never shown inline from S3: it is always a download.
    expect(location.searchParams.get("disposition")).toMatch(/^attachment;/);

    const link = await call(ada, `main/files/${started.id}?link=1`);
    expect(link.status).toBe(200);
    expect(link.headers.get("cache-control")).toBe("no-store");
    expect(await link.json()).toEqual({
      url: location.toString(),
      expiresAt: new Date(T0 + 300_000).toISOString(),
      file,
    });
    // HEAD is not routed on /api/v1.
    expect((await call(ada, `main/files/${started.id}`, { method: "HEAD" })).status).toBe(404);
    // A text file has no preview.
    expect((await call(ada, `main/files/${started.id}?preview=1`)).status).toBe(404);
  });

  test("streams an image's preview with its ETag, and 304 when it matches", async () => {
    const { t, ada } = await filesBoard();
    const png = new Uint8Array(
      await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366cc" } })
        .png()
        .toBuffer(),
    );
    const id = await tokenUpload(t, ada, "dot.png", png, "image/png");
    await t.finishAfterWork();
    const preview = await call(ada, `main/files/${id}?preview=1`);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toBe("image/webp");
    expect(preview.headers.get("cache-control")).toBe(
      "private, max-age=300, stale-while-revalidate=86400",
    );
    expect(preview.headers.get("x-content-type-options")).toBe("nosniff");
    const etag = preview.headers.get("etag") ?? "";
    expect(etag).toBe(`"${id}-p"`);
    expect((await preview.arrayBuffer()).byteLength).toBeGreaterThan(0);
    const again = await call(ada, `main/files/${id}?preview=1`, {
      headers: { "if-none-match": etag },
    });
    expect(again.status).toBe(304);
    // An image opens inline, unless ?download=1 asks for a download.
    const disposition = async (query: string) =>
      new URL(
        (await call(ada, `main/files/${id}${query}`)).headers.get("location") ?? "",
      ).searchParams.get("disposition");
    expect(await disposition("")).toMatch(/^inline;/);
    expect(await disposition("?download=1")).toMatch(/^attachment;/);
  });

  test("a replayed start gets a fresh form while pending, the file once ready, 410 after cleanup", async () => {
    clock();
    const { t, ada } = await filesBoard();
    const body = { name: "a.txt", type: "text/plain", size: 3, idempotencyKey: "k1" };
    const first = (await (await postJson(ada, "main/files", body)).json()) as Started;
    clock(60_000);
    const replay = await postJson(ada, "main/files", body);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({
      id: first.id,
      state: "pending",
      replayed: true,
      expiresAt: new Date(T0 + 660_000).toISOString(),
    });
    await t.files.upload(first.fields, bytes("abc"));
    await postJson(ada, `main/files/${first.id}/finish`, {});
    const ready = await postJson(ada, "main/files", body);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({
      id: first.id,
      state: "ready",
      replayed: true,
      file: { id: first.id },
    });
    const conflict = await postJson(ada, "main/files", { ...body, size: 4 });
    expect(conflict.status).toBe(409);

    // A start that was never finished expires after a day; its replay is 410.
    const late = { name: "b.txt", type: "text/plain", size: 3, idempotencyKey: "k2" };
    await postJson(ada, "main/files", late);
    clock(25 * 3600_000);
    expect(await expireUploads()).toBe(1);
    const expired = await postJson(ada, "main/files", late);
    expect(expired.status).toBe(410);
    expect(((await expired.json()) as { error: { code: string } }).error.code).toBe(
      "upload_expired",
    );
  });

  test("finish refuses a file not uploaded yet, of another board, or of another person", async () => {
    const { t, ada, bob } = await filesBoard();
    const started = (await (
      await postJson(ada, "main/files", { name: "a.txt", type: "text/plain", size: 3 })
    ).json()) as Started;
    const early = await postJson(ada, `main/files/${started.id}/finish`, {});
    expect(early.status).toBe(409);
    expect(((await early.json()) as { error: { code: string } }).error.code).toBe(
      "upload_incomplete",
    );
    await t.files.upload(started.fields, bytes("abc"));
    for (const [token, path] of [
      [ada, `side/files/${started.id}/finish`],
      [bob, `main/files/${started.id}/finish`],
    ] as const) {
      const refused = await postJson(token, path, {});
      expect(refused.status).toBe(404);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
        "file_not_found",
      );
    }
    expect((await postJson(ada, `main/files/${started.id}/finish`, {})).status).toBe(200);
  });

  test("a later key of the same service never finishes, reads or replays an earlier key's upload", async () => {
    clock();
    const { t } = await filesBoard();
    const old = await addToken(t, "service:ci", "fsk_files-ci-old");
    const body = { name: "secret-plan.txt", type: "text/plain", size: 5, idempotencyKey: "k" };
    const ready = (await (await postJson(old, "main/files", body)).json()) as Started;
    await t.files.upload(ready.fields, bytes("plans"));
    expect((await postJson(old, `main/files/${ready.id}/finish`, {})).status).toBe(200);
    const pendingBody = { ...body, name: "draft.txt", idempotencyKey: "k2" };
    const pending = (await (await postJson(old, "main/files", pendingBody)).json()) as Started;
    await t.files.upload(pending.fields, bytes("draft"));
    await t.run(async (db) => {
      await db.exec(
        sql`update tokens set revoked_at = ${Date.now()} where hash = ${sha256Hex(old)}`,
      );
    });
    clock(3600_000);
    const later = await addToken(t, "service:ci", "fsk_files-ci-new");
    for (const response of [
      await postJson(later, `main/files/${pending.id}/finish`, {}),
      await call(later, `main/files/${ready.id}?link=1`),
      await call(later, `main/files/${ready.id}`),
    ]) {
      expect(response.status).toBe(404);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        "file_not_found",
      );
    }
    for (const replay of [body, pendingBody]) {
      const refused = await postJson(later, "main/files", replay);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("conflict");
    }
    // The refused replay left the pending file's form end where it was.
    const [row] = await t.run((db) =>
      db.many<{ formExpiresAt: number }>(
        sql`select form_expires_at from files where id = ${pending.id}`,
      ),
    );
    expect(row?.formExpiresAt).toBe(T0 + 600_000);
  });

  test("the 21st live upload form is refused with retryAfter", async () => {
    const { ada } = await filesBoard();
    for (let i = 0; i < 20; i++) {
      const started = await postJson(ada, "main/files", {
        name: `f${i}.txt`,
        type: "text/plain",
        size: 1,
      });
      expect(started.status).toBe(201);
    }
    const refused = await postJson(ada, "main/files", {
      name: "x.txt",
      type: "text/plain",
      size: 1,
    });
    expect(refused.status).toBe(429);
    const { error } = (await refused.json()) as { error: { code: string; retryAfter: number } };
    expect(error.code).toBe("rate_limited");
    expect(error.retryAfter).toBeGreaterThanOrEqual(5);
    expect(error.retryAfter).toBeLessThanOrEqual(600);
    expect(refused.headers.get("Retry-After")).toBe(String(error.retryAfter));
  });

  test("the token file route hides private-channel files from outsiders and other boards", async () => {
    const { t, ada, bob, ci } = await filesBoard();
    const secret = await tokenUpload(t, ada, "plan.txt", bytes("the plan"));
    expect(
      (
        await postJson(ada, "main/messages", {
          channel: "secret",
          text: "x",
          attachments: [secret],
        })
      ).status,
    ).toBe(201);
    const vault = await tokenUpload(
      t,
      ada,
      "vault.txt",
      bytes("side secret"),
      "text/plain",
      "side",
    );
    expect(
      (await postJson(ada, "side/messages", { channel: "vault", text: "y", attachments: [vault] }))
        .status,
    ).toBe(201);
    // The member reads it; a person and a service key outside the private channel get 404.
    expect((await call(ada, `main/files/${secret}?link=1`)).status).toBe(200);
    for (const token of [bob, ci]) {
      const hidden = await call(token, `main/files/${secret}?link=1`);
      expect(hidden.status).toBe(404);
      expect(((await hidden.json()) as { error: { code: string } }).error.code).toBe(
        "file_not_found",
      );
      expect((await call(token, `main/files/${secret}`)).status).toBe(404);
      const listed = (await (await call(token, "main/files")).json()) as { files: unknown[] };
      expect(listed.files).toEqual([]);
    }
    // Board B's file through board A's route is 404, even for its uploader.
    expect((await call(ada, `main/files/${vault}?link=1`)).status).toBe(404);
    expect((await call(ada, `side/files/${vault}?link=1`)).status).toBe(200);
  });

  test("lists files with the Files list's filters", async () => {
    const { t, ada } = await filesBoard();
    const log = await tokenUpload(t, ada, "20k.log", bytes("log line"));
    const notes = await tokenUpload(t, ada, "notes.md", bytes("# notes"), "text/markdown");
    await postJson(ada, "main/messages", {
      channel: "general",
      title: "Files",
      attachments: [log, notes],
    });
    const list = async (query: string) =>
      (await (await call(ada, `main/files${query}`)).json()) as {
        files: Array<{ file: { id: string }; message: { channel: string } }>;
        next: string | null;
      };
    const all = await list("?channel=general");
    expect(all.files.map((f) => f.file.id).toSorted()).toEqual([log, notes].toSorted());
    expect(all.files[0]!.message.channel).toBe("general");
    expect((await list("?q=20k")).files.map((f) => f.file.id)).toEqual([log]);
    expect((await list("?sort=name")).files.map((f) => f.file.id)).toEqual([log, notes]);
    const first = await list("?limit=1&sort=name");
    expect(first.files.map((f) => f.file.id)).toEqual([log]);
    expect(
      (await list(`?limit=1&sort=name&before=${first.next}`)).files.map((f) => f.file.id),
    ).toEqual([notes]);
    const bad = await call(ada, "main/files?chatOnly=maybe");
    expect(bad.status).toBe(400);
  });

  test("a server without file uploads answers 503 after the token check", async () => {
    const t = await newTest({ files: null });
    await addBoard(t);
    await addPerson(t, "ada", "owner");
    const ada = await addToken(t, "user:ada", "fpt_nofiles");
    expect(
      (await postJson("fpt_wrong", "main/files", { name: "a", type: "text/plain", size: 1 }))
        .status,
    ).toBe(401);
    const refused = await postJson(ada, "main/files", { name: "a", type: "text/plain", size: 1 });
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "files_not_set_up",
    );
    expect((await call(ada, "main/files/att_aaaaaaaaaaaaaaaa")).status).toBe(503);
  });
});
