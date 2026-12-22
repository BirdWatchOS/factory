// What the board shows while the browser is offline or the live updates stream is down. Each part
// waits until the problem has lasted 2 seconds (useConnectionStatus), so a blip shows nothing.
// Everything is fetched again once it is back (data/live-updates.tsx).
// - ConnectionStatus: the reconnecting (or offline) dot beside the board name.
// - ConnectionBanner: a slim line under every page's top bar, so it shows with the sidebar
//   closed and on phones too.
// - ConnectionAnnouncer: the one live region screen readers hear. It is always mounted and only
//   its text changes, which is what screen readers announce.
// After t3code@cba2f06 apps/web/src/components/ConnectionStatusDot.tsx.
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { CloudOffIcon, WifiOffIcon } from "lucide-react";
import { useState } from "react";

import { type ConnectionStatus as Status, useConnectionStatus } from "~/data/connection";

/** What each part says: the line under the top bar, and the dot's and screen readers' words. */
export function connectionText(status: Exclude<Status, "connected">): {
  line: string;
  label: string;
} {
  if (status === "offline") {
    const words = "You're offline. Changes can't be saved until you're back online.";
    return { line: words, label: words };
  }
  return {
    line: "Reconnecting… live updates paused",
    label: "Reconnecting. Live updates are paused until the connection is back.",
  };
}

export function ConnectionStatus() {
  const status = useConnectionStatus();
  if (status === "connected") return null;
  const label = connectionText(status).label;
  return (
    <SharedTooltipTrigger
      className="whitespace-pre-wrap"
      label={label}
      render={
        <button
          aria-label={label}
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

/**
 * The line under the top bar while offline or reconnecting. It wraps onto a second line where it
 * does not fit (a phone), so it always reads in full. Screen readers hear ConnectionAnnouncer.
 */
export function ConnectionBanner() {
  const status = useConnectionStatus();
  if (status === "connected") return null;
  return (
    <div
      aria-hidden
      className="flex min-h-7 shrink-0 items-center justify-center gap-1.5 border-warning/24 border-b bg-warning/8 px-4 py-1.5 text-warning-foreground text-xs/4"
      data-connection-banner={status}
    >
      {status === "offline" ? (
        <WifiOffIcon className="size-3.5 shrink-0" />
      ) : (
        <CloudOffIcon className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 text-pretty">{connectionText(status).line}</span>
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
  const text = down ? connectionText(status).label : dropped ? "Connected again." : "";
  return (
    <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
      {text}
    </div>
  );
}
