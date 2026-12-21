// Chat sessions (D122): who owns each one, its title, its host (a sandbox or a machine), its
// harness, model provider, model and auth method, its harness conversation and its continue
// limit. The host, harness, model provider, model and auth method are fixed when the session
// starts. The chat API (apps/factory/src/server/chat-api.ts) and /api/rpc run session functions
// as the signed-in person. The chat-turn workflow (apps/factory/src/workflows/chat-turn.ts)
// calls internal functions without a person. Redis holds the session's events (D120).
import * as z from "zod";

import type { HarnessSession, Machine } from "./db/rows";
import { sql } from "./db/sql";
import { fail } from "./lib/errors";
import { internalMutation, internalQuery } from "./functions";
import { internalViewerMutation, viewerMutation, viewerQuery } from "./lib/functions";
import { peopleTopic } from "./realtime";

/** Longest title in characters. A longer one is cut. */
const TITLE_MAX = 120;
/** Most sessions list returns. */
const LIST_MAX = 100;
/** A new session's continue limit: automatic continues in a row after the chat turn time limit. */
export const CONTINUE_LIMIT_DEFAULT = 3;
/** The highest continue limit a person may set. 0 turns auto-continue off. */
export const CONTINUE_LIMIT_MAX = 10;
/**
 * A model name the harness may accept, such as the alias "opus" or "claude-opus-4-5[1m]". The
 * chat route checks it against the harness's own list before it calls create, the only way in;
 * this only keeps odd text out.
 */
const MODEL = /^[A-Za-z0-9._[\]-]{1,64}$/;

const hostV = z.enum(["sandbox", "machine"]);
const authMethodV = z.enum(["api_key", "subscription"]);

const sessionV = z.strictObject({
  sessionId: z.string(),
  title: z.string(),
  sandboxName: z.union([z.string(), z.null()]),
  conversationId: z.string(),
  owner: z.string(),
  createdAt: z.number(),
  lastTurnAt: z.number(),
  continueLimit: z.number(),
  host: hostV,
  machineId: z.union([z.string(), z.null()]),
  harness: z.literal("claude-code"),
  modelProvider: z.literal("anthropic"),
  model: z.union([z.string(), z.null()]),
  authMethod: authMethodV,
});

function view(row: HarnessSession) {
  return {
    sessionId: row.sessionId,
    title: row.title,
    sandboxName: row.sandboxName,
    conversationId: row.conversationId,
    owner: row.owner,
    createdAt: row.createdAt,
    lastTurnAt: row.lastTurnAt,
    continueLimit: row.continueLimit,
    host: row.host,
    machineId: row.machineId,
    harness: row.harness,
    modelProvider: row.modelProvider,
    model: row.model,
    authMethod: row.authMethod,
  };
}

/** One line, trimmed, 1 to TITLE_MAX characters. Control characters become spaces. */
function sessionTitle(value: string): string {
  const line = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
  if (line.length === 0) fail("invalid_request", "A chat title cannot be empty.");
  const chars = Array.from(line);
  return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX).join("").trimEnd() : line;
}

/**
 * Starts a session record for the caller and returns its sessionId, a new lowercase UUID. The ID
 * is made here, never taken from the caller, so nobody can claim an ID that names a chat's Redis
 * keys somewhere else, such as in another deployment that shares the Redis database.
 *
 * The host is a sandbox (the default) or the caller's own live machine (D131, D136). A sandbox
 * session uses the API key auth method only; a machine session uses the API key or a
 * subscription. The harness is Claude Code and the model provider Anthropic; a null model means
 * the harness's default.
 *
 * Only server code calls it, as the signed-in person: the chat route, after it checks the model
 * against the harness's list and the auth method against the host (a subscription only on a
 * machine). The browser cannot call it, so nobody can start a session with a model the web app
 * does not offer and run it on the server's API key.
 */
export const create = internalViewerMutation({
  args: {
    title: z.string(),
    host: hostV.default("sandbox"),
    machineId: z.string().nullish(),
    model: z.string().nullish(),
    authMethod: authMethodV.default("api_key"),
  },
  returns: z.string(),
  handler: async (ctx, a) => {
    const title = sessionTitle(a.title);
    const model = a.model ?? null;
    if (model !== null && !MODEL.test(model)) fail("invalid_request", "That is not a model name.");
    let machineId: string | null = null;
    if (a.host === "sandbox") {
      if ((a.machineId ?? null) !== null) {
        fail("invalid_request", "A chat on a sandbox has no machine.");
      }
      if (a.authMethod !== "api_key") {
        fail("invalid_request", "A chat on a sandbox uses the API key auth method.");
      }
    } else {
      if (!a.machineId) fail("invalid_request", "Pick the machine the chat runs on.");
      const machine = await ctx.db.maybe<Machine>(
        sql`select * from machines where machine_id = ${a.machineId}`,
      );
      if (!machine || machine.deletedAt !== null || machine.owner !== ctx.caller.principal) {
        fail("not_found", "No such machine.");
      }
      machineId = machine.machineId;
    }
    const sessionId = crypto.randomUUID();
    const now = Date.now();
    await ctx.db.insert("harness_sessions", {
      sessionId,
      owner: ctx.caller.principal,
      title,
      sandboxName: a.host === "sandbox" ? `factory-chat-${sessionId}` : null,
      conversationId: sessionId,
      createdAt: now,
      lastTurnAt: now,
      continueLimit: CONTINUE_LIMIT_DEFAULT,
      host: a.host,
      machineId,
      harness: "claude-code",
      modelProvider: "anthropic",
      model,
      authMethod: a.authMethod,
    });
    ctx.changed(peopleTopic());
    return sessionId;
  },
});

/** One of the caller's sessions, or null when it does not exist or is someone else's. */
export const get = viewerQuery({
  args: { sessionId: z.string() },
  returns: z.union([sessionV, z.null()]),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<HarnessSession>(
      sql`select * from harness_sessions where session_id = ${a.sessionId}`,
    );
    // A task run's session is reached only through the task run routes (D150).
    return row && row.owner === ctx.caller.principal && row.kind !== "task" ? view(row) : null;
  },
});

/** The caller's sessions, the one with the newest chat turn first, at most LIST_MAX. */
export const list = viewerQuery({
  args: {},
  returns: z.array(sessionV),
  handler: async (ctx) => {
    const rows = await ctx.db.many<HarnessSession>(
      sql`select * from harness_sessions where owner = ${ctx.caller.principal} and kind = 'chat'
          order by last_turn_at desc, created_at desc, id desc limit ${LIST_MAX}`,
    );
    return rows.map(view);
  },
});

/** Records that a chat turn started now. Only the owner may; anyone else gets not_found. */
export const touch = viewerMutation({
  args: { sessionId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<HarnessSession>(
      sql`select * from harness_sessions where session_id = ${a.sessionId}`,
    );
    if (!row || row.owner !== ctx.caller.principal || row.kind === "task") {
      fail("not_found", "No such chat session.");
    }
    await ctx.db.patch("harness_sessions", row.id, { lastTurnAt: Date.now() });
    return null;
  },
});

/**
 * Sets how many automatic continues in a row may follow chat turns that reach the chat turn time
 * limit: 0 (off) to CONTINUE_LIMIT_MAX. Only the owner may; anyone else gets not_found. A lower limit
 * also stops a chain that is already running, since the workflow reads it before each continue.
 */
export const setContinueLimit = viewerMutation({
  args: { sessionId: z.string(), limit: z.number().int().min(0).max(CONTINUE_LIMIT_MAX) },
  returns: z.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<HarnessSession>(
      sql`select * from harness_sessions where session_id = ${a.sessionId}`,
    );
    if (!row || row.owner !== ctx.caller.principal || row.kind === "task") {
      fail("not_found", "No such chat session.");
    }
    await ctx.db.patch("harness_sessions", row.id, { continueLimit: a.limit });
    ctx.changed(peopleTopic());
    return null;
  },
});

const continueSettingsV = z.strictObject({ owner: z.string(), continueLimit: z.number() });

/**
 * A session's owner and continue limit, or null when the session does not exist. For the
 * chat-turn workflow's auto-continue, which runs without a signed-in person.
 */
export const continueSettings = internalQuery({
  args: { sessionId: z.string() },
  returns: z.union([continueSettingsV, z.null()]),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<HarnessSession>(
      sql`select * from harness_sessions where session_id = ${a.sessionId}`,
    );
    return row ? { owner: row.owner, continueLimit: row.continueLimit } : null;
  },
});

/**
 * Records that a chat turn started now, for the chat-turn workflow's auto-continue, which runs
 * without a signed-in person. A session that does not exist is left alone.
 */
export const touchFromWorkflow = internalMutation({
  args: { sessionId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    await ctx.db.exec(
      sql`update harness_sessions set last_turn_at = ${Date.now()} where session_id = ${a.sessionId}`,
    );
    return null;
  },
});
