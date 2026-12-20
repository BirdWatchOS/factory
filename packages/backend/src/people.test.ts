// People: names, disabling, agent profiles and profile photos.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
import type { Actor, FileRow } from "./db/rows";
import { sql } from "./db/sql";
import * as files from "./files";
import { runQuery } from "./functions";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { LOAD_TEST_DOMAIN } from "./lib/people";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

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
    if (error instanceof BoardError) return error.data.code;
    throw error;
  }
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  return { t, toan, ana };
}

test("you can rename yourself; the new name shows everywhere it is read", async () => {
  const { toan, ana } = await setup();
  await ana.mutation(api.people.setName, { name: "  Ana Lima  " });
  expect((await ana.query(api.board.me, {}))?.name).toBe("Ana Lima");
  expect((await toan.query(api.people.list, {})).find((p) => p.handle === "ana")?.name).toBe(
    "Ana Lima",
  );
  expect(
    (await toan.query(api.board.mentionables, {})).find((r) => r.actor === "user:ana")?.name,
  ).toBe("Ana Lima");
  // Naming yourself by principal works too.
  await ana.mutation(api.people.setName, { name: "Ana", principal: "user:ana" });
  expect((await ana.query(api.board.me, {}))?.name).toBe("Ana");
});

test("an owner renames someone else; a member cannot", async () => {
  const { toan, ana } = await setup();
  await toan.mutation(api.people.setName, { name: "Ana B", principal: "user:ana" });
  expect((await ana.query(api.board.me, {}))?.name).toBe("Ana B");
  expect(
    await codeOf(ana.mutation(api.people.setName, { name: "Boss", principal: "user:toan" })),
  ).toBe("forbidden");
  expect((await toan.query(api.board.me, {}))?.name).toBe("Toan");
  expect(await codeOf(ana.mutation(api.people.setName, { name: "   " }))).toBe("invalid_request");
  expect(await codeOf(ana.mutation(api.people.setName, { name: "x".repeat(101) }))).toBe(
    "invalid_request",
  );
  expect(
    await codeOf(toan.mutation(api.people.setName, { name: "Nobody", principal: "user:nobody" })),
  ).toBe("not_found");
  expect(
    await codeOf(toan.mutation(api.people.setName, { name: "CI", principal: "service:ci" })),
  ).toBe("invalid_request");
});

/** A person token for this handle, as Settings > Tokens makes. */
async function personToken(t: Test, handle: string): Promise<string> {
  const token = `fpt_test-token-${handle}`;
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "laptop",
      principal: `user:${handle}`,
      hash: sha256Hex(token),
      hint: token.slice(-4),
      can: null,
      createdBy: `user:${handle}`,
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

test("an agent profile cannot take a person's handle", async () => {
  const { t } = await setup();
  const token = await personToken(t, "ana");
  const post = (profile: string) =>
    t.mutation(boardApi.post, {
      auth: { token, profile },
      board,
      channel: "general",
      text: "Hello",
    });
  expect(await codeOf(post("toan"))).toBe("conflict");
  expect(await codeOf(post("Toan"))).toBe("conflict");
  await post("claude");
  const actors = await t.run(async (db) => await db.many<Actor>(sql`select * from actors`));
  expect(actors.filter((a) => a.handle === "toan")).toHaveLength(1);
  // @toan still names exactly one actor.
  const { warnings } = await t.mutation(boardApi.post, {
    auth: { token, profile: null },
    board,
    channel: "general",
    text: "@toan look",
  });
  expect(warnings).toEqual([]);
});

test("a principal has at most 20 agent profiles; existing ones keep working", async () => {
  const { t } = await setup();
  const token = await personToken(t, "ana");
  const post = (profile: string) =>
    t.mutation(boardApi.post, {
      auth: { token, profile },
      board,
      channel: "general",
      text: `From ${profile}`,
    });
  for (let i = 1; i <= 20; i++) await post(`agent${i}`);
  expect(await codeOf(post("agent21"))).toBe("too_large");
  await post("agent7");
  const profiles = await t.run(
    async (db) => await db.many<Actor>(sql`select * from actors where principal = 'user:ana'`),
  );
  expect(profiles.filter((a) => a.profile !== null)).toHaveLength(20);
});

// ---------- profile photos ----------

/** A PNG `width` × `height`: red on the left half, blue on the right. */
async function halves(width: number, height: number): Promise<Uint8Array> {
  const half = Math.floor(width / 2);
  const red = await sharp({
    create: { width: half, height, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .png()
    .toBuffer();
  return new Uint8Array(
    await sharp({
      create: { width, height, channels: 3, background: { r: 0, g: 0, b: 255 } },
    })
      .composite([{ input: red, left: 0, top: 0 }])
      .png()
      .toBuffer(),
  );
}

/** Starts a photo upload and posts its bytes to the S3 fake. Returns the file ID. */
async function uploadPhoto(
  t: Test,
  client: TestClient,
  data: Uint8Array,
  name = "me.png",
  type = "image/png",
): Promise<string> {
  const started = await client.action(api.people.startPhoto, { name, type, size: data.length });
  if (started.state !== "pending") throw new Error("Expected a pending upload.");
  await t.files.upload(started.fields, data);
  return started.id;
}

const fileOf = (t: Test, id: string) =>
  t.run((db) => db.one<FileRow>(sql`select * from files where id = ${id}`));

const photoOf = (t: Test, handle: string) =>
  t.run(
    async (db) =>
      (
        await db.one<{ avatarFile: string | null }>(
          sql`select avatar_file from people where handle = ${handle}`,
        )
      ).avatarFile,
  );

/** The session file route's check for this person: the preview (?preview=1) or the original. */
const readPhoto = (handle: string, id: string, preview: boolean) =>
  runQuery(files.access, { id, preview }, { identity: { subject: `auth_${handle}` } });

/** The red, green and blue of the preview's middle pixel. */
async function middle(t: Test, id: string): Promise<number[]> {
  const preview = t.files.objects.get(`preview/${id}.webp`);
  if (!preview) throw new Error("No preview.");
  const { data, info } = await sharp(preview.bytes).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([256, 256]);
  const at = (128 * info.width + 128) * info.channels;
  return [data[at]!, data[at + 1]!, data[at + 2]!];
}

describe("profile photos", () => {
  test("only a PNG, JPEG, WebP or GIF of up to 10 MB starts", async () => {
    const { t, ana } = await setup();
    const start = (type: string, size: number) =>
      ana.action(api.people.startPhoto, { name: "me", type, size });
    expect(await codeOf(start("image/svg+xml", 100))).toBe("unsupported_type");
    expect(await codeOf(start("image/heic", 100))).toBe("unsupported_type");
    expect(await codeOf(start("image/png", 10_485_761))).toBe("too_large");
    expect(await codeOf(start("image/png", 0))).toBe("invalid_request");
    const started = await start("image/gif", 10_485_760);
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    // No board: the upload goes to incoming/people/, the final copy under the person's ID.
    expect(started.fields.key).toBe(`incoming/people/${started.id}`);
    const row = await fileOf(t, started.id);
    expect(row.purpose).toBe("avatar");
    expect(row.boardId).toBeNull();
  });

  test("setPhoto finishes the upload and makes the preview before it answers", async () => {
    const { t, toan, ana } = await setup();
    const id = await uploadPhoto(t, ana, await halves(200, 100));
    const before = t.published.length;
    expect(await ana.action(api.people.setPhoto, { file: id })).toBeNull();
    const row = await fileOf(t, id);
    expect(row.state).toBe("ready");
    expect(row.type).toBe("image/png");
    expect(row.previewState).toBe("ready");
    expect(row.placeholder).not.toBeNull();
    expect(t.files.objects.has(`preview/${id}.webp`)).toBe(true);
    // Only the crop is kept: the original goes once the preview is made.
    expect(t.files.objects.has(row.key)).toBe(false);
    expect(t.files.removed).toContain(row.key);
    expect(row.key).toMatch(/^avatar\/[0-9a-f-]+\/att_/);
    expect(await photoOf(t, "ana")).toBe(id);
    // Open tabs hear of it on the people channel.
    expect(
      t.published.slice(before).some((p) => p.channels.some((c) => c.includes("people"))),
    ).toBe(true);
    expect(await ana.query(api.people.photos, {})).toEqual({ photos: { "user:ana": id } });
    // Another person sees it too.
    expect((await toan.query(api.people.photos, {})).photos["user:ana"]).toBe(id);
  });

  test("the crop is applied, and refused outside the image", async () => {
    const { t, ana } = await setup();
    const right = await uploadPhoto(t, ana, await halves(200, 100));
    await ana.action(api.people.setPhoto, { file: right, crop: { x: 100, y: 0, size: 100 } });
    const [r, , b] = await middle(t, right);
    expect(b).toBeGreaterThan(200);
    expect(r).toBeLessThan(60);

    const left = await uploadPhoto(t, ana, await halves(200, 100));
    await ana.action(api.people.setPhoto, { file: left, crop: { x: 0, y: 0, size: 100 } });
    const [r2, , b2] = await middle(t, left);
    expect(r2).toBeGreaterThan(200);
    expect(b2).toBeLessThan(60);

    const outside = await uploadPhoto(t, ana, await halves(200, 100));
    expect(
      await codeOf(
        ana.action(api.people.setPhoto, { file: outside, crop: { x: 150, y: 0, size: 100 } }),
      ),
    ).toBe("invalid_request");
    expect(
      await codeOf(
        ana.action(api.people.setPhoto, { file: outside, crop: { x: 0, y: 0, size: 32 } }),
      ),
    ).toBe("invalid_request");
    // The photo stays the last one set.
    expect(await photoOf(t, "ana")).toBe(left);

    // A photo under 64 pixels takes a crop of its whole short side, and nothing smaller.
    const small = await uploadPhoto(t, ana, await halves(50, 30));
    expect(
      await codeOf(
        ana.action(api.people.setPhoto, { file: small, crop: { x: 0, y: 0, size: 20 } }),
      ),
    ).toBe("invalid_request");
    await ana.action(api.people.setPhoto, { file: small, crop: { x: 0, y: 0, size: 30 } });
    expect(await photoOf(t, "ana")).toBe(small);
    const [r3, , b3] = await middle(t, small);
    expect(r3).toBeGreaterThan(200);
    expect(b3).toBeLessThan(60);
  });

  test("replacing a photo deletes the old one; removing deletes it too", async () => {
    const { t, ana } = await setup();
    const first = await uploadPhoto(t, ana, await halves(80, 80));
    await ana.action(api.people.setPhoto, { file: first });
    const second = await uploadPhoto(t, ana, await halves(90, 90));
    await ana.action(api.people.setPhoto, { file: second });
    await t.finishAfterWork();
    expect(await photoOf(t, "ana")).toBe(second);
    const old = await fileOf(t, first);
    expect(old.state).toBe("deleted");
    expect(old.purgedAt).not.toBeNull();
    expect(t.files.removed).toContain(`preview/${first}.webp`);
    expect(t.files.removed).toContain(old.key);

    // Setting the photo you already have changes nothing.
    await ana.action(api.people.setPhoto, { file: second });
    expect((await fileOf(t, second)).state).toBe("ready");

    await ana.action(api.people.setPhoto, { file: null });
    await t.finishAfterWork();
    expect(await photoOf(t, "ana")).toBeNull();
    expect((await fileOf(t, second)).state).toBe("deleted");
    expect(await ana.query(api.people.photos, {})).toEqual({ photos: {} });
    // Removing with no photo is no error.
    expect(await ana.action(api.people.setPhoto, { file: null })).toBeNull();
  });

  test("a file that is not an image, or someone else's upload, is refused", async () => {
    const { t, toan, ana } = await setup();
    const text = new TextEncoder().encode("not a picture at all");
    const fake = await uploadPhoto(t, ana, text, "me.png", "image/png");
    expect(await codeOf(ana.action(api.people.setPhoto, { file: fake }))).toBe("unsupported_type");
    expect(await photoOf(t, "ana")).toBeNull();
    // The refused upload is deleted at once, so nobody can read it.
    await t.finishAfterWork();
    expect((await fileOf(t, fake)).state).toBe("deleted");
    expect(await codeOf(readPhoto("toan", fake, true))).toBe("file_not_found");

    const mine = await uploadPhoto(t, ana, await halves(80, 80));
    expect(await codeOf(toan.action(api.people.setPhoto, { file: mine }))).toBe("file_not_found");
    expect(await photoOf(t, "toan")).toBeNull();
    // An attachment never becomes a photo.
    expect(await codeOf(ana.action(api.people.setPhoto, { file: "att_aaaaaaaaaaaaaaaa" }))).toBe(
      "file_not_found",
    );
  });

  test("others read only a photo's preview: never the original, its name or an untaken upload", async () => {
    const { t, toan, ana } = await setup();
    const id = await uploadPhoto(t, ana, await halves(400, 200), "IMG_0001.jpg");
    // Before it is anyone's photo, nobody reads it, not even as a preview.
    expect(await codeOf(readPhoto("toan", id, true))).toBe("file_not_found");
    await ana.action(api.people.setPhoto, { file: id, crop: { x: 0, y: 0, size: 100 } });
    expect((await readPhoto("toan", id, true)).previewKey).toBe(`preview/${id}.webp`);
    // The original (the session file route without ?preview=1, ?link=1 and ?download=1) and the
    // file page are not found, for others and for the person alike.
    for (const handle of ["toan", "ana"]) {
      expect(await codeOf(readPhoto(handle, id, false))).toBe("file_not_found");
    }
    expect(await codeOf(toan.query(files.describe, { id }))).toBe("file_not_found");
    expect(await codeOf(ana.query(files.describe, { id }))).toBe("file_not_found");
  });

  test("disabling a person hides their photo until they are restored", async () => {
    const { t, toan, ana } = await setup();
    const id = await uploadPhoto(t, ana, await halves(80, 80));
    await ana.action(api.people.setPhoto, { file: id });
    const before = t.published.length;
    await toan.mutation(api.people.setDisabled, { handle: "ana", disabled: true });
    expect(
      t.published.slice(before).some((p) => p.channels.some((c) => c.includes("people"))),
    ).toBe(true);
    expect(await toan.query(api.people.photos, {})).toEqual({ photos: {} });
    expect(await codeOf(readPhoto("toan", id, true))).toBe("file_not_found");
    // The photo is kept: restoring the person brings it back.
    await toan.mutation(api.people.setDisabled, { handle: "ana", disabled: false });
    expect(await toan.query(api.people.photos, {})).toEqual({ photos: { "user:ana": id } });
    expect((await readPhoto("toan", id, true)).purpose).toBe("avatar");
  });

  test("load-test people have no photos, and photos leaves them out", async () => {
    const { t, ana } = await setup();
    await addBoard(t, "load");
    const lt = await addPerson(t, "lt-0001");
    await t.run((db) =>
      db.exec(sql`update people set load_board_id = (select id from boards where key = 'load'),
        email = ${`lt-0001@${LOAD_TEST_DOMAIN}`} where handle = 'lt-0001'`),
    );
    expect(
      await codeOf(lt.action(api.people.startPhoto, { name: "a.png", type: "image/png", size: 9 })),
    ).toBe("invalid_request");
    expect(await codeOf(lt.action(api.people.setPhoto, { file: null }))).toBe("invalid_request");

    // A photo set on a load-test person behind the functions' back is still left out.
    const id = await uploadPhoto(t, ana, await halves(80, 80));
    await ana.action(api.people.setPhoto, { file: id });
    await t.run((db) =>
      db.exec(sql`update people set avatar_file = ${id} where handle = 'lt-0001'`),
    );
    expect(await ana.query(api.people.photos, {})).toEqual({ photos: { "user:ana": id } });
    expect(await lt.query(api.people.photos, {})).toEqual({ photos: {} });
  });

  test("a photo upload is refused when files are not set up", async () => {
    const t = await newTest({ files: null });
    await addBoard(t);
    const ana = await addPerson(t, "ana");
    expect(
      await codeOf(
        ana.action(api.people.startPhoto, { name: "a.png", type: "image/png", size: 9 }),
      ),
    ).toBe("files_not_set_up");
    expect(await codeOf(ana.action(api.people.setPhoto, { file: "att_aaaaaaaaaaaaaaaa" }))).toBe(
      "files_not_set_up",
    );
  });
});
