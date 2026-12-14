// Chat sessions (D122): who owns each one, its title, its Vercel Sandbox and its harness
// conversation. The web app's chat API (apps/factory/src/routes/api/chat/$.ts) calls these as the
// signed-in person. A session's events live in Redis (D120), not in Convex.
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { fail } from "./lib/errors";
import { viewerMutation, viewerQuery } from "./lib/functions";

/** Longest title in characters. A longer one is cut. */
const TITLE_MAX = 120;
/** Most sessions list returns. */
const LIST_MAX = 100;

const sessionV = v.object({
  sessionId: v.string(),
  title: v.string(),
  sandboxName: v.string(),
  conversationId: v.string(),
  owner: v.string(),
  createdAt: v.number(),
  lastTurnAt: v.number(),
});

function view(row: Doc<"harnessSessions">) {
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
  args: { title: v.string() },
  returns: v.string(),
  handler: async (ctx, a) => {
    const title = sessionTitle(a.title);
    const sessionId = crypto.randomUUID();
    const now = Date.now();
    await ctx.db.insert("harnessSessions", {
      sessionId,
      owner: ctx.caller.principal,
      title,
      sandboxName: `factory-chat-${sessionId}`,
      conversationId: sessionId,
      createdAt: now,
      lastTurnAt: now,
    });
    return sessionId;
  },
});

/** One of the caller's sessions, or null when it does not exist or is someone else's. */
export const get = viewerQuery({
  args: { sessionId: v.string() },
  returns: v.union(sessionV, v.null()),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("harnessSessions")
      .withIndex("by_session", (q) => q.eq("sessionId", a.sessionId))
      .unique();
    return row && row.owner === ctx.caller.principal ? view(row) : null;
  },
});

/** The caller's sessions, the one with the newest turn first, at most LIST_MAX. */
export const list = viewerQuery({
  args: {},
  returns: v.array(sessionV),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("harnessSessions")
      .withIndex("by_owner", (q) => q.eq("owner", ctx.caller.principal))
      .order("desc")
      .take(LIST_MAX);
    return rows.map(view);
  },
});

/** Records that a turn started now. Only the owner may; anyone else gets not_found. */
export const touch = viewerMutation({
  args: { sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("harnessSessions")
      .withIndex("by_session", (q) => q.eq("sessionId", a.sessionId))
      .unique();
    if (!row || row.owner !== ctx.caller.principal) fail("not_found", "No such chat session.");
    await ctx.db.patch(row._id, { lastTurnAt: Date.now() });
    return null;
  },
});
