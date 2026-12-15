// Whether the live updates stream is up, for the reconnecting dot and the offline banner.
// After t3code@cba2f06 apps/web/src/components/chat/ConnectionStatusDot.tsx (delay before showing).
import { useDelayedStatus } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useDelayedStatus";
import { RealtimeContext } from "@upstash/realtime/client";
import { useContext } from "react";

export type ConnectionStatus = "connected" | "reconnecting";

/** How long the connection must stay down before anything shows, so a blip shows nothing. */
const SHOW_AFTER_MS = 2000;

/**
 * "reconnecting" once the live updates stream has been down for 2 seconds (including a first
 * connection that has not opened yet), otherwise "connected". Always "connected" on the server,
 * during hydration and outside the signed-in app. Writes do not need the stream: each is its own
 * request, so screens only need to say that other people's changes are on hold.
 */
export function useConnectionStatus(): ConnectionStatus {
  // The stream's status is React state that starts "disconnected" on the server and in the
  // browser alike, and the delay below keeps it hidden for the first 2 seconds, so hydration
  // matches.
  const status = useContext(RealtimeContext)?.status ?? "connected";
  const shown = useDelayedStatus<ConnectionStatus>(
    "live-updates-connection",
    status === "connected" ? null : "reconnecting",
    SHOW_AFTER_MS,
  );
  return shown ?? "connected";
}
