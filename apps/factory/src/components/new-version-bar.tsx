// The line under every page's top bar once the tab knows a new version of the web app is out
// (lib/new-version.ts): "A new version of Factory is ready. Reload". Reload saves the message
// boxes' drafts first; the browser asks before leaving while uploads run (shell/upload-status.tsx).
import { RefreshCwIcon } from "lucide-react";

import { newVersion, useNewVersionReady } from "~/lib/new-version";

export function NewVersionBar() {
  const ready = useNewVersionReady();
  if (!ready) return null;
  return (
    <div
      className="flex h-7 shrink-0 items-center justify-center gap-1.5 border-info/24 border-b bg-info/8 px-4 text-info-foreground text-xs"
      data-new-version-bar=""
      role="status"
    >
      <RefreshCwIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">A new version of Factory is ready.</span>
      <button
        className="shrink-0 rounded-sm font-medium underline underline-offset-2 outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => newVersion.reloadNow()}
        type="button"
      >
        Reload
      </button>
    </div>
  );
}
