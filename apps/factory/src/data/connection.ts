// Whether the live connection to Convex is up, for the reconnecting dot and the offline banner.
// After t3code@cba2f06 apps/web/src/components/chat/ConnectionStatusDot.tsx (delay before showing).
import { useDelayedStatus } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useDelayedStatus";
import { useConvex } from "@convex-dev/react-query";
import { useSyncExternalStore } from "react";

export type ConnectionStatus = "connected" | "reconnecting";

/** How long the connection must stay down before anything shows, so a blip shows nothing. */
const SHOW_AFTER_MS = 2000;

type Link = "up" | "down";

/**
 * "reconnecting" once the live connection has been down for 2 seconds (including a first
 * connection that has not opened yet), otherwise "connected". Always "connected" on the server
 * and during hydration. Writes made while reconnecting wait in Convex's queue and send on
 * reconnect, so screens only need to say so.
 */
export function useConnectionStatus(): ConnectionStatus {
  const convex = useConvex();
  // Reduced to a string so the snapshot is stable between changes. The server snapshot never
  // touches the client, which would otherwise open a socket during server rendering.
  const link = useSyncExternalStore<Link>(
    (onChange) => convex.subscribeToConnectionState(onChange),
    () => (convex.connectionState().isWebSocketConnected ? "up" : "down"),
    () => "up",
  );
  const shown = useDelayedStatus<ConnectionStatus>(
    "convex-connection",
    link === "down" ? "reconnecting" : null,
    SHOW_AFTER_MS,
  );
  return shown ?? "connected";
}
