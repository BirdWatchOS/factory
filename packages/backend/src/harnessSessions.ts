// Chat sessions (D122): who owns each one, its title, its Vercel Sandbox and its harness
// conversation. The web app's chat API (apps/factory/src/routes/api/chat/$.ts) calls these as the
// signed-in person. A session's events live in Redis (D120), not in Postgres.
import * as z from "zod";

import type { HarnessSession } from "./db/rows";
import { sql } from "./db/sql";
import { fail } from "./lib/errors";
import { viewerMutation, viewerQuery } from "./lib/functions";
import { peopleTopic } from "./realtime";

/** Longest title in characters. A longer one is cut. */
const TITLE_MAX = 120;
/** Most sessions list returns. */
const LIST_MAX = 100;

const sessionV = z.strictObject({
  sessionId: z.string(),
  title: z.string(),
  sandboxName: z.string(),
  conversationId: z.string(),
  owner: z.string(),
  createdAt: z.number(),
  lastTurnAt: z.number(),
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
 */
export const create = viewerMutation({
  args: { title: z.string() },
  returns: z.string(),
  handler: async (ctx, a) => {
    const title = sessionTitle(a.title);
    const sessionId = crypto.randomUUID();
    const now = Date.now();
    await ctx.db.insert("harness_sessions", {
      sessionId,
      owner: ctx.caller.principal,
      title,
      sandboxName: `factory-chat-${sessionId}`,
      conversationId: sessionId,
      createdAt: now,
      lastTurnAt: now,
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
    return row && row.owner === ctx.caller.principal ? view(row) : null;
  },
});

/** The caller's sessions, the one with the newest turn first, at most LIST_MAX. */
export const list = viewerQuery({
  args: {},
  returns: z.array(sessionV),
  handler: async (ctx) => {
    const rows = await ctx.db.many<HarnessSession>(
      sql`select * from harness_sessions where owner = ${ctx.caller.principal}
          order by last_turn_at desc, created_at desc, id desc limit ${LIST_MAX}`,
    );
    return rows.map(view);
  },
});

/** Records that a turn started now. Only the owner may; anyone else gets not_found. */
export const touch = viewerMutation({
  args: { sessionId: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.maybe<HarnessSession>(
      sql`select * from harness_sessions where session_id = ${a.sessionId}`,
    );
    if (!row || row.owner !== ctx.caller.principal) fail("not_found", "No such chat session.");
    await ctx.db.patch("harness_sessions", row.id, { lastTurnAt: Date.now() });
    return null;
  },
});
