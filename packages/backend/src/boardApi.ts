// The board for API token holders. These functions are internal: only the HTTP API in
// http.ts calls them, after reading the bearer token and X-Board-Profile header.
import * as z from "zod";

import type { FileRow } from "./db/rows";
import {
  accessOf,
  type FileAccess,
  finishFile,
  listFilesArgs,
  readableFile,
  startAnswer,
  startArgs,
  startAttachment,
} from "./files";
import { args } from "./lib/args";
import { findBoard } from "./lib/board";
import { withAccess } from "./lib/caller";
import {
  fileNotFound,
  fileRow,
  fileStore,
  fileView,
  isUploader,
  listFiles as listBoardFiles,
} from "./lib/files";
import { apiAction, apiMutation, apiQuery, boardApiMutation } from "./lib/functions";
import * as ops from "./lib/ops";
import { returns } from "./lib/returns";
import { fileListV, finishUploadResultV, startUploadResultV } from "./lib/validators";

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

// ---------- files (docs/board/api.md#files) ----------
// The same steps as the signed-in person's (src/files.ts), with the token's rights. The helpers
// below are not exported, so only the four routes count as operations (parity.test.ts).

/** The upload start's write for a token: always an attachment, with the same checks and caps. */
const startUploadRow = apiMutation({
  args: startArgs,
  isolation: "read committed",
  handler: async (ctx, a) => {
    fileStore();
    return await startAttachment(ctx, a);
  },
});

/**
 * POST /boards/<b>/files: an upload form for one file (a signed S3 POST), or the file once a
 * replay finds it ready. The caller posts the bytes to S3 with it, then finishes.
 */
export const startUpload = apiAction({
  args: startArgs,
  returns: startUploadResultV,
  handler: async (ctx, a) => {
    const { file, replayed } = await ctx.runMutation(startUploadRow, { ...a, auth: ctx.auth });
    return await startAnswer(file, replayed);
  },
});

/** The token's own attachment on this board, to finish; file_not_found for any other. */
const fileForFinish = apiQuery({
  args: { board: z.string(), id: z.string() },
  handler: async (ctx, a): Promise<FileRow> => {
    fileStore();
    const board = await findBoard(ctx.db, a.board);
    await withAccess(ctx.db, board, ctx.caller);
    const file = await fileRow(ctx.db, a.id);
    if (
      !file ||
      file.boardId !== board.id ||
      file.purpose !== "attachment" ||
      !isUploader(ctx.caller, file)
    ) {
      fileNotFound(a.id);
    }
    return file;
  },
});

/** POST /boards/<b>/files/<id>/finish: checks the uploaded bytes; the file becomes ready. */
export const finishUpload = apiAction({
  args: { board: z.string(), id: z.string() },
  returns: finishUploadResultV,
  handler: async (ctx, a) => {
    const file = await ctx.runQuery(fileForFinish, { ...a, auth: ctx.auth });
    return { file: fileView(await finishFile(ctx, file)) };
  },
});

/**
 * GET /boards/<b>/files/<id>, the token file route: the file when the token may read it, for
 * http.ts to sign a link to or stream the preview of. A file of another board is file_not_found
 * before any other check, and so is a profile photo (it has no board): tokens don't read photos.
 */
export const fileLink = apiQuery({
  args: { board: z.string(), id: z.string() },
  handler: async (ctx, a): Promise<FileAccess> => {
    fileStore();
    const board = await findBoard(ctx.db, a.board);
    const file = await fileRow(ctx.db, a.id);
    if (!file || file.boardId !== board.id) fileNotFound(a.id);
    return accessOf((await readableFile(ctx.db, ctx.caller, a.id)).file);
  },
});

/** GET /boards/<b>/files: the Files list, as the signed-in person's (src/files.ts listFiles). */
export const listFiles = apiQuery({
  args: listFilesArgs,
  returns: fileListV,
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { board: _board, ...filters } = a;
    return await listBoardFiles(ctx.db, board, caller, filters);
  },
});
