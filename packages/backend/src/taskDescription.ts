// The task description (D153; docs/plans/board/04-tasks.md): Markdown saved as you type, with
// its own revision and a version history (migrations/0010_task_description_versions.sql), for
// the signed-in person. lib/description.ts holds the rules. Token callers use boardApi.ts
// saveDescription and friends.
//
// A save runs as an action of up to two writes: the light save first (the task's row only), then,
// when it needs more, the board write. A refused save commits its draft into history before the
// 409 revision_conflict is thrown, so nothing is lost even if the browser closes.
import * as z from "zod";

import { lockBoard, BoardWrite } from "./lib/board";
import { withAccess } from "./lib/caller";
import { args } from "./lib/args";
import {
  deleteVersion as removeVersion,
  getDescription,
  getVersion,
  lightSave,
  listVersions,
  type SaveInput,
  type SaveOutcome,
  sendEditingHint,
  writeDescription,
} from "./lib/description";
import { failWith } from "./lib/errors";
import {
  boardMutation,
  internalViewerMutation,
  viewerMutation,
  viewerQuery,
  type ViewerMutationCtx,
} from "./lib/functions";
import * as check from "./lib/validate";
import { returns } from "./lib/returns";
import { action, type ActionCtx, type FunctionDef } from "./functions";

type SaveArgs = z.output<z.ZodObject<typeof args.saveDescription>>;

function saveInput(a: SaveArgs): SaveInput {
  return {
    text: a.text,
    ...(a.revision !== undefined ? { revision: a.revision } : {}),
    ...(a.attachments !== undefined ? { attachments: a.attachments } : {}),
    ...(a.addAttachments !== undefined ? { addAttachments: a.addAttachments } : {}),
    ...(a.session !== undefined ? { session: a.session } : {}),
    ...(a.restoredFrom !== undefined ? { restoredFrom: a.restoredFrom } : {}),
  };
}

/** The light save (lib/description.ts lightSave): the task's row only, no board lock. */
export async function lightSaveFor(ctx: ViewerMutationCtx, a: SaveArgs): Promise<SaveOutcome> {
  return await lightSave(ctx, a.board, check.messageNumber(a.id), saveInput(a));
}

/** The board write of a save (lib/description.ts writeDescription), behind the board's lock. */
export async function boardSaveFor(ctx: ViewerMutationCtx, a: SaveArgs): Promise<SaveOutcome> {
  const board = await lockBoard(ctx.db, a.board);
  const caller = await withAccess(ctx.db, board, ctx.caller);
  const w = new BoardWrite(ctx, board, caller);
  const out = await writeDescription(w, check.messageNumber(a.id), saveInput(a));
  await w.commit();
  return out;
}

/**
 * Runs a save: the light write, then the board write when it needs one. A conflict is thrown
 * only now, after its draft committed.
 */
export async function runSave(
  ctx: Pick<ActionCtx, "runMutation">,
  light: FunctionDef<"mutation">,
  full: FunctionDef<"mutation">,
  a: Record<string, unknown>,
) {
  let out = (await ctx.runMutation(light, a as never)) as SaveOutcome;
  if (out.kind === "board_write") out = (await ctx.runMutation(full, a as never)) as SaveOutcome;
  if (out.kind === "conflict") failWith("revision_conflict", out.message, out.current);
  if (out.kind !== "saved") throw new Error("A description save ended without saving.");
  return { description: out.description, version: out.version };
}

const lightRow = internalViewerMutation({
  args: args.saveDescription,
  isolation: "read committed",
  handler: lightSaveFor,
});

const boardRow = internalViewerMutation({
  args: args.saveDescription,
  isolation: "read committed",
  handler: boardSaveFor,
});

/** A task's description and its revision. */
export const get = viewerQuery({
  args: { board: z.string(), id: z.string() },
  returns: returns.description,
  handler: async (ctx, a) =>
    await getDescription(ctx.db, a.board, ctx.caller, check.messageNumber(a.id)),
});

/** Saves the description against the revision it started from (409 revision_conflict). */
export const save = action({
  args: args.saveDescription,
  returns: returns.saveDescription,
  handler: async (ctx, a) => await runSave(ctx, lightRow, boardRow, a),
});

/** The description's history, newest first, 50 per page. */
export const versions = viewerQuery({
  args: args.descriptionVersions,
  returns: returns.descriptionVersions,
  handler: async (ctx, a) =>
    await listVersions(ctx.db, a.board, ctx.caller, check.messageNumber(a.id), a.before),
});

/** One version, with its text. */
export const version = viewerQuery({
  args: args.descriptionVersion,
  returns: returns.descriptionVersion,
  handler: async (ctx, a) =>
    await getVersion(ctx.db, a.board, ctx.caller, check.messageNumber(a.id), a.version),
});

/** Board owners: removes one version's text from history (for a pasted secret). */
export const deleteVersion = boardMutation({
  args: args.deleteDescriptionVersion,
  returns: returns.deleteDescriptionVersion,
  handler: async (ctx, a) => {
    await removeVersion(ctx, a.board, check.messageNumber(a.id), a.version);
    return null;
  },
});

/** "Maya is editing...": tells the task's open tabs; stores nothing. */
export const editing = viewerMutation({
  args: args.descriptionEditing,
  returns: z.null(),
  handler: async (ctx, a) => {
    await sendEditingHint(ctx, a.board, check.messageNumber(a.id));
    return null;
  },
});
