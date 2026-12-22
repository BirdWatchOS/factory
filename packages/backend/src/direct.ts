// Direct messages (D152; docs/plans/board/12-completeness.md#direct-messages): conversations
// between people only, each a hidden direct board (migrations/0009_direct_messages.sql). Viewer
// functions only: no token, HTTP route or MCP tool ever reaches a direct board. The rules and the
// gate are in lib/direct.ts. A conversation's messages are read, posted, edited, reacted to and
// marked read with the board functions on its direct board's key (lib/direct.ts DIRECT_FUNCTIONS).
import { args } from "./lib/args";
import * as direct from "./lib/direct";
import { boardMutation, viewerMutation, viewerQuery } from "./lib/functions";
import { returns } from "./lib/returns";
import { getRuntime } from "./runtime";

/**
 * Starts the conversation with these people (and the caller), or finds the one they already
 * have, and posts the first message when text is given.
 */
export const start = boardMutation({
  args: args.directStart,
  returns: returns.directConversation,
  handler: async (ctx, a) => await direct.startDirect(ctx, a),
});

/** The conversation with exactly these people, or null; never creates one. */
export const find = viewerQuery({
  args: args.directFind,
  returns: returns.directFind,
  handler: async (ctx, a) => await direct.findDirect(ctx, a),
});

/** The caller's conversations, newest activity first. */
export const list = viewerQuery({
  args: args.directList,
  returns: returns.directList,
  handler: async (ctx, a) => await direct.directList(ctx, a),
});

/** One conversation the caller is in. */
export const info = viewerQuery({
  args: args.directInfo,
  returns: returns.directConversation,
  handler: async (ctx, a) => await direct.directInfo(ctx, a),
});

/** Hides the conversation from the caller's sidebar until a newer message. */
export const close = boardMutation({
  args: args.directClose,
  returns: returns.mark,
  handler: async (ctx, a) => await direct.closeDirect(ctx, a),
});

export const mute = boardMutation({
  args: args.directMute,
  returns: returns.mark,
  handler: async (ctx, a) => await direct.muteDirect(ctx, a),
});

/** "Mark unread": unread from this message on. */
export const markUnread = boardMutation({
  args: args.directMarkUnread,
  returns: returns.mark,
  handler: async (ctx, a) => await direct.markDirectUnread(ctx, a),
});

/** "Maya is typing…" to the conversation's other members: a light hint, no storage. */
export const typing = viewerMutation({
  args: args.directTyping,
  returns: returns.mark,
  handler: async (ctx, a) =>
    await direct.directTyping(ctx, a, getRuntime().publishHint?.bind(getRuntime())),
});
