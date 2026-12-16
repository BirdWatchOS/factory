// Messages sent from this tab that the session's events do not show yet, by session. The new
// chat page puts the first message here before it opens the chat, so the chat shows it at once.
import { create } from "zustand";

import type { PendingMessage } from "./rows";

export const usePendingMessages = create<Record<string, PendingMessage | undefined>>(() => ({}));

/**
 * Sets (or, with null, clears) the session's pending message. One at a time: sends wait for the
 * chat turn.
 */
export function setPendingMessage(sessionId: string, pending: PendingMessage | null): void {
  usePendingMessages.setState({ [sessionId]: pending ?? undefined });
}

/**
 * A first message whose chat was made but whose chat turn did not start, and what the composer
 * says.
 */
export interface FailedSend {
  text: string;
  error: string;
}

const failedSends = new Map<string, FailedSend>();

/**
 * Keeps a failed first message for its chat. The new chat page opens the chat, which shows the
 * text back in the box and the error under it, as if its own send had failed.
 */
export function setFailedSend(sessionId: string, failed: FailedSend): void {
  failedSends.set(sessionId, failed);
}

/** The session's failed first message, if one is kept. */
export function peekFailedSend(sessionId: string): FailedSend | undefined {
  return failedSends.get(sessionId);
}

/** Forgets the session's failed first message once its chat has shown it. */
export function clearFailedSend(sessionId: string): void {
  failedSends.delete(sessionId);
}
