// Where direct messages live in the web app. A conversation is the same on every board: the board
// in its address is only the one you are on, for the shell around it.

/** The route of one conversation, for Link and navigate. */
export const DIRECT_ROUTE = "/board/$board/dm/$key";
/** All direct messages. */
export const DIRECT_LIST_ROUTE = "/board/$board/dm";
/** New message. */
export const NEW_DIRECT_ROUTE = "/board/$board/dm/new";

/** Whether a board key is a direct message conversation's (packages/backend/src/lib/direct.ts). */
export function isDirectKey(board: string): boolean {
  return /^dm-[a-z2-7]{10}$/.test(board);
}

/** The search param that scrolls a conversation to one message and flashes it. */
export const DIRECT_MESSAGE_PARAM = "m";

/** A message's full address in its conversation, for Copy link. */
export function directMessageAddress(
  origin: string,
  board: string,
  key: string,
  message?: string,
): string {
  const base = `${origin}/board/${encodeURIComponent(board)}/dm/${encodeURIComponent(key)}`;
  return message === undefined ? base : `${base}?${DIRECT_MESSAGE_PARAM}=${message}`;
}
