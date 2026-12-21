// The task description (D153; docs/plans/board/04-tasks.md): Markdown saved as you type, with
// its own revision and a version history (migrations/0010_task_description_versions.sql). These
// are the shared contract's names for the signed-in person; the task description pull request
// fills them (lib/description.ts). Token callers use boardApi.ts saveDescription and friends.
import * as z from "zod";

import { args } from "./lib/args";
import { notImplemented } from "./lib/errors";
import { boardMutation, viewerQuery } from "./lib/functions";
import { returns } from "./lib/returns";

/** A task's description and its revision. */
export const get = viewerQuery({
  args: { board: z.string(), id: z.string() },
  returns: returns.description,
  handler: async () => notImplemented("taskDescription.get"),
});

/** Saves the description against the revision it started from (409 revision_conflict). */
export const save = boardMutation({
  args: args.saveDescription,
  returns: returns.saveDescription,
  handler: async () => notImplemented("taskDescription.save"),
});

/** The description's history, newest first, 50 per page. */
export const versions = viewerQuery({
  args: args.descriptionVersions,
  returns: returns.descriptionVersions,
  handler: async () => notImplemented("taskDescription.versions"),
});

/** One version, with its text. */
export const version = viewerQuery({
  args: args.descriptionVersion,
  returns: returns.descriptionVersion,
  handler: async () => notImplemented("taskDescription.version"),
});

/** Board owners: removes one version's text from history (for a pasted secret). */
export const deleteVersion = boardMutation({
  args: args.deleteDescriptionVersion,
  returns: returns.deleteDescriptionVersion,
  handler: async () => notImplemented("taskDescription.deleteVersion"),
});
