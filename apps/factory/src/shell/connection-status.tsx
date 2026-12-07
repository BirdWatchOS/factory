// What the board shows while the live connection is down. Each part waits until the connection
// has been down for 2 seconds (useConnectionStatus), so a blip shows nothing.
// - ConnectionStatus: the reconnecting dot beside the board name.
// - ConnectionBanner: a slim line under every page's top bar, so it shows with the sidebar
//   closed and on phones too. Writes made meanwhile look saved (they are queued), so it says
//   they will sync.
// - ConnectionAnnouncer: the one live region screen readers hear. It is always mounted and only
//   its text changes, which is what screen readers announce.
// After t3code@cba2f06 apps/web/src/components/ConnectionStatusDot.tsx.
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { CloudOffIcon } from "lucide-react";
import { useState } from "react";

import { useConnectionStatus } from "~/data/connection";

const LABEL = "Reconnecting. Your changes are sent when the connection is back.";

export function ConnectionStatus() {
  const status = useConnectionStatus();
  if (status === "connected") return null;
  return (
    <SharedTooltipTrigger
      className="whitespace-pre-wrap"
      label={LABEL}
      render={
        <button
          aria-label={LABEL}
          className="relative flex size-3 shrink-0 cursor-help items-center justify-center rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          type="button"
        />
      }
      side="bottom"
    >
      <span
        aria-hidden
        className="absolute inline-flex size-full rounded-full bg-warning/60 duration-2000 motion-safe:animate-status-ping"
      />
      <span aria-hidden className="relative inline-flex size-2 rounded-full bg-warning" />
    </SharedTooltipTrigger>
  );
}

/** The line under the top bar while reconnecting. Screen readers hear ConnectionAnnouncer. */
export function ConnectionBanner() {
  const status = useConnectionStatus();
  if (status === "connected") return null;
  return (
    <div
      aria-hidden
      className="flex h-7 shrink-0 items-center justify-center gap-1.5 border-warning/24 border-b bg-warning/8 px-4 text-warning-foreground text-xs"
      data-connection-banner=""
    >
      <CloudOffIcon className="size-3.5 shrink-0" />
      <span className="truncate">Reconnecting… changes will sync</span>
    </div>
  );
}

/** The connection's live region: says when it drops and when it is back. */
export function ConnectionAnnouncer() {
  const status = useConnectionStatus();
  const down = status !== "connected";
  // Set while rendering, so "back" is only said after a drop, never on the first load.
  const [dropped, setDropped] = useState(false);
  if (down && !dropped) setDropped(true);
  const text = down
    ? "Reconnecting. Your changes will sync when the connection is back."
    : dropped
      ? "Connected again."
      : "";
  return (
    <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
      {text}
    </div>
  );
}
