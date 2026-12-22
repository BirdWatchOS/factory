// Channel membership and private channels: who is in a channel, who can see it, and that a
// private channel leaks nothing to people outside it, through any public function.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
import { BoardError } from "./lib/errors";
import { sql } from "./db/sql";
import * as boardFns from "./board";
import * as apiFns from "./boardApi";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest, legacyTask, type Test } from "./test/setup";

const board = "main";
const SECRET = "CLASSIFIED";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + 24 * 60 * 60 * 1000);
});
afterEach(() => {
  vi.useRealTimers();
});

type Outcome = { ok: unknown } | { code: string };

async function outcome(promise: Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: await promise };
  } catch (error) {
    if (error instanceof BoardError) return { code: (error.data as { code: string }).code };
    throw error;
  }
}

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  const out = await outcome(promise);
  return "code" in out ? out.code : null;
}

async function addToken(
  t: Test,
  principal: string,
  can?: Array<{ channel: string; can: Array<"read" | "post" | "react" | "label" | "manage"> }>,
): Promise<string> {
  const service = principal.startsWith("service:");
  const token = (service ? "fsk_" : "fpt_") + principal.replace(/\W/g, "_");
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: service ? "service" : "person",
      name: principal.slice(principal.indexOf(":") + 1),
      principal,
      hash: sha256Hex(token),
      hint: "test",
      can: service ? (can ?? []) : null,
      createdBy: "user:toan",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  const bo = await addPerson(t, "bo", "member", "Bo");
  const cy = await addPerson(t, "cy", "member", "Cy");
  return { t, toan, ana, bo, cy };
}

const sidebarPaths = async (who: { query: Test["query"] }) =>
  (await who.query(api.board.sidebar, { board })).channels.map((c) => c.path);

describe("everyone channels", () => {
  test("a bare create and a post make everyone channels; tasks make none", async () => {
    const { toan, ana, bo } = await setup();
    await toan.mutation(api.board.createChannel, { board, path: "general" });
    await ana.mutation(api.board.post, { board, channel: "random", text: "hi" });
    await ana.mutation(api.board.createTask, { board, title: "do it" });
    for (const who of [toan, ana, bo]) {
      expect(await sidebarPaths(who)).toEqual(["general", "random"]);
    }
    const info = await bo.query(api.board.channelInfo, { board, path: "general" });
    expect(info?.membership).toEqual({
      isMember: true,
      kind: "everyone",
      visibility: "public",
      memberCount: 4,
      openTo: null,
    });
    expect(info?.rights).toMatchObject({ join: false, leave: false, limitToMembers: false });
    expect(
      (await toan.query(api.board.channelInfo, { board, path: "general" }))?.rights.limitToMembers,
    ).toBe(true);
    expect(await codeOf(bo.mutation(api.board.leaveChannel, { board, path: "general" }))).toBe(
      "invalid_request",
    );
    // Joining an everyone channel changes nothing.
    const joined = await bo.mutation(api.board.joinChannel, { board, path: "general" });
    expect(joined.membership.kind).toBe("everyone");
    const members = await bo.query(api.board.channelMembers, { board, path: "general" });
    expect(members?.kind).toBe("everyone");
    expect(members?.members.map((m) => m.handle)).toEqual(["ana", "bo", "cy", "toan"]);
  });

  test("an existing path: a bare create returns it, any option is a conflict", async () => {
    const { toan, ana } = await setup();
    await toan.mutation(api.board.createChannel, { board, path: "general", topic: "Chat" });
    const again = await ana.mutation(api.board.createChannel, { board, path: "general" });
    expect(again).toMatchObject({ path: "general", kind: "everyone", topic: "Chat" });
    expect(
      await codeOf(
        ana.mutation(api.board.createChannel, { board, path: "general", visibility: "private" }),
      ),
    ).toBe("conflict");
    expect(
      await codeOf(ana.mutation(api.board.createChannel, { board, path: "general", topic: "x" })),
    ).toBe("conflict");
  });

  test("an owner limits an everyone channel to members; then people can leave", async () => {
    const { t, toan, ana, bo } = await setup();
    await toan.mutation(api.board.createChannel, { board, path: "general" });
    await toan.mutation(api.people.setDisabled, { handle: "cy", disabled: true });
    expect(
      await codeOf(
        ana.mutation(api.board.updateChannel, { board, path: "general", limitToMembers: true }),
      ),
    ).toBe("forbidden");
    const info = await toan.mutation(api.board.updateChannel, {
      board,
      path: "general",
      limitToMembers: true,
    });
    // Disabled people keep a row, so the channel is still theirs if they come back.
    expect(info.membership).toMatchObject({
      kind: "members",
      visibility: "public",
      memberCount: 4,
    });
    const rows = await t.run(
      async (db) => await db.many<{ principal: string }>(sql`select * from channel_members`),
    );
    expect(rows.map((r) => r.principal).sort()).toEqual([
      "user:ana",
      "user:bo",
      "user:cy",
      "user:toan",
    ]);
    // Owners see disabled people in the list; members do not.
    expect(
      (await toan.query(api.board.channelMembers, { board, path: "general" }))?.members,
    ).toHaveLength(4);
    expect(
      (await ana.query(api.board.channelMembers, { board, path: "general" }))?.members,
    ).toHaveLength(3);
    await bo.mutation(api.board.leaveChannel, { board, path: "general" });
    expect(await sidebarPaths(bo)).toEqual([]);
    expect(await sidebarPaths(ana)).toEqual(["general"]);
    // A public channel: bo still reads and posts, and can join back.
    await bo.mutation(api.board.post, { board, channel: "general", text: "still here" });
    const back = await bo.mutation(api.board.joinChannel, { board, path: "general" });
    expect(back.membership).toMatchObject({ isMember: true, memberCount: 4 });
  });
});

describe("members-only channels", () => {
  test("a new public channel holds its creator and the people added; others browse and join", async () => {
    const { toan, ana, bo } = await setup();
    const made = await ana.mutation(api.board.createChannel, {
      board,
      path: "design",
      visibility: "public",
      members: ["user:toan"],
      topic: "  Pixels  ",
    });
    expect(made).toMatchObject({ kind: "members", visibility: "public", topic: "Pixels" });
    expect(await sidebarPaths(ana)).toEqual(["design"]);
    expect(await sidebarPaths(toan)).toEqual(["design"]);
    expect(await sidebarPaths(bo)).toEqual([]);
    const browse = await bo.query(api.board.browseChannels, { board });
    expect(browse.channels).toEqual([
      expect.objectContaining({ path: "design", isMember: false, memberCount: 2, kind: "members" }),
    ]);
    const info = await bo.query(api.board.channelInfo, { board, path: "design" });
    expect(info?.rights).toMatchObject({
      post: true,
      join: true,
      leave: false,
      addMembers: false,
      removeMembers: false,
      edit: false,
    });
    // Not a member, but a public channel: bo reads and posts without joining.
    await ana.mutation(api.board.post, { board, channel: "design", text: "Kickoff" });
    await bo.mutation(api.board.post, { board, channel: "design", text: "Hello" });
    expect((await bo.query(api.board.threads, { board, channel: "design" })).threads).toHaveLength(
      2,
    );
    expect(
      await codeOf(bo.mutation(api.board.updateChannel, { board, path: "design", topic: "x" })),
    ).toBe("forbidden");
    const joined = await bo.mutation(api.board.joinChannel, { board, path: "design" });
    expect(joined.membership).toMatchObject({ isMember: true, memberCount: 3 });
    expect(joined.rights).toMatchObject({ leave: true, addMembers: true, removeMembers: false });
    expect(await sidebarPaths(bo)).toEqual(["design"]);
    const members = await bo.query(api.board.channelMembers, { board, path: "design" });
    expect(members?.members.map((m) => [m.handle, m.creator, m.addedBy])).toEqual([
      ["ana", true, "user:ana"],
      ["bo", false, "user:bo"],
      ["toan", false, "user:ana"],
    ]);
  });

  test("members add people; only managers remove others; anyone may leave", async () => {
    const { toan, ana, bo, cy } = await setup();
    await ana.mutation(api.board.createChannel, { board, path: "ops", visibility: "private" });
    const added = await ana.mutation(api.board.addMembers, {
      board,
      path: "ops",
      members: ["user:bo", "user:bo+claude", "user:ana"],
    });
    expect(added).toEqual({ added: ["user:bo"], already: ["user:ana"], noAccess: [] });
    expect(
      await codeOf(
        ana.mutation(api.board.addMembers, { board, path: "ops", members: ["user:nobody"] }),
      ),
    ).toBe("invalid_request");
    // bo is a member, not a manager: he adds people but removes nobody.
    await bo.mutation(api.board.addMembers, { board, path: "ops", members: ["user:cy"] });
    expect(
      await codeOf(bo.mutation(api.board.removeMember, { board, path: "ops", member: "user:cy" })),
    ).toBe("forbidden");
    await ana.mutation(api.board.removeMember, { board, path: "ops", member: "user:cy" });
    expect(await cy.query(api.board.channelInfo, { board, path: "ops" })).toBeNull();
    // A board owner outside a private channel cannot see it, so cannot manage it either.
    expect(
      await codeOf(
        toan.mutation(api.board.removeMember, { board, path: "ops", member: "user:bo" }),
      ),
    ).toBe("channel_not_found");
    // Removing yourself is leaving.
    await bo.mutation(api.board.removeMember, { board, path: "ops", member: "user:bo" });
    expect(await bo.query(api.board.channelInfo, { board, path: "ops" })).toBeNull();
  });

  test("the last active member of a private channel cannot leave", async () => {
    const { toan, ana } = await setup();
    await ana.mutation(api.board.createChannel, {
      board,
      path: "hr",
      visibility: "private",
      members: ["user:bo"],
    });
    expect((await ana.query(api.board.channelInfo, { board, path: "hr" }))?.rights.leave).toBe(
      true,
    );
    await toan.mutation(api.people.setDisabled, { handle: "bo", disabled: true });
    expect((await ana.query(api.board.channelInfo, { board, path: "hr" }))?.rights.leave).toBe(
      false,
    );
    expect(await codeOf(ana.mutation(api.board.leaveChannel, { board, path: "hr" }))).toBe(
      "last_member",
    );
  });

  test("visibility: only managers change it; made public, everyone reads its history", async () => {
    const { toan, ana, bo } = await setup();
    await ana.mutation(api.board.createChannel, {
      board,
      path: "plans",
      visibility: "private",
      members: ["user:bo"],
    });
    await ana.mutation(api.board.post, { board, channel: "plans", text: "Roadmap" });
    expect(
      await codeOf(
        bo.mutation(api.board.updateChannel, { board, path: "plans", visibility: "public" }),
      ),
    ).toBe("forbidden");
    expect(
      (await bo.query(api.board.channelInfo, { board, path: "plans" }))?.rights.changeVisibility,
    ).toBe(false);
    // Members edit the topic.
    const edited = await bo.mutation(api.board.updateChannel, {
      board,
      path: "plans",
      topic: "Next quarter",
      description: "What we build next.",
    });
    expect(edited).toMatchObject({ topic: "Next quarter", description: "What we build next." });
    expect(await toan.query(api.board.channelInfo, { board, path: "plans" })).toBeNull();
    await ana.mutation(api.board.updateChannel, { board, path: "plans", visibility: "public" });
    const thread = await toan.query(api.board.threads, { board, channel: "plans" });
    expect(thread.threads.map((x) => x.root.text)).toEqual(["Roadmap"]);
    const activity = await toan.query(api.board.activity, { board, channel: "plans" });
    expect(activity.rows.map((r) => r.event.type)).toContain("channel.updated");
    // Clearing the topic.
    const cleared = await ana.mutation(api.board.updateChannel, {
      board,
      path: "plans",
      topic: null,
    });
    expect(cleared.topic).toBeNull();
    // An everyone channel must be limited to members before it can be private.
    await toan.mutation(api.board.createChannel, { board, path: "general" });
    expect(
      await codeOf(
        toan.mutation(api.board.updateChannel, { board, path: "general", visibility: "private" }),
      ),
    ).toBe("invalid_request");
    const locked = await toan.mutation(api.board.updateChannel, {
      board,
      path: "general",
      limitToMembers: true,
      visibility: "private",
    });
    expect(locked.membership).toMatchObject({
      kind: "members",
      visibility: "private",
      memberCount: 4,
    });
  });
});

test("a replayed post into a channel you lost shows nothing, and marks skip missing channels", async () => {
  const { t, ana, bo } = await setup();
  await ana.mutation(api.board.createChannel, {
    board,
    path: "vault",
    visibility: "private",
    members: ["user:bo"],
  });
  const send = { board, channel: "vault", text: "mine", idempotencyKey: "k1" };
  await bo.mutation(api.board.post, send);
  expect((await bo.mutation(api.board.post, send)).replayed).toBe(true);
  await ana.mutation(api.board.removeMember, { board, path: "vault", member: "user:bo" });
  expect(await codeOf(bo.mutation(api.board.post, send))).toBe("message_not_found");
  expect(
    await bo.mutation(api.board.markChannelRead, { board, channel: "nowhere", through: 1 }),
  ).toBeNull();
  const marks = await t.run(
    async (db) => await db.many<{ channel: string }>(sql`select * from channel_reads`),
  );
  expect(marks.map((m) => m.channel)).not.toContain("nowhere");
});

describe("sub-channels", () => {
  test("a private channel hides everything under it, and members must be in it first", async () => {
    const { toan, ana, bo } = await setup();
    await ana.mutation(api.board.createChannel, {
      board,
      path: "eng",
      visibility: "private",
      members: ["user:bo"],
    });
    // A bare sub-channel is an everyone channel, open to eng's members.
    await ana.mutation(api.board.post, { board, channel: "eng/db", text: "Schema" });
    const info = await bo.query(api.board.channelInfo, { board, path: "eng/db" });
    // Its people are eng's members.
    expect(info?.membership).toMatchObject({ kind: "everyone", openTo: "eng", memberCount: 2 });
    const people = await bo.query(api.board.channelMembers, { board, path: "eng/db" });
    expect(people?.members.map((m) => m.handle)).toEqual(["ana", "bo"]);
    expect(await toan.query(api.board.channelInfo, { board, path: "eng/db" })).toBeNull();
    expect((await ana.query(api.board.channelInfo, { board, path: "eng" }))?.subChannels).toBe(1);
    expect(
      await codeOf(toan.mutation(api.board.post, { board, channel: "eng/x", text: "hi" })),
    ).toBe("channel_not_found");
    expect(await codeOf(toan.mutation(api.board.createChannel, { board, path: "eng/x" }))).toBe(
      "channel_not_found",
    );
    // A members-only sub-channel takes only people already in eng.
    await ana.mutation(api.board.createChannel, { board, path: "eng/sec", visibility: "private" });
    expect(
      await codeOf(
        ana.mutation(api.board.addMembers, { board, path: "eng/sec", members: ["user:toan"] }),
      ),
    ).toBe("invalid_request");
    await ana.mutation(api.board.addMembers, { board, path: "eng/sec", members: ["user:bo"] });
    // Losing eng also loses eng/sec.
    await ana.mutation(api.board.removeMember, { board, path: "eng", member: "user:bo" });
    await ana.mutation(api.board.addMembers, { board, path: "eng", members: ["user:bo"] });
    expect(await bo.query(api.board.channelInfo, { board, path: "eng/sec" })).toBeNull();
    expect(await bo.query(api.board.channelInfo, { board, path: "eng/db" })).not.toBeNull();
  });

  test("private needs an empty subtree on create, and an owner to change", async () => {
    const { toan, ana } = await setup();
    await ana.mutation(api.board.post, { board, channel: "team/notes", text: "x" });
    expect(
      await codeOf(
        ana.mutation(api.board.createChannel, { board, path: "team", visibility: "private" }),
      ),
    ).toBe("conflict");
    await ana.mutation(api.board.createChannel, {
      board,
      path: "team",
      visibility: "public",
      members: ["user:toan"],
    });
    expect(
      (await ana.query(api.board.channelInfo, { board, path: "team" }))?.rights.changeVisibility,
    ).toBe(false);
    expect(
      await codeOf(
        ana.mutation(api.board.updateChannel, { board, path: "team", visibility: "private" }),
      ),
    ).toBe("forbidden");
    await toan.mutation(api.board.updateChannel, { board, path: "team", visibility: "private" });
    expect(await ana.query(api.board.channelInfo, { board, path: "team/notes" })).not.toBeNull();
  });
});

describe("agents, services and mentions", () => {
  test("an agent profile uses its person's memberships", async () => {
    const { t, ana } = await setup();
    await ana.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
    const token = await addToken(t, "user:ana");
    const auth = { token, profile: "claude" };
    const posted = await t.mutation(boardApi.post, {
      auth,
      board,
      channel: "vault",
      text: "from the agent",
    });
    expect(posted.message.author.actor).toBe("user:ana+claude");
    const info = await t.query(boardApi.channelInfo, { auth, board, path: "vault" });
    expect(info?.membership.isMember).toBe(true);
    const topic = await t.mutation(boardApi.updateChannel, {
      auth,
      board,
      path: "vault",
      topic: "Agent notes",
    });
    expect(topic.topic).toBe("Agent notes");
  });

  test("a service needs membership and a grant in a private channel", async () => {
    const { t, ana } = await setup();
    await ana.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
    await ana.mutation(api.board.post, { board, channel: "vault", text: "inside" });
    const ci = await addToken(t, "service:ci", [{ channel: "*", can: ["read", "post"] }]);
    const narrow = await addToken(t, "service:narrow", [{ channel: "ci/", can: ["read"] }]);
    const auth = { token: ci, profile: null };
    expect(await t.query(boardApi.channelInfo, { auth, board, path: "vault" })).toBeNull();
    expect(
      await codeOf(t.mutation(boardApi.post, { auth, board, channel: "vault", text: "x" })),
    ).toBe("channel_not_found");
    const added = await ana.mutation(api.board.addMembers, {
      board,
      path: "vault",
      members: ["service:ci", "service:narrow"],
    });
    expect(added.noAccess).toEqual(["service:narrow"]);
    const threads = await t.query(boardApi.threads, { auth, board, channel: "vault" });
    expect(threads.threads).toHaveLength(1);
    await t.mutation(boardApi.post, { auth, board, channel: "vault", text: "from ci" });
    expect(
      (await t.query(boardApi.threads, { auth: { token: narrow, profile: null }, board })).threads,
    ).toHaveLength(0);
    const list = await ana.query(api.board.channelMembers, { board, path: "vault" });
    expect(list?.members.find((m) => m.principal === "service:narrow")?.noAccess).toBe(true);
    // Revoking the service's last key takes it out of every channel.
    const keyId = await t.run(
      async (db) =>
        (await db.one<{ id: string }>(sql`select id from tokens where principal = 'service:ci'`))
          .id,
    );
    const toan = t.withIdentity({ subject: "auth_toan", name: "Toan" });
    await toan.mutation(api.people.revokeToken, { id: keyId });
    const after = await ana.query(api.board.channelMembers, { board, path: "vault" });
    expect(after?.members.map((m) => m.principal).sort()).toEqual(["service:narrow", "user:ana"]);
    expect(
      (await ana.query(api.board.channelInfo, { board, path: "vault" }))?.membership.memberCount,
    ).toBe(2);
  });

  test("a mention of someone outside a private channel reaches no inbox", async () => {
    const { t, ana, bo } = await setup();
    await ana.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
    const posted = await ana.mutation(api.board.post, {
      board,
      channel: "vault",
      text: "@bo look",
    });
    expect(posted.notInChannel).toEqual(["user:bo"]);
    expect((await bo.query(api.board.inbox, { board })).mentions).toHaveLength(0);
    const rows = await t.run(async (db) => await db.many(sql`select * from mentions`));
    expect(rows).toHaveLength(0);
    // A public members-only channel: bo can read it, so he is told.
    await ana.mutation(api.board.createChannel, { board, path: "open", visibility: "public" });
    const open = await ana.mutation(api.board.post, { board, channel: "open", text: "@bo look" });
    expect(open.notInChannel).toBeUndefined();
    expect((await bo.query(api.board.inbox, { board })).mentions).toHaveLength(1);
  });

  test("a removed service no longer reads or changes a private task", async () => {
    const { t, ana } = await setup();
    await ana.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
    const ci = await addToken(t, "service:ci", [{ channel: "*", can: ["read", "post", "label"] }]);
    await ana.mutation(api.board.addMembers, { board, path: "vault", members: ["service:ci"] });
    const task = await legacyTask(t, "user:ana", "vault", "secret work");
    const auth = { token: ci, profile: null };
    const moved = await t.mutation(boardApi.updateTask, {
      auth,
      board,
      id: task.id,
      status: "in_progress",
    });
    expect(moved.text).toBe("secret work");
    // A service is never assigned for starting a task: only people are.
    expect(moved.task?.assignee).toBeNull();
    await ana.mutation(api.board.removeMember, { board, path: "vault", member: "service:ci" });
    expect(
      await codeOf(t.mutation(boardApi.updateTask, { auth, board, id: task.id, status: "done" })),
    ).toBe("message_not_found");
  });
});

describe("a private channel leaks nothing", () => {
  /**
   * ana and cy share the private channel vault, with a sub-channel, a thread, a task, a
   * reaction, a label and a mention of toan. A public task in general needs the vault task.
   * Then the board owner (not a member), the owner's personal token with an agent profile,
   * and a service key with every permission on * call every public function.
   */
  async function privateBoard() {
    const s = await setup();
    const { t, ana, cy } = s;
    await ana.mutation(api.board.createChannel, {
      board,
      path: "vault",
      visibility: "private",
      members: ["user:cy"],
      topic: SECRET + " topic",
    });
    const start = await t.run(async (db) => {
      const b = await db.one<{ key: string }>(sql`select key from boards limit 1`);
      return `${b.key}:0`;
    });
    const root = (
      await ana.mutation(api.board.post, { board, channel: "vault", text: SECRET + " root @toan" })
    ).message;
    const reply = (
      await cy.mutation(api.board.post, { board, re: root.id, text: SECRET + " reply" })
    ).message;
    await cy.mutation(api.board.react, { board, id: root.id, emoji: "eyes" });
    await ana.mutation(api.board.labels, { board, id: root.id, set: { kind: "secret" } });
    await ana.mutation(api.board.post, { board, channel: "vault/inner", text: SECRET + " inner" });
    const task = await legacyTask(t, "user:ana", "vault", SECRET + " task");
    await ana.mutation(api.board.post, { board, channel: "general", text: "Public discussion" });
    const open = (
      await ana.mutation(api.board.createTask, {
        board,
        title: "Public task",
        links: [root.id],
        blockedBy: [task.id],
      })
    ).task;
    expect(open.task?.blockedBy).toEqual([{ id: task.id, status: "todo" }]);
    // A file in vault, named after the secret.
    const bytes = new TextEncoder().encode(SECRET);
    const started = await ana.action(api.files.startUpload, {
      board,
      name: `${SECRET}.txt`,
      type: "text/plain",
      size: bytes.length,
    });
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    await t.files.upload(started.fields, bytes);
    const { file } = await ana.action(api.files.finishUpload, { id: started.id });
    await ana.mutation(api.board.post, {
      board,
      channel: "vault",
      text: SECRET + " file",
      attachments: [file.id],
    });
    return { ...s, start, root, reply, task, open, file };
  }

  type Call = (x: Awaited<ReturnType<typeof privateBoard>>) => Promise<unknown>;

  /** Every public viewer function, as the owner who is not in vault. */
  function viewerCalls(): Record<string, Call> {
    const v = (x: Awaited<ReturnType<typeof privateBoard>>) => x.toan;
    return {
      me: (x) => v(x).query(api.board.me, {}),
      boards: (x) => v(x).query(api.board.boards, {}),
      actors: (x) => v(x).query(api.board.actors, {}),
      createBoard: (x) => v(x).mutation(api.board.createBoard, { name: "other" }),
      createChannel: async (x) => {
        expect(await codeOf(v(x).mutation(api.board.createChannel, { board, path: "vault" }))).toBe(
          "conflict",
        );
        expect(
          await codeOf(v(x).mutation(api.board.createChannel, { board, path: "vault/new" })),
        ).toBe("channel_not_found");
        return await v(x).mutation(api.board.createChannel, {
          board,
          path: "vault",
          visibility: "public",
        });
      },
      updateChannel: (x) =>
        v(x).mutation(api.board.updateChannel, { board, path: "vault", topic: "x" }),
      addMembers: (x) =>
        v(x).mutation(api.board.addMembers, { board, path: "vault", members: ["user:toan"] }),
      removeMember: (x) =>
        v(x).mutation(api.board.removeMember, { board, path: "vault", member: "user:cy" }),
      joinChannel: (x) => v(x).mutation(api.board.joinChannel, { board, path: "vault" }),
      leaveChannel: (x) => v(x).mutation(api.board.leaveChannel, { board, path: "vault" }),
      channelMembers: (x) => v(x).query(api.board.channelMembers, { board, path: "vault" }),
      browseChannels: (x) => v(x).query(api.board.browseChannels, { board }),
      post: async (x) => {
        expect(
          await codeOf(v(x).mutation(api.board.post, { board, re: x.root.id, text: "hi" })),
        ).toBe("message_not_found");
        return await v(x).mutation(api.board.post, { board, channel: "vault", text: "hi" });
      },
      edit: (x) => v(x).mutation(api.board.edit, { board, id: x.root.id, text: "x" }),
      remove: (x) => v(x).mutation(api.board.remove, { board, id: x.reply.id }),
      react: (x) => v(x).mutation(api.board.react, { board, id: x.root.id, emoji: "eyes" }),
      labels: (x) => v(x).mutation(api.board.labels, { board, id: x.root.id, set: { a: "b" } }),
      link: (x) => v(x).mutation(api.board.link, { board, from: x.open.id, to: x.root.id }),
      unlink: (x) => v(x).mutation(api.board.unlink, { board, from: x.open.id, to: x.root.id }),
      // Through the private thread linked to a public task, and the private roots as recent.
      // Then from the private thread itself, which links to a public thread with a public task.
      linkSuggestions: async (x) => {
        const out = await v(x).query(api.board.linkSuggestions, {
          board,
          root: x.open.id,
          recent: [x.root.id, x.reply.id, x.task.id],
        });
        expect(out).toEqual({ recent: [], related: [] });
        const middle = (
          await x.ana.mutation(api.board.post, { board, channel: "general", text: "Middle" })
        ).message;
        await x.ana.mutation(api.board.link, { board, from: x.root.id, to: middle.id });
        await x.ana.mutation(api.board.createTask, {
          board,
          title: "Linked to the middle",
          links: [middle.id],
        });
        expect(
          (await x.ana.query(api.board.linkSuggestions, { board, root: x.root.id })).related,
        ).toHaveLength(1);
        const fromPrivate = await v(x).query(api.board.linkSuggestions, {
          board,
          root: x.root.id,
        });
        expect(fromPrivate).toEqual({ recent: [], related: [] });
        return fromPrivate;
      },
      createTask: (x) =>
        v(x).mutation(api.board.createTask, { board, title: "x", links: [x.root.id] }),
      updateTask: (x) =>
        v(x).mutation(api.board.updateTask, { board, id: x.task.id, status: "done" }),
      setBlockers: async (x) => {
        expect(
          await codeOf(
            v(x).mutation(api.board.setBlockers, { board, id: x.open.id, add: [x.task.id] }),
          ),
        ).toBe("invalid_needs");
        return await v(x).mutation(api.board.setBlockers, { board, id: x.task.id, add: [] });
      },
      updateTasks: (x) =>
        v(x).mutation(api.board.updateTasks, {
          board,
          updates: [{ id: x.task.id, status: "done" }],
        }),
      threads: (x) => v(x).query(api.board.threads, { board, channel: "vault" }),
      thread: (x) => v(x).query(api.board.thread, { board, id: x.reply.id }),
      tasks: (x) => v(x).query(api.board.tasks, { board, status: "all" }),
      activity: (x) => v(x).query(api.board.activity, { board, all: true }),
      inbox: (x) => v(x).query(api.board.inbox, { board }),
      channelInfo: async (x) => {
        expect(await v(x).query(api.board.channelInfo, { board, path: "vault/inner" })).toBeNull();
        return await v(x).query(api.board.channelInfo, { board, path: "vault" });
      },
      sidebar: (x) => v(x).query(api.board.sidebar, { board }),
      search: (x) => v(x).query(api.board.search, { board, q: SECRET }),
      searchWithTotal: (x) => v(x).query(api.board.searchWithTotal, { board, q: SECRET }),
      mentionables: (x) => v(x).query(api.board.mentionables, {}),
      markChannelRead: (x) =>
        v(x).mutation(api.board.markChannelRead, { board, channel: "vault", through: x.root.id }),
      markThreadRead: (x) =>
        v(x).mutation(api.board.markThreadRead, { board, root: x.root.id, through: x.reply.id }),
      markInboxRead: (x) => v(x).mutation(api.board.markInboxRead, { board }),
    };
  }

  /** Every HTTP API function, as one token holder. */
  function apiCalls(
    auth: (x: Awaited<ReturnType<typeof privateBoard>>) => {
      token: string;
      profile: string | null;
    },
  ): Record<string, Call> {
    const b = boardApi;
    return {
      me: (x) => x.t.query(b.me, { auth: auth(x) }),
      boards: (x) => x.t.query(b.boards, { auth: auth(x) }),
      createBoard: (x) => x.t.mutation(b.createBoard, { auth: auth(x), name: "other" }),
      createChannel: (x) => x.t.mutation(b.createChannel, { auth: auth(x), board, path: "vault" }),
      updateChannel: (x) =>
        x.t.mutation(b.updateChannel, {
          auth: auth(x),
          board,
          path: "vault",
          visibility: "public",
        }),
      addMembers: (x) =>
        x.t.mutation(b.addMembers, { auth: auth(x), board, path: "vault", members: ["user:bo"] }),
      removeMember: (x) =>
        x.t.mutation(b.removeMember, { auth: auth(x), board, path: "vault", member: "user:cy" }),
      joinChannel: (x) => x.t.mutation(b.joinChannel, { auth: auth(x), board, path: "vault" }),
      leaveChannel: (x) => x.t.mutation(b.leaveChannel, { auth: auth(x), board, path: "vault" }),
      channelInfo: (x) => x.t.query(b.channelInfo, { auth: auth(x), board, path: "vault" }),
      channelMembers: (x) => x.t.query(b.channelMembers, { auth: auth(x), board, path: "vault" }),
      post: (x) =>
        x.t.mutation(b.post, { auth: auth(x), board, channel: "vault/inner", text: "x" }),
      edit: (x) => x.t.mutation(b.edit, { auth: auth(x), board, id: x.root.id, text: "x" }),
      remove: (x) => x.t.mutation(b.remove, { auth: auth(x), board, id: x.root.id }),
      react: (x) => x.t.mutation(b.react, { auth: auth(x), board, id: x.root.id, emoji: "eyes" }),
      labels: (x) =>
        x.t.mutation(b.labels, { auth: auth(x), board, id: x.root.id, unset: ["kind"] }),
      link: (x) => x.t.mutation(b.link, { auth: auth(x), board, from: x.open.id, to: x.root.id }),
      unlink: (x) =>
        x.t.mutation(b.unlink, { auth: auth(x), board, from: x.open.id, to: x.root.id }),
      createTask: (x) =>
        x.t.mutation(b.createTask, { auth: auth(x), board, title: "x", links: [x.root.id] }),
      createBatch: (x) =>
        x.t.mutation(b.createBatch, {
          auth: auth(x),
          board,
          tasks: [{ text: "x", links: [x.root.id] }],
        }),
      updateTask: (x) =>
        x.t.mutation(b.updateTask, { auth: auth(x), board, id: x.task.id, status: "done" }),
      setBlockers: (x) =>
        x.t.mutation(b.setBlockers, { auth: auth(x), board, id: x.open.id, add: [x.task.id] }),
      updateTasks: (x) =>
        x.t.mutation(b.updateTasks, {
          auth: auth(x),
          board,
          updates: [{ id: x.task.id, status: "done" }],
        }),
      description: (x) => x.t.query(b.description, { auth: auth(x), board, id: x.task.id }),
      saveDescription: (x) =>
        x.t.action(b.saveDescription, {
          auth: auth(x),
          board,
          id: x.task.id,
          text: "x",
          revision: 0,
        }),
      descriptionVersions: (x) =>
        x.t.query(b.descriptionVersions, { auth: auth(x), board, id: x.task.id }),
      descriptionVersion: (x) =>
        x.t.query(b.descriptionVersion, { auth: auth(x), board, id: x.task.id, version: "1" }),
      ask: (x) => x.t.mutation(b.ask, { auth: auth(x), board, id: x.task.id, question: "?" }),
      channels: (x) => x.t.query(b.channels, { auth: auth(x), board }),
      threads: (x) => x.t.query(b.threads, { auth: auth(x), board }),
      thread: (x) => x.t.query(b.thread, { auth: auth(x), board, id: x.root.id }),
      tasks: (x) => x.t.query(b.tasks, { auth: auth(x), board, status: "all" }),
      activity: (x) => x.t.query(b.activity, { auth: auth(x), board, all: true }),
      events: (x) =>
        x.t.query(b.events, { auth: auth(x), board, after: x.start, all: true, limit: 200 }),
      inbox: (x) => x.t.query(b.inbox, { auth: auth(x), board }),
      search: (x) => x.t.query(b.search, { auth: auth(x), board, q: SECRET }),
      startUpload: (x) =>
        x.t.action(b.startUpload, {
          auth: auth(x),
          board,
          name: "a.txt",
          type: "text/plain",
          size: 1,
        }),
      finishUpload: (x) => x.t.action(b.finishUpload, { auth: auth(x), board, id: x.file.id }),
      fileLink: (x) => x.t.query(b.fileLink, { auth: auth(x), board, id: x.file.id }),
      listFiles: async (x) => {
        expect(
          await codeOf(x.t.query(b.listFiles, { auth: auth(x), board, channel: "vault" })),
        ).toBe("channel_not_found");
        const all = await x.t.query(b.listFiles, { auth: auth(x), board });
        expect(all.files).toEqual([]);
        return all;
      },
    };
  }

  /** Errors that say "not found" or "taken", never "forbidden": nothing about what is inside. */
  const HIDING = new Set([
    "channel_not_found",
    "message_not_found",
    "file_not_found",
    "conflict",
    "invalid_needs",
  ]);
  /** Calls refused for every caller of their kind before they read anything. */
  const REFUSED_BEFORE_READING: Record<string, string> = {
    // Only a task run asks for input (ask_for_input, D150).
    ask: "forbidden",
  };

  /** Runs every call, checks nothing private came back, and returns each call's error code. */
  async function expectNoLeak(
    x: Awaited<ReturnType<typeof privateBoard>>,
    calls: Record<string, Call>,
  ): Promise<Record<string, string>> {
    const codes: Record<string, string> = {};
    for (const [name, call] of Object.entries(calls)) {
      const out = await outcome(call(x));
      if ("code" in out) {
        if (REFUSED_BEFORE_READING[name] !== out.code) {
          expect(HIDING, `${name} failed with ${out.code}`).toContain(out.code);
        }
        codes[name] = out.code;
        continue;
      }
      const json = JSON.stringify(out.ok ?? null);
      expect(json).not.toContain("~tasks");
      expect(json, `${name} returned private text`).not.toContain(SECRET);
      expect(json, `${name} returned the private channel`).not.toMatch(/"(channel|path)":"vault/);
      expect(json, `${name} returned a private task number`).not.toContain(
        `"blockedBy":[{"id":"${x.task.id}"`,
      );
    }
    return codes;
  }

  /** What each write on vault's content answers to someone outside it. */
  const HIDDEN_WRITES = {
    createChannel: "conflict",
    updateChannel: "channel_not_found",
    addMembers: "channel_not_found",
    removeMember: "channel_not_found",
    joinChannel: "channel_not_found",
    leaveChannel: "channel_not_found",
    post: "channel_not_found",
    edit: "message_not_found",
    remove: "message_not_found",
    react: "message_not_found",
    labels: "message_not_found",
    link: "message_not_found",
    unlink: "message_not_found",
    createTask: "message_not_found",
    createBatch: "message_not_found",
    updateTask: "message_not_found",
  };

  /** The HTTP API's calls only a task run may make (D150). */
  const API_STUBS = {
    ask: "forbidden",
  };

  /** The task description's routes (D153): a hidden task reads as missing. */
  const DESCRIPTION = {
    description: "message_not_found",
    saveDescription: "message_not_found",
    descriptionVersions: "message_not_found",
    descriptionVersion: "message_not_found",
  };

  test("covers every public viewer function and every HTTP API function", () => {
    const registered = (mod: Record<string, unknown>) =>
      Object.entries(mod)
        .filter(([, fn]) => {
          const f = fn as { visibility?: string; handler?: unknown };
          return (
            f && typeof f === "object" && f.handler !== undefined && f.visibility !== undefined
          );
        })
        .map(([name]) => name)
        .sort();
    const internalOnly = ["adminAddMember"];
    expect(
      registered(boardFns as Record<string, unknown>).filter((n) => !internalOnly.includes(n)),
    ).toEqual(Object.keys(viewerCalls()).sort());
    expect(registered(apiFns as Record<string, unknown>)).toEqual(
      Object.keys(apiCalls(() => ({ token: "", profile: null }))).sort(),
    );
  });

  test("to the board owner who is not a member", async () => {
    const x = await privateBoard();
    // Only the HTTP API creates tasks in a batch.
    const { createBatch: _apiOnly, ...viewerWrites } = HIDDEN_WRITES;
    expect(await expectNoLeak(x, viewerCalls())).toEqual({
      ...viewerWrites,
      setBlockers: "message_not_found",
      markThreadRead: "message_not_found",
    });
    // Nothing was written for the owner in vault, and the private task is unchanged.
    const marks = await x.t.run(async (db) =>
      (
        await db.many<{ principal: string; channel: string }>(sql`select * from channel_reads`)
      ).filter((r) => r.principal === "user:toan"),
    );
    expect(marks.map((m) => m.channel)).not.toContain("vault");
    const mentions = await x.t.run(async (db) => await db.many(sql`select * from mentions`));
    expect(mentions).toHaveLength(0);
    const task = await x.ana.query(api.board.thread, { board, id: x.task.id });
    expect(task?.root.task?.status).toBe("todo");
    expect(
      (await x.ana.query(api.board.channelInfo, { board, path: "vault" }))?.membership.memberCount,
    ).toBe(2);
    // The public task's blockers keep the private task for members only, its history too.
    // Others see that a private task blocks it, with its status, never its number or title.
    const forOwner = await x.toan.query(api.board.thread, { board, id: x.open.id });
    expect(forOwner?.root.task?.blockedBy).toEqual([]);
    expect(forOwner?.root.task?.privateBlockers).toBe(1);
    expect(forOwner?.needs).toEqual([]);
    expect(forOwner?.privateNeeds).toEqual([{ status: "todo" }]);
    expect(JSON.stringify(forOwner?.taskEvents)).not.toContain(`"${x.task.id}"`);
    expect(
      (await x.toan.query(api.board.tasks, { board, blocked: true })).tasks.map((r) => r.root.id),
    ).toEqual([x.open.id]);
    const forAna = await x.ana.query(api.board.thread, { board, id: x.open.id });
    expect(forAna?.root.task?.blockedBy).toEqual([{ id: x.task.id, status: "todo" }]);
    expect(forAna?.root.task?.privateBlockers).toBeUndefined();
    expect(forAna?.privateNeeds).toEqual([]);
  });

  test("a public blocker's private dependents show to others as statuses only", async () => {
    const x = await privateBoard();
    const blocker = (await x.ana.mutation(api.board.createTask, { board, title: "Blocker" })).task;
    await x.ana.mutation(api.board.setBlockers, { board, id: x.task.id, add: [blocker.id] });
    const forOwner = await x.toan.query(api.board.thread, { board, id: blocker.id });
    expect(forOwner?.dependents).toEqual([]);
    expect(forOwner?.privateDependents).toEqual([{ status: "todo" }]);
    expect(JSON.stringify(forOwner)).not.toContain(SECRET);
    const forAna = await x.ana.query(api.board.thread, { board, id: blocker.id });
    expect(forAna?.dependents.map((d) => d.id)).toEqual([x.task.id]);
    expect(forAna?.privateDependents).toEqual([]);
  });

  test("to the owner's personal token with an agent profile", async () => {
    const x = await privateBoard();
    const token = await addToken(x.t, "user:toan");
    expect(
      await expectNoLeak(
        x,
        apiCalls(() => ({ token, profile: "claude" })),
      ),
    ).toEqual({
      ...HIDDEN_WRITES,
      ...API_STUBS,
      ...DESCRIPTION,
      setBlockers: "invalid_needs",
      finishUpload: "file_not_found",
      fileLink: "file_not_found",
    });
  });

  test("to a service key with every permission on every channel", async () => {
    const x = await privateBoard();
    const token = await addToken(x.t, "service:ci", [
      { channel: "*", can: ["read", "post", "react", "label", "manage"] },
    ]);
    expect(
      await expectNoLeak(
        x,
        apiCalls(() => ({ token, profile: null })),
      ),
    ).toEqual({
      ...HIDDEN_WRITES,
      ...API_STUBS,
      ...DESCRIPTION,
      setBlockers: "invalid_needs",
      finishUpload: "file_not_found",
      fileLink: "file_not_found",
    });
  });

  test("members still see and do everything", async () => {
    const x = await privateBoard();
    const json = JSON.stringify(await x.cy.query(api.board.threads, { board }));
    expect(json).toContain(SECRET + " root");
    expect(await sidebarPaths(x.cy)).toEqual(["general", "vault", "vault/inner"]);
    const search = await x.cy.query(api.board.search, { board, q: SECRET });
    expect(search.length).toBeGreaterThan(0);
  });

  test("finishing a private blocker moves nothing on the public task", async () => {
    const x = await privateBoard();
    await x.ana.mutation(api.board.updateTask, { board, id: x.task.id, status: "done" });
    const token = await addToken(x.t, "user:toan");
    const events = await x.t.query(boardApi.events, {
      auth: { token, profile: null },
      board,
      after: x.start,
      limit: 200,
    });
    expect(events.events.filter((e) => e.subject === x.open.id).map((e) => e.type)).toEqual([
      "message.posted",
      "task.created",
    ]);
    const open = await x.ana.query(api.board.thread, { board, id: x.open.id });
    expect(open?.root.task?.status).toBe("todo");
    expect(open?.root.task?.blockedBy).toEqual([{ id: x.task.id, status: "done" }]);
  });
});
