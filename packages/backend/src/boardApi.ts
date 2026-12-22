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
import { args, boardArg } from "./lib/args";
import { findBoard } from "./lib/board";
import { withAccess } from "./lib/caller";
import { getDescription, getVersion, listVersions } from "./lib/description";
import { sql } from "./db/sql";
import { fail } from "./lib/errors";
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
import { refuseRun, runMayRead } from "./lib/runScope";
import * as check from "./lib/validate";
import { fileListV, finishUploadResultV, startUploadResultV } from "./lib/validators";
import { boardSaveFor, lightSaveFor, runSave } from "./taskDescription";

export const me = apiQuery({
  runScope: true,
  args: {},
  returns: z.strictObject({
    actor: z.string(),
    principal: z.string(),
    profile: z.union([z.string(), z.null()]),
    kind: z.union([z.literal("person"), z.literal("service")]),
    handle: z.string(),
    /** A task run's token only (D150): the one task it works on. */
    task: z.strictObject({ board: z.string(), id: z.string(), run: z.string() }).optional(),
  }),
  handler: async (ctx) => {
    const scope = ctx.caller.onlyTask;
    const board = scope
      ? await ctx.db.maybe<{ name: string }>(
          sql`select name from boards where id = ${scope.boardId}::uuid`,
        )
      : null;
    return {
      actor: ctx.caller.actor,
      principal: ctx.caller.principal,
      profile: ctx.caller.profile,
      // A task run acts as its sender, so its kind is the person's.
      kind: ctx.caller.kind,
      handle: ctx.caller.handle,
      ...(scope && board
        ? { task: { board: board.name, id: String(scope.n), run: scope.runId } }
        : {}),
    };
  },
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
  runScope: true,
  args: args.post,
  returns: returns.post,
  handler: async (ctx, a) => await ops.post(ctx, a),
});

export const edit = boardApiMutation({
  runScope: true,
  args: args.edit,
  returns: returns.message,
  handler: async (ctx, a) => await ops.edit(ctx, a),
});

export const remove = boardApiMutation({
  runScope: true,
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

export const updateTask = boardApiMutation({
  runScope: true,
  args: args.updateTask,
  returns: returns.updateTask,
  handler: async (ctx, a) => await ops.updateTask(ctx, a),
});

export const setBlockers = boardApiMutation({
  args: args.setBlockers,
  returns: returns.setBlockers,
  handler: async (ctx, a) => await ops.setBlockers(ctx, a),
});

/** POST tasks/bulk: changing many tasks at once (D158), with one result per change. */
export const updateTasks = boardApiMutation({
  args: args.updateTasks,
  returns: returns.updateTasks,
  handler: async (ctx, a) => await ops.updateTasks(ctx, a),
});

const lightDescriptionRow = apiMutation({
  args: args.saveDescription,
  isolation: "read committed",
  handler: lightSaveFor,
});

const boardDescriptionRow = apiMutation({
  args: args.saveDescription,
  isolation: "read committed",
  handler: boardSaveFor,
});

/** GET tasks/<id>/description: the description's text and its own revision (D153). */
export const description = apiQuery({
  args: { ...boardArg, id: z.string() },
  returns: returns.description,
  handler: async (ctx, a) =>
    await getDescription(ctx.db, a.board, ctx.caller, check.messageNumber(a.id)),
});

/**
 * POST tasks/<id>/description: the description's save, with the revision it started from
 * (required here). A stale revision answers 409 revision_conflict with error.current, the text
 * now; the refused text is kept in the history.
 */
export const saveDescription = apiAction({
  args: args.saveDescription,
  returns: returns.saveDescription,
  handler: async (ctx, a) => {
    if (a.revision === undefined) {
      fail(
        "invalid_request",
        "revision is required: the description's revision your text starts from (read_thread's task.descriptionRevision).",
      );
    }
    return await runSave(ctx, lightDescriptionRow, boardDescriptionRow, { ...a, auth: ctx.auth });
  },
});

/** GET tasks/<id>/description/versions. */
export const descriptionVersions = apiQuery({
  args: args.descriptionVersions,
  returns: returns.descriptionVersions,
  handler: async (ctx, a) =>
    await listVersions(ctx.db, a.board, ctx.caller, check.messageNumber(a.id), a.before),
});

/** GET tasks/<id>/description/versions/<v>. */
export const descriptionVersion = apiQuery({
  args: args.descriptionVersion,
  returns: returns.descriptionVersion,
  handler: async (ctx, a) =>
    await getVersion(ctx.db, a.board, ctx.caller, check.messageNumber(a.id), a.version),
});

// ---------- the shared contract: their pull requests fill these ----------

/** POST tasks/<id>/ask: a task run asks a person and waits (D150); run tokens only. */
export const ask = boardApiMutation({
  runScope: true,
  args: args.ask,
  returns: returns.ask,
  handler: async (ctx, a) => await ops.ask(ctx, a),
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
  runScope: true,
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
  runScope: true,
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
  runScope: true,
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
  runScope: true,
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
  runScope: true,
  args: listFilesArgs,
  returns: fileListV,
  handler: async (ctx, a) => {
    const board = await findBoard(ctx.db, a.board);
    const caller = await withAccess(ctx.db, board, ctx.caller);
    const { board: _board, ...filters } = a;
    // A task run lists only the files of a root it may read (lib/runScope.ts).
    if (caller.onlyTask) {
      const root = a.root === undefined ? NaN : check.messageNumber(a.root);
      if (a.channel !== undefined || !runMayRead(caller, root)) refuseRun(caller.onlyTask);
    }
    return await listBoardFiles(ctx.db, board, caller, filters);
  },
});
