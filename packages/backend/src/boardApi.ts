// The board for API token holders. These functions are internal: only the HTTP API in
// http.ts calls them, after reading the bearer token and X-Board-Profile header.
import * as z from "zod";

import { args } from "./lib/args";
import { apiQuery, boardApiMutation } from "./lib/functions";
import * as ops from "./lib/ops";
import { returns } from "./lib/returns";

export const me = apiQuery({
  args: {},
  returns: z.strictObject({
    actor: z.string(),
    principal: z.string(),
    profile: z.union([z.string(), z.null()]),
    kind: z.union([z.literal("person"), z.literal("service")]),
    handle: z.string(),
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

export const createBoard = boardApiMutation({
  args: args.createBoard,
  returns: returns.createBoard,
  handler: async (ctx, a) => await ops.createBoard(ctx, a),
});

export const createChannel = boardApiMutation({
  args: args.createChannel,
  returns: returns.createChannel,
  handler: async (ctx, a) => await ops.createChannel(ctx, a),
});

export const updateChannel = boardApiMutation({
  args: args.updateChannel,
  returns: returns.updateChannel,
  handler: async (ctx, a) => await ops.updateChannel(ctx, a),
});

export const addMembers = boardApiMutation({
  args: args.addMembers,
  returns: returns.addMembers,
  handler: async (ctx, a) => await ops.addMembers(ctx, a),
});

export const removeMember = boardApiMutation({
  args: args.removeMember,
  returns: returns.removeMember,
  handler: async (ctx, a) => await ops.removeMember(ctx, a),
});

export const joinChannel = boardApiMutation({
  args: args.joinChannel,
  returns: returns.joinChannel,
  handler: async (ctx, a) => await ops.joinChannel(ctx, a),
});

export const leaveChannel = boardApiMutation({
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

export const post = boardApiMutation({
  args: args.post,
  returns: returns.post,
  handler: async (ctx, a) => await ops.post(ctx, a),
});

export const edit = boardApiMutation({
  args: args.edit,
  returns: returns.message,
  handler: async (ctx, a) => await ops.edit(ctx, a),
});

export const remove = boardApiMutation({
  args: args.remove,
  returns: returns.message,
  handler: async (ctx, a) => await ops.remove(ctx, a),
});

export const react = boardApiMutation({
  args: args.react,
  returns: returns.message,
  handler: async (ctx, a) => await ops.react(ctx, a),
});

export const labels = boardApiMutation({
  args: args.labels,
  returns: returns.message,
  handler: async (ctx, a) => await ops.labels(ctx, a),
});

export const createTask = boardApiMutation({
  args: args.createTask,
  returns: returns.createTask,
  handler: async (ctx, a) => await ops.createTask(ctx, a),
});

export const createBatch = boardApiMutation({
  args: args.createBatch,
  returns: returns.createBatch,
  handler: async (ctx, a) => await ops.createBatch(ctx, a),
});

export const claim = boardApiMutation({
  args: args.claim,
  returns: returns.claim,
  handler: async (ctx, a) => await ops.claim(ctx, a),
});

export const claimNext = boardApiMutation({
  args: args.claimNext,
  returns: returns.claimNext,
  handler: async (ctx, a) => await ops.claimNext(ctx, a),
});

export const renew = boardApiMutation({
  args: args.renew,
  returns: returns.claim,
  handler: async (ctx, a) => await ops.renew(ctx, a),
});

export const release = boardApiMutation({
  args: args.release,
  returns: returns.message,
  handler: async (ctx, a) => await ops.release(ctx, a),
});

export const complete = boardApiMutation({
  args: args.complete,
  returns: returns.message,
  handler: async (ctx, a) => await ops.complete(ctx, a),
});

export const fail = boardApiMutation({
  args: args.fail,
  returns: returns.message,
  handler: async (ctx, a) => await ops.failTask(ctx, a),
});

export const block = boardApiMutation({
  args: args.block,
  returns: returns.message,
  handler: async (ctx, a) => await ops.block(ctx, a),
});

export const unblock = boardApiMutation({
  args: args.unblock,
  returns: returns.message,
  handler: async (ctx, a) => await ops.unblock(ctx, a),
});

export const reopen = boardApiMutation({
  args: args.reopen,
  returns: returns.message,
  handler: async (ctx, a) => await ops.reopen(ctx, a),
});

export const assign = boardApiMutation({
  args: args.assign,
  returns: returns.message,
  handler: async (ctx, a) => await ops.assign(ctx, a),
});

export const needs = boardApiMutation({
  args: args.needs,
  returns: returns.message,
  handler: async (ctx, a) => await ops.needs(ctx, a),
});

export const cancel = boardApiMutation({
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

export const search = apiQuery({
  args: args.search,
  returns: returns.search,
  handler: async (ctx, a) => await ops.search(ctx, a),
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

export const link = boardApiMutation({
  args: args.link,
  returns: returns.link,
  handler: async (ctx, a) => await ops.link(ctx, a),
});
export const unlink = boardApiMutation({
  args: args.unlink,
  returns: returns.unlink,
  handler: async (ctx, a) => await ops.unlink(ctx, a),
});
