// The board for the signed-in person in the viewer. Every function here checks the
// person's session; the operations themselves are in lib/ops.ts.
import * as z from "zod";

import type { Actor } from "./db/rows";
import { sql } from "./db/sql";
import { internalMutation, query } from "./functions";
import { args } from "./lib/args";
import { actorId, viewerPerson } from "./lib/caller";
import { boardMutation, viewerQuery } from "./lib/functions";
import * as ops from "./lib/ops";
import { actorListedOn } from "./lib/people";
import { returns } from "./lib/returns";
import { actorV, meV } from "./lib/validators";

/** The signed-in person, or null when signed out or without access. */
export const me = query({
  args: {},
  returns: z.union([meV, z.null()]),
  handler: async (ctx) => {
    const person = await viewerPerson(ctx);
    if (!person) return null;
    const principal = `user:${person.handle}`;
    return {
      actor: actorId(principal, null),
      principal,
      handle: person.handle,
      name: person.name,
      email: person.email,
      role: person.role,
    };
  },
});

export const boards = viewerQuery({
  args: {},
  returns: returns.boards,
  handler: async (ctx) => await ops.listBoards(ctx),
});

/** Actors that have acted, oldest first. Load-test people and their agents are left out. */
export const actors = viewerQuery({
  args: {},
  returns: z.array(actorV),
  handler: async (ctx) => {
    const rows = await ctx.db.many<Actor>(
      sql`select * from actors a where ${actorListedOn(null)}
          order by first_seen_at, id limit 500`,
    );
    return rows.map(({ id: _id, ...rest }) => rest);
  },
});

export const createBoard = boardMutation({
  args: args.createBoard,
  returns: returns.createBoard,
  handler: async (ctx, a) => await ops.createBoard(ctx, a),
});

export const createChannel = boardMutation({
  args: args.createChannel,
  returns: returns.createChannel,
  handler: async (ctx, a) => await ops.createChannel(ctx, a),
});

// ---------- channel membership and settings ----------

/** Changes topic, description or visibility, or limits an everyone channel to members. */
export const updateChannel = boardMutation({
  args: args.updateChannel,
  returns: returns.updateChannel,
  handler: async (ctx, a) => await ops.updateChannel(ctx, a),
});

/** Adds people and services to a members-only channel. */
export const addMembers = boardMutation({
  args: args.addMembers,
  returns: returns.addMembers,
  handler: async (ctx, a) => await ops.addMembers(ctx, a),
});

/** Removes someone from a members-only channel (yourself: leave). */
export const removeMember = boardMutation({
  args: args.removeMember,
  returns: returns.removeMember,
  handler: async (ctx, a) => await ops.removeMember(ctx, a),
});

/** Joins a public members-only channel. Returns its channel info. */
export const joinChannel = boardMutation({
  args: args.joinChannel,
  returns: returns.joinChannel,
  handler: async (ctx, a) => await ops.joinChannel(ctx, a),
});

/** Leaves a members-only channel. */
export const leaveChannel = boardMutation({
  args: args.leaveChannel,
  returns: returns.leaveChannel,
  handler: async (ctx, a) => await ops.leaveChannel(ctx, a),
});

/** A channel's members; null when it is missing or you cannot see it. */
export const channelMembers = viewerQuery({
  args: args.channelMembers,
  returns: returns.channelMembers,
  handler: async (ctx, a) => await ops.channelMembers(ctx, a),
});

/** Every channel you can see, for the channel browser. */
export const browseChannels = viewerQuery({
  args: args.browseChannels,
  returns: returns.browseChannels,
  handler: async (ctx, a) => await ops.browseChannels(ctx, a),
});

/**
 * Recovery, run by hand only: a deployer calls it with runMutation against the production
 * database (src/functions.ts). It is internal, so neither the web app nor the HTTP API can call
 * it. Adds a member to a members-only channel, even a private one nobody can see any more.
 * principal is user:<handle> or service:<name>.
 */
export const adminAddMember = internalMutation({
  // A board write (lib/functions.ts boardMutation): read committed behind the board's lock.
  isolation: "read committed",
  args: args.adminAddMember,
  returns: z.null(),
  handler: async (ctx, a) => await ops.adminAddMember(ctx, a),
});

export const post = boardMutation({
  args: args.post,
  returns: returns.post,
  handler: async (ctx, a) => await ops.post(ctx, a),
});

export const edit = boardMutation({
  args: args.edit,
  returns: returns.message,
  handler: async (ctx, a) => await ops.edit(ctx, a),
});

export const remove = boardMutation({
  args: args.remove,
  returns: returns.message,
  handler: async (ctx, a) => await ops.remove(ctx, a),
});

export const react = boardMutation({
  args: args.react,
  returns: returns.message,
  handler: async (ctx, a) => await ops.react(ctx, a),
});

export const labels = boardMutation({
  args: args.labels,
  returns: returns.message,
  handler: async (ctx, a) => await ops.labels(ctx, a),
});

export const createTask = boardMutation({
  args: args.createTask,
  returns: returns.createTask,
  handler: async (ctx, a) => await ops.createTask(ctx, a, true),
});

export const claim = boardMutation({
  args: args.claim,
  returns: returns.claim,
  handler: async (ctx, a) => await ops.claim(ctx, a),
});

export const claimNext = boardMutation({
  args: args.claimNext,
  returns: returns.claimNext,
  handler: async (ctx, a) => await ops.claimNext(ctx, a),
});

export const renew = boardMutation({
  args: args.renew,
  returns: returns.claim,
  handler: async (ctx, a) => await ops.renew(ctx, a),
});

export const release = boardMutation({
  args: args.release,
  returns: returns.message,
  handler: async (ctx, a) => await ops.release(ctx, a),
});

export const complete = boardMutation({
  args: args.complete,
  returns: returns.message,
  handler: async (ctx, a) => await ops.complete(ctx, a),
});

export const fail = boardMutation({
  args: args.fail,
  returns: returns.message,
  handler: async (ctx, a) => await ops.failTask(ctx, a),
});

export const block = boardMutation({
  args: args.block,
  returns: returns.message,
  handler: async (ctx, a) => await ops.block(ctx, a),
});

export const unblock = boardMutation({
  args: args.unblock,
  returns: returns.message,
  handler: async (ctx, a) => await ops.unblock(ctx, a),
});

export const reopen = boardMutation({
  args: args.reopen,
  returns: returns.message,
  handler: async (ctx, a) => await ops.reopen(ctx, a),
});

export const assign = boardMutation({
  args: args.assign,
  returns: returns.message,
  handler: async (ctx, a) => await ops.assign(ctx, a),
});

export const needs = boardMutation({
  args: args.needs,
  returns: returns.message,
  handler: async (ctx, a) => await ops.needs(ctx, a),
});

export const cancel = boardMutation({
  args: args.cancel,
  returns: returns.message,
  handler: async (ctx, a) => await ops.cancel(ctx, a),
});

export const threads = viewerQuery({
  args: args.threads,
  returns: returns.threads,
  handler: async (ctx, a) => await ops.threads(ctx, a),
});

export const thread = viewerQuery({
  args: args.thread,
  returns: returns.thread,
  handler: async (ctx, a) => await ops.thread(ctx, a),
});

export const tasks = viewerQuery({
  args: args.tasks,
  returns: returns.tasks,
  handler: async (ctx, a) => await ops.taskList(ctx, a),
});

export const activity = viewerQuery({
  args: args.activity,
  returns: returns.activity,
  handler: async (ctx, a) => await ops.activity(ctx, a),
});

export const inbox = viewerQuery({
  args: args.inbox,
  returns: returns.inbox,
  handler: async (ctx, a) => await ops.inbox(ctx, a),
});

// ---------- the viewer's chat reads ----------

/** A channel's header facts, your membership and your rights; null when missing or hidden. */
export const channelInfo = viewerQuery({
  args: args.channelInfo,
  returns: returns.channelInfo,
  handler: async (ctx, a) => await ops.channelInfo(ctx, a),
});

/** Channels with unread state and mention counts, open task counts and inbox counts. */
export const sidebar = viewerQuery({
  args: args.sidebar,
  returns: returns.sidebar,
  handler: async (ctx, a) => await ops.sidebar(ctx, a),
});

/**
 * Full-text search over messages you can read, best match first: one page of hits. It answers
 * a plain list, as before paging, so tabs on an older build keep working; the HTTP API and MCP
 * answer { results, next }.
 */
export const search = viewerQuery({
  args: args.search,
  returns: returns.searchResults,
  handler: async (ctx, a) => (await ops.search(ctx, a)).results,
});

/** People, then agents, then services to @mention or pick, each sorted by name. */
export const mentionables = viewerQuery({
  args: args.mentionables,
  returns: returns.mentionables,
  handler: async (ctx, a) => await ops.mentionables(ctx, a),
});

// ---------- read marks ----------

/** Marks a channel read through a root. unread: true moves the mark to just before it. */
export const markChannelRead = boardMutation({
  args: args.markChannelRead,
  returns: returns.mark,
  handler: async (ctx, a) => await ops.markChannelRead(ctx, a),
});

/** Marks a thread read through a message. unread: true moves the mark to just before it. */
export const markThreadRead = boardMutation({
  args: args.markThreadRead,
  returns: returns.mark,
  handler: async (ctx, a) => await ops.markThreadRead(ctx, a),
});

/** Marks every unread thread in your inbox read. */
export const markInboxRead = boardMutation({
  args: args.markInboxRead,
  returns: returns.mark,
  handler: async (ctx, a) => await ops.markInboxRead(ctx, a),
});

export const link = boardMutation({
  args: args.link,
  returns: returns.link,
  handler: async (ctx, a) => await ops.link(ctx, a),
});
export const unlink = boardMutation({
  args: args.unlink,
  returns: returns.unlink,
  handler: async (ctx, a) => await ops.unlink(ctx, a),
});
