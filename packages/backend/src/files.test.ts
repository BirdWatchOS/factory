// Uploads, the upload finish's checks, previews, the session file route's access check and the
// file jobs (src/files.ts, src/fileJobs.ts), on PGlite with the S3 fake (test/memoryFiles.ts).
// Previews run real sharp on small images made here.
import sharp from "sharp";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { FileRow } from "./db/rows";
import { sql } from "./db/sql";
import {
  claimPreviewRetries,
  expireUnattached,
  expireUploads,
  forgetFileRows,
  purgeDeletedFiles,
  retryPreviews,
} from "./fileJobs";
import * as files from "./files";
import * as boardFns from "./board";
import { runAction, runMutation, runQuery } from "./functions";
import { FileChanged } from "./lib/fileStore";
import { FILE_LIMITS } from "./lib/fileRules";
import { LOAD_TEST_DOMAIN } from "./lib/people";
import { chargeViewer } from "./rateLimits";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

const T0 = Date.parse("2026-12-20T12:00:00Z");

afterEach(() => {
  vi.useRealTimers();
});

/** Moves Date (only Date: PGlite's own timers keep running) to T0 plus ms. */
function clock(ms = 0): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0 + ms);
}

async function setup(options: Parameters<typeof newTest>[0] = {}) {
  const t = await newTest(options);
  await addBoard(t);
  const ada = await addPerson(t, "ada");
  const bob = await addPerson(t, "bob");
  return { t, ada, bob };
}

const bytes = (text: string) => new TextEncoder().encode(text);

async function image(
  format: "png" | "jpeg" | "gif",
  width: number,
  height: number,
  options: { alpha?: boolean; orientation?: number } = {},
): Promise<Uint8Array> {
  let img = sharp({
    create: {
      width,
      height,
      channels: options.alpha ? 4 : 3,
      background: options.alpha ? { r: 0, g: 0, b: 0, alpha: 0.3 } : { r: 40, g: 90, b: 200 },
    },
  });
  if (options.orientation) img = img.withMetadata({ orientation: options.orientation });
  return new Uint8Array(await img[format]().toBuffer());
}

async function animatedGif(): Promise<Uint8Array> {
  const frame = (r: number) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g: 0, b: 0 } } })
      .png()
      .toBuffer();
  const frames = await Promise.all([frame(255), frame(0)]);
  return new Uint8Array(
    await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer(),
  );
}

function start(client: TestClient, name: string, type: string, size: number, extra = {}) {
  return client.action(files.startUpload, { board: "main", name, type, size, ...extra });
}

/** Starts an upload and posts the bytes to S3 with its form. Returns the file ID. */
async function uploaded(t: Test, client: TestClient, name: string, type: string, data: Uint8Array) {
  const started = await start(client, name, type, data.length);
  if (started.state !== "pending") throw new Error("Expected a pending upload.");
  await t.files.upload(started.fields, data);
  return started.id;
}

async function finished(t: Test, client: TestClient, name: string, type: string, data: Uint8Array) {
  const id = await uploaded(t, client, name, type, data);
  return (await client.action(files.finishUpload, { id })).file;
}

const row = (t: Test, id: string) =>
  t.run((db) => db.one<FileRow>(sql`select * from files where id = ${id}`));

const code = (c: string) => ({ data: { code: c } });

function personId(t: Test, handle: string) {
  return t.run(
    async (db) =>
      (await db.one<{ id: string }>(sql`select id from people where handle = ${handle}`)).id,
  );
}

describe("the upload start", () => {
  test("answers a form for the incoming key with the exact size and type", async () => {
    clock();
    const { t, ada } = await setup();
    const started = await start(ada, "report.pdf", "application/pdf", 1234);
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    expect(started.id).toMatch(/^att_[a-z2-7]{16}$/);
    const boardId = await t.run(
      async (db) =>
        (await db.one<{ id: string }>(sql`select id from boards where key = 'main'`)).id,
    );
    expect(started.fields.key).toBe(`incoming/${boardId}/${started.id}`);
    expect(started.fields["Content-Type"]).toBe("application/pdf");
    expect(started.expiresAt).toBe(T0 + 600_000);
    const r = await row(t, started.id);
    expect(r).toMatchObject({
      state: "pending",
      purpose: "attachment",
      // The link to the bytes ends in the name, which a PDF viewer shows as its title.
      key: `attachment/${boardId}/${started.id}/report.pdf`,
      uploadedBy: "user:ada",
      principal: "user:ada",
      formExpiresAt: T0 + 600_000,
      size: 1234,
    });
  });

  test("refuses empty, oversized and broken sizes, and unknown boards", async () => {
    const { ada } = await setup();
    await expect(start(ada, "a.txt", "text/plain", 0)).rejects.toMatchObject({
      data: { code: "invalid_request", message: "The file is empty." },
    });
    await expect(
      start(ada, "big.zip", "application/zip", FILE_LIMITS.fileBytes + 1),
    ).rejects.toMatchObject({
      data: { code: "too_large", status: 413, message: "Files can be up to 100 MB." },
    });
    expect((await start(ada, "max.zip", "application/zip", FILE_LIMITS.fileBytes)).state).toBe(
      "pending",
    );
    await expect(start(ada, "a.txt", "text/plain", 1.5)).rejects.toMatchObject(
      code("invalid_request"),
    );
    await expect(
      ada.action(files.startUpload, { board: "nope", name: "a", type: "", size: 1 }),
    ).rejects.toMatchObject(code("board_not_found"));
  });

  test("cleans names, normalizes types and keeps media hints only for video and audio", async () => {
    const { t, ada } = await setup();
    const id = async (name: string, type: string, media?: object) => {
      const s = await start(ada, name, type, 10, media ? { media } : {});
      return await row(t, s.id);
    };
    expect(await id("C:\\Users\\maya\\notes\u0007.txt", "TEXT/Plain; charset=utf-8")).toMatchObject(
      {
        name: "notes.txt",
        declaredType: "text/plain",
      },
    );
    expect(await id("../../voice.m4a", "audio/x-m4a")).toMatchObject({
      name: "voice.m4a",
      declaredType: "audio/mp4",
    });
    expect(await id("", "not a type")).toMatchObject({
      name: "file",
      declaredType: "application/octet-stream",
    });
    expect(
      await id("clip.mov", "video/quicktime", { width: 1080, height: 1920, durationMs: 3000.4 }),
    ).toMatchObject({ width: 1080, height: 1920, durationMs: 3000 });
    expect(
      await id("huge.mp4", "video/mp4", { width: 99_999, height: 0, durationMs: -1 }),
    ).toMatchObject({ width: null, height: null, durationMs: null });
    expect(
      await id("tone.mp3", "audio/mpeg", { width: 10, height: 10, durationMs: 500 }),
    ).toMatchObject({ width: null, height: null, durationMs: 500 });
    expect(await id("pic.png", "image/png", { width: 10, height: 10 })).toMatchObject({
      width: null,
      height: null,
    });
    const long = `${"x".repeat(300)}.png`;
    const cut = (await id(long, "image/png")).name;
    expect(Array.from(cut)).toHaveLength(255);
    expect(cut.endsWith(".png")).toBe(true);
  });

  test("a load-test person may upload only on their own board", async () => {
    const { t } = await setup();
    await addBoard(t, "load");
    const loadId = await t.run(
      async (db) =>
        (await db.one<{ id: string }>(sql`select id from boards where key = 'load'`)).id,
    );
    const lt = await addPerson(t, "lt-0001");
    await t.run((db) =>
      db.exec(sql`update people set load_board_id = ${loadId}::uuid,
        email = ${`lt-0001@${LOAD_TEST_DOMAIN}`} where handle = 'lt-0001'`),
    );
    await expect(start(lt, "a.txt", "text/plain", 3)).rejects.toMatchObject(
      code("board_not_found"),
    );
    expect(
      (await lt.action(files.startUpload, { board: "load", name: "a", type: "", size: 3 })).state,
    ).toBe("pending");
  });

  test("at most 20 live upload forms per principal, across its profiles", async () => {
    clock();
    const { t, ada, bob } = await setup();
    // An agent profile of Ada's holds 15 forms (its token would start them).
    await t.run(async (db) => {
      for (let i = 0; i < 15; i++) {
        await db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type, size,
            state, uploaded_by, principal, form_expires_at, created_at)
          select ${`att_${"a".repeat(14)}${"bcdefghijklmnopq"[i]}${"b"}`}, id, 'attachment',
            ${`attachment/x/${i}`}, 'x', 'text/plain', 1, 'pending', 'user:ada+claude',
            'user:ada', ${T0 + 300_000 + i * 1000}::bigint, ${T0}::bigint
          from boards where key = 'main'`);
      }
    });
    for (let i = 0; i < 5; i++) await start(ada, `f${i}`, "text/plain", 1);
    const refused = await start(ada, "one more", "text/plain", 1).catch((e: unknown) => e);
    expect(refused).toMatchObject({
      data: {
        code: "rate_limited",
        status: 429,
        message: "You have 20 uploads in progress. Wait for them to finish.",
        retryAfter: 300,
      },
    });
    // Bob is not Ada.
    expect((await start(bob, "b", "text/plain", 1)).state).toBe("pending");
    // Once the first form ends, one more fits.
    clock(300_001);
    expect((await start(ada, "one more", "text/plain", 1)).state).toBe("pending");
  });

  // PGlite runs one transaction at a time, so the two starts below never overlap here: the test
  // checks the answer, and that the start takes the principal's advisory lock before it counts,
  // which is what makes two starts at once on Postgres give one refusal.
  test("two starts at once at the cap give one refusal", async () => {
    clock();
    const { t, ada } = await setup();
    const query = vi.spyOn(t.pglite, "query");
    await start(ada, "first", "text/plain", 1);
    const texts = query.mock.calls.map((c) => String(c[0]));
    const lock = texts.findIndex((q) => q.includes("pg_advisory_xact_lock"));
    const count = texts.findIndex((q) => q.includes("count(*)"));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(count).toBeGreaterThan(lock);
    query.mockRestore();
    for (let i = 0; i < 18; i++) await start(ada, `f${i}`, "text/plain", 1);
    const results = await Promise.allSettled([
      start(ada, "x", "text/plain", 1),
      start(ada, "y", "text/plain", 1),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject(code("rate_limited"));
  });

  test("at most 300 starts an hour per principal", async () => {
    clock();
    const { t, ada } = await setup();
    await t.run((db) =>
      db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type, size,
          state, uploaded_by, principal, created_at, deleted_at)
        select 'att_' || lpad(translate(to_hex(g), '0189', 'wxyz'), 16, 'w'), b.id, 'attachment', 'attachment/x/' || g, 'x',
          'text/plain', 1, 'deleted', 'user:ada', 'user:ada',
          ${T0 - 3_000_000}::bigint + g, ${T0}::bigint
        from boards b, generate_series(1, 300) g where b.key = 'main'`),
    );
    const refused = await start(ada, "x", "text/plain", 1).catch((e: unknown) => e);
    // The oldest start in the hour leaves it 600 seconds (and a millisecond) from now.
    expect(refused).toMatchObject({
      data: {
        code: "rate_limited",
        retryAfter: 601,
        message: "You started 300 uploads in the last hour. Try again in 11 minutes.",
      },
    });
    clock(601_000);
    expect((await start(ada, "x", "text/plain", 1)).state).toBe("pending");
  });

  test("a replay gets a fresh form while pending, the file once ready, 410 once cleaned up", async () => {
    clock();
    const { t, ada } = await setup();
    const data = bytes("hello\nworld\n");
    const args = { idempotencyKey: "k1" };
    const first = await start(ada, "a.log", "text/plain", data.length, args);
    clock(400_000);
    const again = await start(ada, "a.log", "text/plain", data.length, args);
    expect(again).toMatchObject({ id: first.id, state: "pending", replayed: true });
    expect((again as { expiresAt: number }).expiresAt).toBe(T0 + 400_000 + 600_000);
    expect((await row(t, first.id)).formExpiresAt).toBe(T0 + 1_000_000);
    await expect(start(ada, "b.log", "text/plain", data.length, args)).rejects.toMatchObject(
      code("conflict"),
    );
    await t.files.upload((again as { fields: Record<string, string> }).fields, data);
    await ada.action(files.finishUpload, { id: first.id });
    expect(await start(ada, "a.log", "text/plain", data.length, args)).toMatchObject({
      id: first.id,
      state: "ready",
      replayed: true,
      file: { id: first.id, type: "text/plain", lines: 2 },
    });
    const other = await start(ada, "c.log", "text/plain", 3, { idempotencyKey: "k2" });
    await t.run((db) =>
      db.exec(sql`update files set state = 'deleted', deleted_at = 1 where id = ${other.id}`),
    );
    await expect(
      start(ada, "c.log", "text/plain", 3, { idempotencyKey: "k2" }),
    ).rejects.toMatchObject({ data: { code: "upload_expired", status: 410 } });
  });

  test("with no file store, file functions answer files_not_set_up", async () => {
    const { ada } = await setup({ files: null });
    await expect(start(ada, "a.txt", "text/plain", 3)).rejects.toMatchObject({
      data: { code: "files_not_set_up", status: 503, message: "File uploads aren't set up here." },
    });
    await expect(
      ada.action(files.finishUpload, { id: "att_aaaaaaaaaaaaaaaa" }),
    ).rejects.toMatchObject(code("files_not_set_up"));
    expect(await ada.query(files.settings, {})).toEqual({ enabled: false });
    for (const job of [
      purgeDeletedFiles,
      retryPreviews,
      expireUploads,
      expireUnattached,
      forgetFileRows,
    ]) {
      expect(await job()).toBe(0);
    }
  });

  test("settings says uploads are on when there is a store", async () => {
    const { ada } = await setup();
    expect(await ada.query(files.settings, {})).toEqual({ enabled: true });
  });

  test("an upload start counts toward the upload limit as well as the write limit", async () => {
    const { t } = await setup();
    const identity = { subject: "auth_ada" };
    await chargeViewer({ identity, ip: null, kind: "write", name: "files.startUpload" });
    await chargeViewer({ identity, ip: null, kind: "write", name: "files.finishUpload" });
    await t.finishAfterWork();
    expect(t.limiter.taken("personUpload", "auth_ada")).toBe(1);
    expect(t.limiter.taken("personWrite", "auth_ada")).toBe(2);
  });
});

describe("discarding uploads", () => {
  test("discards one's own pending and unattached files, and leaves the rest", async () => {
    const { t, ada, bob } = await setup();
    const pending = (await start(ada, "a.txt", "text/plain", 3)).id;
    const ready = (await finished(t, ada, "b.txt", "text/plain", bytes("abc"))).id;
    const carried = (await finished(t, ada, "c.txt", "text/plain", bytes("abc"))).id;
    const bobs = (await start(bob, "d.txt", "text/plain", 3)).id;
    // A live message carries one of them.
    await ada.mutation(boardFns.post, { board: "main", channel: "general", text: "here" });
    await t.run((db) =>
      db.exec(sql`insert into message_files (board_id, n, file_id, position, channel, root,
          shared_by, created_at)
        select id, 1, ${carried}, 0, 'general', 1, 'user:ada', 0 from boards where key = 'main'`),
    );
    expect(
      await ada.mutation(files.discardUploads, {
        ids: [pending, ready, carried, bobs, "att_zzzzzzzzzzzzzzzz", "nonsense"],
      }),
    ).toEqual({ discarded: 2 });
    expect((await row(t, pending)).state).toBe("deleted");
    expect((await row(t, ready)).state).toBe("deleted");
    expect((await row(t, carried)).state).toBe("ready");
    expect((await row(t, bobs)).state).toBe("pending");
  });

  test("20 starts and 20 discards leave room for a 21st start, and the purge removes them", async () => {
    clock();
    const { t, ada } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push((await start(ada, `f${i}`, "text/plain", 1)).id);
    await ada.mutation(files.discardUploads, { ids: ids.slice(0, 10) });
    await ada.mutation(files.discardUploads, { ids: ids.slice(10) });
    expect((await start(ada, "next", "text/plain", 1)).state).toBe("pending");
    clock(31_000);
    expect(await purgeDeletedFiles()).toBe(20);
    expect((await row(t, ids[0]!)).purgedAt).toBe(T0 + 31_000);
  });
});

describe("the upload finish", () => {
  test("a missing upload or a wrong size is upload_incomplete", async () => {
    const { t, ada } = await setup();
    const id = (await start(ada, "a.txt", "text/plain", 5)).id;
    await expect(ada.action(files.finishUpload, { id })).rejects.toMatchObject({
      data: {
        code: "upload_incomplete",
        status: 409,
        message: "The file isn't uploaded yet. Upload it, then finish.",
      },
    });
    const r = await row(t, id);
    t.files.objects.set(`incoming/${r.boardId}/${id}`, {
      bytes: bytes("abc"),
      type: "text/plain",
      etag: '"x"',
    });
    await expect(ada.action(files.finishUpload, { id })).rejects.toMatchObject({
      data: { code: "upload_incomplete", message: "The uploaded file's size doesn't match." },
    });
  });

  test("only the uploader's principal finishes a file", async () => {
    const { t, ada, bob } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    await expect(bob.action(files.finishUpload, { id })).rejects.toMatchObject(
      code("file_not_found"),
    );
    await expect(
      ada.action(files.finishUpload, { id: "att_zzzzzzzzzzzzzzzz" }),
    ).rejects.toMatchObject(code("file_not_found"));
  });

  test("checks the real type from the bytes", async () => {
    const { t, ada } = await setup();
    const png = await image("png", 4, 4);
    const type = async (name: string, declared: string, data: Uint8Array) =>
      (await finished(t, ada, name, declared, data)).type;
    // A PNG named .jpg is a PNG.
    expect(await type("photo.jpg", "image/jpeg", png)).toBe("image/png");
    // Something that claims to be a PNG and is not never shows inline.
    expect(await type("fake.png", "image/png", bytes("not a picture"))).toBe(
      "application/octet-stream",
    );
    // SVG and HTML keep their type, for the card; they always download.
    expect(
      await type("logo.svg", "image/svg+xml", bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBe("image/svg+xml");
    expect(await type("page.html", "text/html", bytes("<!doctype html><p>hi</p>"))).toBe(
      "text/html",
    );
    expect(await type("notes.txt", "text/plain", bytes("héllo wörld\n"))).toBe("text/plain");
    expect(await type("Dockerfile", "", bytes("FROM node:24\nRUN true\n"))).toBe("text/plain");
    expect(await type("data.bin.txt", "text/plain", new Uint8Array([104, 0, 105, 255]))).toBe(
      "application/octet-stream",
    );
    expect(await type("doc.txt", "text/plain", bytes("%PDF-1.4\n1 0 obj\n"))).toBe(
      "application/octet-stream",
    );
    expect(await type("doc.pdf", "application/pdf", bytes("%PDF-1.4\n1 0 obj\n"))).toBe(
      "application/pdf",
    );
  });

  test("counts a text file's first lines, up to 12", async () => {
    const { t, ada } = await setup();
    const lines = async (text: string) =>
      (await finished(t, ada, "app.log", "text/plain", bytes(text))).lines;
    expect(await lines("one line")).toBe(1);
    expect(await lines("a\nb\nc\n")).toBe(3);
    expect(await lines(Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n"))).toBe(12);
  });

  test("reads an image's size, turned for EXIF orientations 5 to 8", async () => {
    const { t, ada } = await setup();
    const plain = await finished(t, ada, "dot.png", "image/png", await image("png", 64, 48));
    expect(plain).toMatchObject({ width: 64, height: 48, preview: "pending" });
    const turned = await finished(
      t,
      ada,
      "exif.jpg",
      "image/jpeg",
      await image("jpeg", 30, 20, { orientation: 6 }),
    );
    expect(turned).toMatchObject({ width: 20, height: 30 });
    await t.finishAfterWork();
  });

  test("copies to the final key, removes the upload, and a changed file is refused", async () => {
    const { t, ada } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    const r = await row(t, id);
    t.files.fail("copy", 1, new FileChanged());
    await expect(ada.action(files.finishUpload, { id })).rejects.toMatchObject({
      data: {
        code: "upload_incomplete",
        message: "The file changed while it was checked. Upload it again.",
      },
    });
    const { file } = await ada.action(files.finishUpload, { id });
    expect(file).toMatchObject({ id, type: "text/plain", size: 3, preview: "none", scan: "off" });
    expect(t.files.objects.get(r.key)?.type).toBe("text/plain");
    expect(t.files.removed).toEqual([`incoming/${r.boardId}/${id}`]);
    expect(await row(t, id)).toMatchObject({ state: "ready", etag: expect.any(String) });
    // Different bytes posted with the same form later change nothing readers get.
    t.files.objects.set(`incoming/${r.boardId}/${id}`, {
      bytes: bytes("xyz"),
      type: "text/plain",
      etag: '"2"',
    });
    expect((await ada.action(files.finishUpload, { id })).file).toEqual(file);
    expect(new TextDecoder().decode(t.files.objects.get(r.key)!.bytes)).toBe("abc");
  });

  test("two finishes at once give one file", async () => {
    const { t, ada } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    const r = await row(t, id);
    const [one, two] = await Promise.all([
      ada.action(files.finishUpload, { id }),
      ada.action(files.finishUpload, { id }),
    ]);
    expect(one).toEqual(two);
    expect(t.files.objects.has(`incoming/${r.boardId}/${id}`)).toBe(false);
    expect(new TextDecoder().decode(t.files.objects.get(r.key)!.bytes)).toBe("abc");
  });

  /** Holds the first call of one store operation until release() is called. */
  function hold(t: Test, op: "head" | "getRange") {
    const original = t.files[op].bind(t.files) as (...args: never[]) => Promise<unknown>;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    (t.files as unknown as Record<string, unknown>)[op] = async (...args: never[]) => {
      calls += 1;
      if (calls === 1) await gate;
      return await original(...args);
    };
    return { release, held: () => vi.waitFor(() => expect(calls).toBeGreaterThan(0)) };
  }

  test("bytes posted again with the same form after a finish never reach the final key", async () => {
    const { t, ada } = await setup();
    const png = await image("png", 64, 48);
    const started = await start(ada, "dot.png", "image/png", png.length);
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    await t.files.upload(started.fields, png);
    const r = await row(t, started.id);
    // The second finish loads the row while it is pending, then waits before it looks at S3.
    const head = hold(t, "head");
    const second = ada.action(files.finishUpload, { id: started.id });
    await head.held();
    const first = await ada.action(files.finishUpload, { id: started.id });
    expect(first.file.type).toBe("image/png");
    // The uploader posts other bytes of the same size with the same form, still valid.
    const script = `<script>alert(document.domain)</script>`.padEnd(png.length, " ");
    await t.files.upload(started.fields, bytes(script));
    head.release();
    expect(await second).toEqual(first);
    expect(t.files.objects.get(r.key)!.bytes).toEqual(png);
    expect((await row(t, started.id)).etag).toBe(t.files.objects.get(r.key)!.etag);
    expect(t.files.calls.filter((c) => c === "copy")).toHaveLength(1);
    await t.finishAfterWork();
  });

  test("a finish of other bytes while one runs is refused, and a later one checks them", async () => {
    const { t, ada } = await setup();
    const started = await start(ada, "a.txt", "text/plain", 3);
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    await t.files.upload(started.fields, bytes("abc"));
    const r = await row(t, started.id);
    // The first finish claims "abc", then waits before it reads the bytes.
    const read = hold(t, "getRange");
    const first = ada.action(files.finishUpload, { id: started.id }).catch((e: unknown) => e);
    await read.held();
    await t.files.upload(started.fields, bytes("xyz"));
    await expect(ada.action(files.finishUpload, { id: started.id })).rejects.toMatchObject({
      data: {
        code: "upload_incomplete",
        message: "The file changed while it was checked. Upload it again.",
      },
    });
    read.release();
    // The first finish finds the bytes changed and gives its claim up.
    expect(await first).toMatchObject(code("upload_incomplete"));
    expect((await row(t, started.id)).etag).toBe(null);
    const { file } = await ada.action(files.finishUpload, { id: started.id });
    expect(file).toMatchObject({ id: started.id, type: "text/plain" });
    expect(new TextDecoder().decode(t.files.objects.get(r.key)!.bytes)).toBe("xyz");
  });

  test("a finish whose upload another finish removed answers the file", async () => {
    const { t, ada } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    // The second finish claims the same bytes, then waits until the first one is done.
    const read = hold(t, "getRange");
    const second = ada.action(files.finishUpload, { id });
    await read.held();
    const first = await ada.action(files.finishUpload, { id });
    read.release();
    expect(await second).toEqual(first);
  });

  test("a finish whose upload is gone while the file is pending is upload_incomplete", async () => {
    const { t, ada } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    const r = await row(t, id);
    const read = hold(t, "getRange");
    const finish = ada.action(files.finishUpload, { id }).catch((e: unknown) => e);
    await read.held();
    t.files.objects.delete(`incoming/${r.boardId}/${id}`);
    read.release();
    expect(await finish).toMatchObject({
      data: {
        code: "upload_incomplete",
        message: "The file isn't uploaded yet. Upload it, then finish.",
      },
    });
    expect((await row(t, id)).etag).toBe(null);
  });

  test("a finish that races the cleanup answers 410 and leaves its copy to the purge", async () => {
    clock();
    const { t, ada } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    const r = await row(t, id);
    const copy = t.files.copy.bind(t.files);
    t.files.copy = async (input) => {
      const out = await copy(input);
      // The daily job deletes the pending row while the finish copies.
      await t.run((db) =>
        db.exec(sql`update files set state = 'deleted', deleted_at = ${T0}::bigint,
          purged_at = ${T0}::bigint where id = ${id}`),
      );
      return out;
    };
    await expect(ada.action(files.finishUpload, { id })).rejects.toMatchObject({
      data: { code: "upload_expired", status: 410 },
    });
    expect(await row(t, id)).toMatchObject({ state: "deleted", purgedAt: null, deletedAt: T0 + 1 });
    expect(t.files.objects.has(r.key)).toBe(true);
    clock(31_000);
    await purgeDeletedFiles();
    expect(t.files.objects.has(r.key)).toBe(false);
  });
});

describe("previews", () => {
  test("makes a WebP preview and a placeholder after the finish", async () => {
    const { t, ada } = await setup();
    const id = (
      await finished(t, ada, "dot.png", "image/png", await image("png", 64, 48, { alpha: true }))
    ).id;
    await t.finishAfterWork();
    const r = await row(t, id);
    expect(r).toMatchObject({
      previewState: "ready",
      previewKey: `preview/${id}.webp`,
      hasAlpha: true,
      animated: false,
      width: 64,
      height: 48,
      previewAttempts: 1,
    });
    expect(Buffer.from(r.placeholder!, "base64").length).toBeGreaterThan(5);
    const preview = t.files.objects.get(`preview/${id}.webp`)!;
    expect(preview.type).toBe("image/webp");
    expect(await sharp(preview.bytes).metadata()).toMatchObject({
      format: "webp",
      width: 64,
      height: 48,
    });
    // No message carries it yet, so no one's view changed: no board hint.
    expect(t.published.filter((p) => p.channels.some((c) => c.endsWith("board:main")))).toEqual([]);
    // The claim stops a second run.
    expect(await runAction(files.makePreview, { id })).toBe(false);
  });

  test("an animated GIF keeps its first frame, and a large image fits in 1,600 pixels", async () => {
    const { t, ada } = await setup();
    const gif = (await finished(t, ada, "anim.gif", "image/gif", await animatedGif())).id;
    const wide = (await finished(t, ada, "wide.png", "image/png", await image("png", 3200, 800)))
      .id;
    const turned = (
      await finished(
        t,
        ada,
        "exif.jpg",
        "image/jpeg",
        await image("jpeg", 30, 20, { orientation: 6 }),
      )
    ).id;
    await t.finishAfterWork();
    expect(await row(t, gif)).toMatchObject({ previewState: "ready", animated: true });
    const meta = await sharp(t.files.objects.get(`preview/${wide}.webp`)!.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([1600, 400]);
    const portrait = await sharp(t.files.objects.get(`preview/${turned}.webp`)!.bytes).metadata();
    expect([portrait.width, portrait.height]).toEqual([20, 30]);
  });

  test("HEIC, TIFF and other images that get no preview show as a card", async () => {
    const { t, ada } = await setup();
    // The start of an iPhone photo: an ISO BMFF box of brand heic.
    const heic = new Uint8Array([
      0,
      0,
      0,
      24,
      ...bytes("ftypheic"),
      0,
      0,
      0,
      0,
      ...bytes("mif1heic"),
      ...new Uint8Array(40),
    ]);
    expect(await finished(t, ada, "IMG_0001.HEIC", "image/heic", heic)).toMatchObject({
      type: "image/heic",
      preview: "none",
    });
    const tiff = new Uint8Array(
      await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } })
        .tiff()
        .toBuffer(),
    );
    expect((await finished(t, ada, "scan.tiff", "image/tiff", tiff)).preview).toBe("none");
  });

  test("three failed tries end as none, retried by the minute job", async () => {
    clock();
    const { t, ada } = await setup();
    t.files.fail("get", 3);
    const id = (await finished(t, ada, "dot.png", "image/png", await image("png", 8, 8))).id;
    await t.finishAfterWork();
    expect(await row(t, id)).toMatchObject({ previewState: "failed", previewAttempts: 1 });
    await ada.mutation(boardFns.post, {
      board: "main",
      channel: "general",
      text: "a picture",
      attachments: [id],
    });
    // Not before a minute has passed.
    expect(await retryPreviews()).toBe(0);
    clock(61_000);
    expect(await retryPreviews()).toBe(0);
    expect(await row(t, id)).toMatchObject({ previewState: "failed", previewAttempts: 2 });
    t.published.length = 0;
    clock(122_000);
    await retryPreviews();
    expect(await row(t, id)).toMatchObject({ previewState: "none", previewAttempts: 3 });
    expect(t.published).toHaveLength(1);
    clock(300_000);
    expect(await retryPreviews()).toBe(0);
  });

  test("a preview whose runs die is given up after three claims", async () => {
    clock();
    const { t, ada } = await setup();
    const id = (await finished(t, ada, "dot.png", "image/png", await image("png", 8, 8))).id;
    await t.finishAfterWork();
    await ada.mutation(boardFns.post, {
      board: "main",
      channel: "general",
      text: "a picture",
      attachments: [id],
    });
    // As if the first run had died at a time or memory limit: claimed, never recorded.
    await t.run((db) =>
      db.exec(sql`update files set preview_state = 'pending', preview_tried_at = ${T0}::bigint,
        preview_attempts = 1, preview_key = null, placeholder = null where id = ${id}`),
    );
    // Two more claims whose runs die the same way.
    for (const [i, at] of [121_000, 242_000].entries()) {
      clock(at);
      expect((await runMutation(claimPreviewRetries, {})).map((f) => f.id)).toEqual([id]);
      expect((await row(t, id)).previewAttempts).toBe(i + 2);
    }
    clock(363_000);
    expect(await runMutation(claimPreviewRetries, {})).toEqual([]);
    t.published.length = 0;
    expect(await retryPreviews()).toBe(0);
    expect(await row(t, id)).toMatchObject({ previewState: "none", previewAttempts: 3 });
    expect(t.published).toEqual([
      { channels: [expect.stringMatching(/board:main$/)], origin: null },
    ]);
  });

  test("a preview left failed when its last run died is given up too", async () => {
    clock();
    const { t, ada } = await setup();
    const id = (await finished(t, ada, "dot.png", "image/png", await image("png", 8, 8))).id;
    await t.finishAfterWork();
    await ada.mutation(boardFns.post, {
      board: "main",
      channel: "general",
      text: "a picture",
      attachments: [id],
    });
    // Two tries failed and recorded it; the third was claimed and died before recording.
    await t.run((db) =>
      db.exec(sql`update files set preview_state = 'failed', preview_tried_at = ${T0}::bigint,
        preview_attempts = 3, preview_key = null, placeholder = null where id = ${id}`),
    );
    clock(60_000);
    expect(await runMutation(claimPreviewRetries, {})).toEqual([]);
    expect(await retryPreviews()).toBe(0);
    expect((await row(t, id)).previewState).toBe("failed");
    clock(121_000);
    t.published.length = 0;
    expect(await retryPreviews()).toBe(0);
    expect(await row(t, id)).toMatchObject({ previewState: "none", previewAttempts: 3 });
    expect(t.published).toHaveLength(1);
  });

  test("over 50 megapixels ends as none after one try", async () => {
    const { t, ada } = await setup();
    const big = new Uint8Array(
      await sharp({ create: { width: 7100, height: 7100, channels: 3, background: "#888" } })
        .png({ compressionLevel: 9 })
        .toBuffer(),
    );
    const id = (await finished(t, ada, "big.png", "image/png", big)).id;
    await t.finishAfterWork();
    expect(await row(t, id)).toMatchObject({ previewState: "none", previewAttempts: 1 });
  }, 60_000);

  test("a pending preview the first run never made is made by the minute job", async () => {
    clock();
    const { t, ada } = await setup();
    const id = (await finished(t, ada, "dot.png", "image/png", await image("png", 8, 8))).id;
    await t.finishAfterWork();
    // As if the work after the response never ran (the instance stopped first).
    await t.run((db) =>
      db.exec(sql`update files set preview_state = 'pending', preview_tried_at = null,
        preview_key = null, placeholder = null where id = ${id}`),
    );
    clock(60_000);
    expect(await retryPreviews()).toBe(0);
    clock(121_000);
    expect(await retryPreviews()).toBe(1);
    expect((await row(t, id)).previewState).toBe("ready");
  });

  test("a file deleted while its preview is made gets its preview purged too", async () => {
    clock();
    const { t, ada } = await setup();
    const put = t.files.put.bind(t.files);
    let deletedId = "";
    t.files.put = async (key, data, type) => {
      await put(key, data, type);
      // Its message was deleted and the purge ran while sharp worked.
      await t.run((db) =>
        db.exec(sql`update files set state = 'deleted', deleted_at = ${T0}::bigint,
          purged_at = ${T0}::bigint where id = ${deletedId}`),
      );
    };
    const id = await uploaded(t, ada, "dot.png", "image/png", await image("png", 8, 8));
    deletedId = id;
    await ada.action(files.finishUpload, { id });
    await t.finishAfterWork();
    expect(await row(t, id)).toMatchObject({
      state: "deleted",
      purgedAt: null,
      previewState: "pending",
    });
    expect(t.files.objects.has(`preview/${id}.webp`)).toBe(true);
    clock(31_000);
    await purgeDeletedFiles();
    expect(t.files.objects.has(`preview/${id}.webp`)).toBe(false);
    expect((await row(t, id)).purgedAt).toBe(T0 + 31_000);
  });

  test("a message of three images gets one board hint, when the last preview is made", async () => {
    clock();
    const { t, ada } = await setup();
    t.files.fail("get", 3);
    const ids: string[] = [];
    for (const name of ["a.png", "b.png", "c.png"]) {
      ids.push((await finished(t, ada, name, "image/png", await image("png", 8, 8))).id);
    }
    await t.finishAfterWork();
    await ada.mutation(boardFns.post, { board: "main", channel: "general", text: "three" });
    await t.run(async (db) => {
      for (const [position, id] of ids.entries()) {
        await db.exec(sql`insert into message_files (board_id, n, file_id, position, channel, root,
            shared_by, created_at)
          select id, 1, ${id}, ${position}, 'general', 1, 'user:ada', 0 from boards where key = 'main'`);
      }
    });
    t.published.length = 0;
    clock(61_000);
    expect(await retryPreviews()).toBe(3);
    expect(t.published).toHaveLength(1);
  });
});

describe("reading", () => {
  const access = (client: { subject: string }, id: string) =>
    runQuery(files.access, { id }, { identity: client });
  const bobId = { subject: "auth_bob" };

  test("only the uploader reads a file no message carries", async () => {
    const { t, ada } = await setup();
    const file = await finished(t, ada, "a.txt", "text/plain", bytes("abc"));
    const r = await row(t, file.id);
    expect(await access({ subject: "auth_ada" }, file.id)).toEqual({
      view: file,
      purpose: "attachment",
      key: r.key,
      previewKey: `preview/${file.id}.webp`,
    });
    await expect(access({ subject: "auth_bob" }, file.id)).rejects.toMatchObject(
      code("file_not_found"),
    );
    await expect(access({ subject: "auth_ada" }, "att_zzzzzzzzzzzzzzzz")).rejects.toMatchObject(
      code("file_not_found"),
    );
    await expect(access({ subject: "auth_ada" }, "../etc")).rejects.toMatchObject(
      code("file_not_found"),
    );
    await expect(runQuery(files.access, { id: file.id })).rejects.toMatchObject(
      code("unauthorized"),
    );
  });

  test("a pending or deleted file is not found, even for its uploader", async () => {
    const { t, ada } = await setup();
    const pending = (await start(ada, "a.txt", "text/plain", 3)).id;
    await expect(access({ subject: "auth_ada" }, pending)).rejects.toMatchObject(
      code("file_not_found"),
    );
    const ready = (await finished(t, ada, "b.txt", "text/plain", bytes("abc"))).id;
    await ada.mutation(files.discardUploads, { ids: [ready] });
    await expect(access({ subject: "auth_ada" }, ready)).rejects.toMatchObject(
      code("file_not_found"),
    );
  });

  test("a load-test person on another board is refused their file", async () => {
    const { t } = await setup();
    await addBoard(t, "load");
    const lt = await addPerson(t, "lt-0001");
    const id = (await finished(t, lt, "a.txt", "text/plain", bytes("abc"))).id;
    const loadId = await t.run(
      async (db) =>
        (await db.one<{ id: string }>(sql`select id from boards where key = 'load'`)).id,
    );
    await t.run((db) =>
      db.exec(sql`update people set load_board_id = ${loadId}::uuid,
        email = ${`lt-0001@${LOAD_TEST_DOMAIN}`} where handle = 'lt-0001'`),
    );
    await expect(access({ subject: "auth_lt-0001" }, id)).rejects.toMatchObject(
      code("file_not_found"),
    );
  });

  test("anyone signed in reads a profile photo, only as its preview", async () => {
    const { t } = await setup();
    const adaId = await personId(t, "ada");
    await t.run(async (db) => {
      await db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type, type,
          size, state, preview_state, uploaded_by, principal, created_at, ready_at)
        values ('att_aaaaaaaaaaaaaaaa', null, 'avatar', ${`avatar/${adaId}/att_aaaaaaaaaaaaaaaa`},
          'me.png', 'image/png', 'image/png', 10, 'ready', 'ready', 'user:ada', 'user:ada', 0, 0)`);
      await db.exec(
        sql`update people set avatar_file = 'att_aaaaaaaaaaaaaaaa' where handle = 'ada'`,
      );
    });
    const id = "att_aaaaaaaaaaaaaaaa";
    const preview = await runQuery(files.access, { id, preview: true }, { identity: bobId });
    expect(preview.purpose).toBe("avatar");
    await expect(access(bobId, id)).rejects.toMatchObject(code("file_not_found"));
    await expect(access({ subject: "auth_ada" }, id)).rejects.toMatchObject(code("file_not_found"));
  });
});

describe("the file jobs", () => {
  test("pending uploads go after 24 hours, with their objects", async () => {
    clock();
    const { t, ada } = await setup();
    const id = await uploaded(t, ada, "a.txt", "text/plain", bytes("abc"));
    const r = await row(t, id);
    clock(23 * 3600_000);
    expect(await expireUploads()).toBe(0);
    clock(24 * 3600_000 + 1);
    expect(await expireUploads()).toBe(1);
    expect((await row(t, id)).state).toBe("deleted");
    clock(24 * 3600_000 + 31_000);
    expect(await purgeDeletedFiles()).toBe(1);
    expect(t.files.objects.has(`incoming/${r.boardId}/${id}`)).toBe(false);
    expect(t.files.removed).toEqual(
      expect.arrayContaining([r.key, `preview/${id}.webp`, `incoming/${r.boardId}/${id}`]),
    );
  });

  test("a photo upload no person took is deleted after a day; one in use stays", async () => {
    clock();
    const { t } = await setup();
    const adaId = await personId(t, "ada");
    await t.run(async (db) => {
      for (const [id, name] of [
        ["att_aaaaaaaaaaaaaaaa", "used.png"],
        ["att_bbbbbbbbbbbbbbbb", "left.png"],
      ]) {
        await db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type,
            type, size, state, uploaded_by, principal, created_at, ready_at)
          values (${id}, null, 'avatar', ${`avatar/${adaId}/${id}`}, ${name}, 'image/png',
            'image/png', 10, 'ready', 'user:ada', 'user:ada', ${T0}::bigint, ${T0}::bigint)`);
      }
      await db.exec(
        sql`update people set avatar_file = 'att_aaaaaaaaaaaaaaaa' where handle = 'ada'`,
      );
    });
    expect(await expireUnattached()).toBe(0);
    clock(24 * 3600_000 + 1);
    expect(await expireUnattached()).toBe(1);
    expect((await row(t, "att_aaaaaaaaaaaaaaaa")).state).toBe("ready");
    expect((await row(t, "att_bbbbbbbbbbbbbbbb")).state).toBe("deleted");
  });

  test("deleted rows are forgotten a week after their purge", async () => {
    clock();
    const { t, ada } = await setup();
    const id = (await start(ada, "a.txt", "text/plain", 3)).id;
    await ada.mutation(files.discardUploads, { ids: [id] });
    clock(31_000);
    await purgeDeletedFiles();
    clock(31_000 + 7 * 24 * 3600_000);
    expect(await forgetFileRows()).toBe(0);
    clock(32_000 + 7 * 24 * 3600_000);
    expect(await forgetFileRows()).toBe(1);
    expect(await t.run((db) => db.maybe(sql`select id from files where id = ${id}`))).toBe(null);
  });

  test("a purge that S3 refuses is tried again the next minute", async () => {
    clock();
    const { t, ada } = await setup();
    const id = (await start(ada, "a.txt", "text/plain", 3)).id;
    await ada.mutation(files.discardUploads, { ids: [id] });
    clock(31_000);
    t.files.fail("remove");
    await expect(purgeDeletedFiles()).rejects.toThrow();
    expect((await row(t, id)).purgedAt).toBe(null);
    clock(91_000);
    expect(await purgeDeletedFiles()).toBe(1);
  });
});
