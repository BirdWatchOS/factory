// The board for API token holders. These functions are internal: only the HTTP API in
// http.ts calls them, after reading the bearer token and X-Board-Profile header.
import { v } from "convex/values";

import { args } from "./lib/args";
import { apiMutation, apiQuery } from "./lib/functions";
import * as ops from "./lib/ops";
import { returns } from "./lib/returns";

export const me = apiQuery({
  args: {},
  returns: v.object({
    actor: v.string(),
    principal: v.string(),
    profile: v.union(v.string(), v.null()),
    kind: v.union(v.literal("person"), v.literal("service")),
    handle: v.string(),
  }),
  handler: async (ctx) => ({
    actor: ctx.caller.actor,
    principal: ctx.caller.principal,
    profile: ctx.caller.profile,
    kind: ctx.caller.kind,
    handle: ctx.caller.handle,
  }),
});

export const boards = apiQuery({
  args: {},
  returns: returns.boards,
  handler: async (ctx) => await ops.listBoards(ctx),
});

export const createBoard = apiMutation({
  args: args.createBoard,
  returns: returns.createBoard,
  handler: async (ctx, a) => await ops.createBoard(ctx, a),
});

export const createChannel = apiMutation({
  args: args.createChannel,
  returns: returns.createChannel,
  handler: async (ctx, a) => await ops.createChannel(ctx, a),
});

export const updateChannel = apiMutation({
  args: args.updateChannel,
  returns: returns.updateChannel,
  handler: async (ctx, a) => await ops.updateChannel(ctx, a),
});

export const addMembers = apiMutation({
  args: args.addMembers,
  returns: returns.addMembers,
  handler: async (ctx, a) => await ops.addMembers(ctx, a),
});

export const removeMember = apiMutation({
  args: args.removeMember,
  returns: returns.removeMember,
  handler: async (ctx, a) => await ops.removeMember(ctx, a),
});

export const joinChannel = apiMutation({
  args: args.joinChannel,
  returns: returns.joinChannel,
  handler: async (ctx, a) => await ops.joinChannel(ctx, a),
});

export const leaveChannel = apiMutation({
  args: args.leaveChannel,
  returns: returns.leaveChannel,
  handler: async (ctx, a) => await ops.leaveChannel(ctx, a),
});

export const channelInfo = apiQuery({
  args: args.channelInfo,
  returns: returns.channelInfo,
  handler: async (ctx, a) => await ops.channelInfo(ctx, a),
});

export const channelMembers = apiQuery({
  args: args.channelMembers,
  returns: returns.channelMembers,
  handler: async (ctx, a) => await ops.channelMembers(ctx, a),
});

export const post = apiMutation({
  args: args.post,
  returns: returns.post,
  handler: async (ctx, a) => await ops.post(ctx, a),
});

export const edit = apiMutation({
  args: args.edit,
  returns: returns.message,
  handler: async (ctx, a) => await ops.edit(ctx, a),
});

export const remove = apiMutation({
  args: args.remove,
  returns: returns.message,
  handler: async (ctx, a) => await ops.remove(ctx, a),
});

export const react = apiMutation({
  args: args.react,
  returns: returns.message,
  handler: async (ctx, a) => await ops.react(ctx, a),
});

export const labels = apiMutation({
  args: args.labels,
  returns: returns.message,
  handler: async (ctx, a) => await ops.labels(ctx, a),
});

export const createTask = apiMutation({
  args: args.createTask,
  returns: returns.createTask,
  handler: async (ctx, a) => await ops.createTask(ctx, a),
});

export const createBatch = apiMutation({
  args: args.createBatch,
  returns: returns.createBatch,
  handler: async (ctx, a) => await ops.createBatch(ctx, a),
});

export const claim = apiMutation({
  args: args.claim,
  returns: returns.claim,
  handler: async (ctx, a) => await ops.claim(ctx, a),
});

export const claimNext = apiMutation({
  args: args.claimNext,
  returns: returns.claimNext,
  handler: async (ctx, a) => await ops.claimNext(ctx, a),
});

export const renew = apiMutation({
  args: args.renew,
  returns: returns.claim,
  handler: async (ctx, a) => await ops.renew(ctx, a),
});

export const release = apiMutation({
  args: args.release,
  returns: returns.message,
  handler: async (ctx, a) => await ops.release(ctx, a),
});

export const complete = apiMutation({
  args: args.complete,
  returns: returns.message,
  handler: async (ctx, a) => await ops.complete(ctx, a),
});

export const fail = apiMutation({
  args: args.fail,
  returns: returns.message,
  handler: async (ctx, a) => await ops.failTask(ctx, a),
});

export const block = apiMutation({
  args: args.block,
  returns: returns.message,
  handler: async (ctx, a) => await ops.block(ctx, a),
});

export const unblock = apiMutation({
  args: args.unblock,
  returns: returns.message,
  handler: async (ctx, a) => await ops.unblock(ctx, a),
});

export const reopen = apiMutation({
  args: args.reopen,
  returns: returns.message,
  handler: async (ctx, a) => await ops.reopen(ctx, a),
});

export const assign = apiMutation({
  args: args.assign,
  returns: returns.message,
  handler: async (ctx, a) => await ops.assign(ctx, a),
});

export const needs = apiMutation({
  args: args.needs,
  returns: returns.message,
  handler: async (ctx, a) => await ops.needs(ctx, a),
});

export const cancel = apiMutation({
  args: args.cancel,
  returns: returns.message,
  handler: async (ctx, a) => await ops.cancel(ctx, a),
});

export const channels = apiQuery({
  args: args.channels,
  returns: returns.channels,
  handler: async (ctx, a) => await ops.channels(ctx, a),
});

export const threads = apiQuery({
  args: args.threads,
  returns: returns.threads,
  handler: async (ctx, a) => await ops.threads(ctx, a),
});

export const thread = apiQuery({
  args: args.thread,
  returns: returns.thread,
  handler: async (ctx, a) => await ops.thread(ctx, a),
});

export const tasks = apiQuery({
  args: args.tasks,
  returns: returns.tasks,
  handler: async (ctx, a) => await ops.taskList(ctx, a),
});

export const activity = apiQuery({
  args: args.activity,
  returns: returns.activity,
  handler: async (ctx, a) => await ops.activity(ctx, a),
});

export const events = apiQuery({
  args: args.events,
  returns: returns.events,
  handler: async (ctx, a) => await ops.events(ctx, a),
});

export const inbox = apiQuery({
  args: args.inbox,
  returns: returns.inbox,
  handler: async (ctx, a) => await ops.inbox(ctx, a),
});

export const link = apiMutation({
  args: args.link,
  returns: returns.link,
  handler: async (ctx, a) => await ops.link(ctx, a),
});
export const unlink = apiMutation({
  args: args.unlink,
  returns: returns.unlink,
  handler: async (ctx, a) => await ops.unlink(ctx, a),
});
