// The build a browser tab runs, so the server can tell a tab left open across a release (Proposed,
// P164). Every call from the web app sends its build in the X-Factory-Build header: board reads and
// writes (data/call.ts) and the chat API (features/harness-chat/api.ts). The server
// (server/rpc.ts, server/chat-api.ts) answers a call from another build with 409 stale_client and
// its own build, and the tab reloads (lib/new-version.ts). A call with no header is allowed: tabs
// opened before this check, the board's HTTP API and the MCP server never send one. Shared by the
// browser and the server; both read the same build id, set once per build in next.config.ts.

/** Names this build; it changes with every deploy (next.config.ts). "local" outside Vercel. */
export const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "local";

/** The request header that carries the caller's build. */
export const BUILD_HEADER = "x-factory-build";

/** The error code for a call from an older (or newer) build. */
export const STALE_CLIENT = "stale_client";

/** What a call from another build fails with, in words for people. */
export const STALE_CLIENT_MESSAGE = "A new version of Factory is ready. Reload the page.";

/**
 * Whether a call's build header names another build than the server's. A missing or empty header
 * is not stale: it comes from a tab older than the check, or from a client that is not a tab.
 */
export function isStaleBuild(sent: string | null, server: string = BUILD_ID): boolean {
  return sent !== null && sent !== "" && sent !== server;
}

/**
 * Board functions a tab of another build may still call: the message box's upload start, finish
 * and discard (features/files/upload-store.ts). An upload already on its way finishes, and its
 * file stays in the message box's saved draft, so the reload that follows loses nothing. A profile
 * photo's upload (people.startPhoto, then the write people.setPhoto) is not here: an out-of-date
 * tab's photo save fails with an error toast, and the person picks the photo again after the
 * reload (features/settings/photo-editor.tsx).
 */
export const OLD_BUILD_ALLOWED: ReadonlySet<string> = new Set([
  "files.startUpload",
  "files.finishUpload",
  "files.discardUploads",
]);

/** Whether an error says the tab's build is not the server's (a board error or a chat API error). */
export function isStaleClientError(error: unknown): boolean {
  if (error === null || typeof error !== "object") return false;
  // A BoardError carries the code in data; a ChatApiError carries it on the error.
  const data = (error as { data?: { code?: unknown } }).data;
  const code = data?.code ?? (error as { code?: unknown }).code;
  return code === STALE_CLIENT;
}
