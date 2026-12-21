// Direct messages (D152; docs/plans/board/12-completeness.md#direct-messages): conversations
// between people only, each a hidden direct board (migrations/0009_direct_messages.sql). Viewer
// functions only: no token, HTTP route or MCP tool ever reaches a direct board. These are the
// shared contract's names; the direct messages pull request fills them (lib/direct.ts).
import { args } from "./lib/args";
import { notImplemented } from "./lib/errors";
import { boardMutation, viewerQuery } from "./lib/functions";
import { returns } from "./lib/returns";

/** Creates the conversation with these people (and the caller) and posts the first message. */
export const start = boardMutation({
  args: args.directStart,
  returns: returns.directConversation,
  handler: async () => notImplemented("direct.start"),
});

/** The conversation with exactly these people, or null; never creates one. */
export const find = viewerQuery({
  args: args.directFind,
  returns: returns.directFind,
  handler: async () => notImplemented("direct.find"),
});

/** The caller's conversations, newest activity first. */
export const list = viewerQuery({
  args: args.directList,
  returns: returns.directList,
  handler: async () => notImplemented("direct.list"),
});

/** One conversation the caller is in. */
export const info = viewerQuery({
  args: args.directInfo,
  returns: returns.directConversation,
  handler: async () => notImplemented("direct.info"),
});

/** Hides the conversation from the caller's sidebar until a newer message. */
export const close = boardMutation({
  args: args.directClose,
  returns: returns.mark,
  handler: async () => notImplemented("direct.close"),
});

export const mute = boardMutation({
  args: args.directMute,
  returns: returns.mark,
  handler: async () => notImplemented("direct.mute"),
});

/** "Mark unread": unread from this message on. */
export const markUnread = boardMutation({
  args: args.directMarkUnread,
  returns: returns.mark,
  handler: async () => notImplemented("direct.markUnread"),
});
