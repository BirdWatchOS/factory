// The last channel you opened, so /board can take you back to it. Kept in a cookie.

export const LAST_CHANNEL_COOKIE = "factory_last_channel";

const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
// The board's channel path rules (packages/backend/src/lib/validate.ts).
const SEGMENT = /^[a-z0-9][a-z0-9_-]*$/;

export interface LastChannel {
  board: string;
  channel: string;
}

function readCookie(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${LAST_CHANNEL_COOKIE}=([^;]*)`));
  return match?.[1];
}

/** "main/eng/db" -> { board: "main", channel: "eng/db" }. Anything malformed is null. */
export function parseLastChannel(raw: string | undefined): LastChannel | null {
  if (!raw) return null;
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    // A value that is not encoded is read as it is.
  }
  const at = value.indexOf("/");
  if (at < 1 || at > 64) return null;
  const board = value.slice(0, at);
  const channel = value.slice(at + 1);
  if (channel.length === 0 || channel.length > 200) return null;
  const segments = channel.split("/");
  if (segments.length > 8 || !segments.every((segment) => SEGMENT.test(segment))) return null;
  return { board, channel };
}

/** The last channel from the document's cookie. Null outside the browser. */
export function readLastChannel(): LastChannel | null {
  return parseLastChannel(readCookie());
}

/** Remembers the channel for a year. Browser only; does nothing on the server. */
export function rememberLastChannel(board: string, channel: string): void {
  if (typeof document === "undefined") return;
  const value = encodeURIComponent(`${board}/${channel}`);
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${LAST_CHANNEL_COOKIE}=${value}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax${secure}`;
}
