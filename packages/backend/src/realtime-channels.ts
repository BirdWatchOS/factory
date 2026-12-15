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

/** Board content, a board's channels and members, and read marks on that board. */
export function boardChannel(namespace: string, boardKey: string): string {
  return `factory:${namespace}:board:${boardKey.toLowerCase()}`;
}

/** People, roles, invitations, tokens, the list of boards and each person's chats. */
export function peopleChannel(namespace: string): string {
  return `factory:${namespace}:people`;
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
