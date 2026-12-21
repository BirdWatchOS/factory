// Live update channels (Upstash Realtime). After a write commits, the server publishes one small
// event, "factory.changed", on each channel the write touched; open tabs subscribed to that
// channel fetch their data again. Events say only that something changed, never what.
// One Upstash Redis serves dev and production, so every channel name starts with the site's
// host (the namespace). Imported by the browser too: no server code here.

export const CHANGED_EVENT = "factory.changed";

/** What a changed event carries: the browser tab that made the change, so it can skip its echo. */
export interface ChangedData {
  origin: string | null;
}

/**
 * A light hint, published beside "factory.changed" when a full refetch would be too much (the
 * shared contract of docs/plans/board/12-completeness.md; each kind's pull request publishes it):
 * - description: a description autosave (D153); tabs with that task open refetch its description.
 * - editing: someone types in a task's description ("Maya is editing...").
 * - run: a task run changed state, or its current tool (D150).
 * - typing: someone types in a direct message conversation (D152).
 * - direct: a direct message conversation changed, on a member's personal channel (D152).
 */
export const HINT_EVENT = "factory.hint";

export type LiveHint =
  | { kind: "description"; task: string; revision: number; by: string }
  | { kind: "editing"; task: string; by: string }
  | {
      kind: "run";
      task: string;
      run: string;
      state: "queued" | "starting" | "working" | "waiting" | "ended";
      tool: string | null;
    }
  | { kind: "typing"; board: string; by: string }
  | { kind: "direct"; board: string };

export type LiveHintKind = LiveHint["kind"];

/** Board content, a board's channels and members, and read marks on that board. */
export function boardChannel(namespace: string, boardKey: string): string {
  return `factory:${namespace}:board:${boardKey.toLowerCase()}`;
}

/** People, roles, invitations, tokens, the list of boards and each person's chats. */
export function peopleChannel(namespace: string): string {
  return `factory:${namespace}:people`;
}

/**
 * One person's own channel: what only they should hear about wherever they are, such as a direct
 * message conversation changing (D152). Only that person may listen (realtimeAccess.ts).
 */
export function personChannel(namespace: string, handle: string): string {
  return `factory:${namespace}:person:${handle.toLowerCase()}`;
}

/** The handle in a person channel name, or null for any other name. */
export function personHandleOf(namespace: string, channel: string): string | null {
  const prefix = `factory:${namespace}:person:`;
  return channel.startsWith(prefix) ? channel.slice(prefix.length) : null;
}

/** The board key in a board channel name, or null for any other name. */
export function boardKeyOf(namespace: string, channel: string): string | null {
  const prefix = `factory:${namespace}:board:`;
  return channel.startsWith(prefix) ? channel.slice(prefix.length) : null;
}

/** The namespace for a site URL: its host. */
export function namespaceOf(siteUrl: string | undefined): string {
  if (!siteUrl) return "local";
  try {
    return new URL(siteUrl).host || "local";
  } catch {
    return "local";
  }
}
