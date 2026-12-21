// Light hints (packages/backend/src/realtime-channels.ts LiveHint): small events on a board's
// channel that say exactly what changed, for the few views that care, such as a task's
// description being saved or edited (D153). The live updates hook (live-updates.tsx) hands each
// hint to the listeners here; a hint never refetches the board's queries.
import type { LiveHint } from "@birdwatch/factory-backend/realtime-channels";

type Listener = (hint: LiveHint, board: string) => void;

const listeners = new Set<Listener>();

/** Listens to every hint on the open board's channel; returns the unsubscribe. */
export function onLiveHint(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hands a hint to every listener. */
export function emitLiveHint(hint: LiveHint, board: string): void {
  for (const listener of listeners) listener(hint, board);
}
