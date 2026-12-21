// Whether the board is connected, for the reconnecting dot and the line under the top bar: the
// browser's network (offline: no change can be saved) and the live updates stream (reconnecting:
// other people's changes are on hold).
// After t3code@cba2f06 apps/web/src/components/chat/ConnectionStatusDot.tsx (delay before showing).
import { useDelayedStatus } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useDelayedStatus";
import { RealtimeContext } from "@upstash/realtime/client";
import { useContext, useSyncExternalStore } from "react";

export type ConnectionStatus = "connected" | "reconnecting" | "offline";

/** How long the connection must stay down before anything shows, so a blip shows nothing. */
const SHOW_AFTER_MS = 2000;

/**
 * What to show: "offline" while the browser has no network, whatever the stream says (a stream
 * may look open for a while after the network went), "reconnecting" while only the stream is
 * down, else nothing (null).
 */
export function connectionProblem(
  online: boolean,
  stream: string,
): Exclude<ConnectionStatus, "connected"> | null {
  if (!online) return "offline";
  return stream === "connected" ? null : "reconnecting";
}

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Whether the browser says it has a network: always true on the server. */
export function useBrowserOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/**
 * "offline" or "reconnecting" once the problem has lasted 2 seconds (including a first stream
 * connection that has not opened yet). It returns "connected" before the delay and, for the
 * stream, when there is no live updates provider. Each write has its own request, so screens
 * only need to say that other people's changes are on hold, or that nothing can be saved.
 */
export function useConnectionStatus(): ConnectionStatus {
  // The delay gives the stream 2 seconds to connect before anything appears.
  const stream = useContext(RealtimeContext)?.status ?? "connected";
  const online = useBrowserOnline();
  const shown = useDelayedStatus<ConnectionStatus>(
    "live-updates-connection",
    connectionProblem(online, stream),
    SHOW_AFTER_MS,
  );
  return shown ?? "connected";
}
