// The shell's header controls. Back and forward go into every page header, before the
// breadcrumb (through PageChromeProvider). The panel toggles share the main page header
// so an open panel keeps its full header width.
// After t3code@cba2f06 apps/web/src/components/chat/PanelLayoutControls.tsx (ghost toggles with a
// pressed state and shortcut tooltips; a toggle that does not apply is disabled, not hidden)
// and apps/web/src/components/sidebar/SidebarChrome.tsx
// (the history buttons).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import { useCanGoBack, useHydrated, useRouter } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowRightIcon, InfoIcon, PanelRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useShell } from "./shell-context";
import { SHORTCUTS, shortcutText, useIsMac } from "./shortcuts";

/**
 * Whether this page load came back into the middle of the history (a reload, or Back from
 * another site), where the browser may have pages to go forward to.
 */
function loadedMidHistory(): boolean {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
    return false;
  }
  const [entry] = performance.getEntriesByType("navigation");
  const type = entry && "type" in entry ? entry.type : undefined;
  return type === "reload" || type === "back_forward";
}

/**
 * Whether there is a page to go forward to. Browsers do not tell, so this follows the router's
 * history index: a new page clears the forward pages, Back leaves them. After a reload it starts
 * from the current index and assumes forward pages exist until a new page shows otherwise.
 */
function useCanGoForward(): boolean {
  const router = useRouter();
  const [position, setPosition] = useState(() => {
    const index = router.history.location.state.__TSR_index ?? 0;
    return { index, last: loadedMidHistory() ? Number.POSITIVE_INFINITY : index };
  });
  useEffect(
    () =>
      router.history.subscribe(({ location, action }) => {
        const index = location.state.__TSR_index;
        setPosition((previous) => ({
          index,
          last: action.type === "PUSH" ? index : Math.max(previous.last, index),
        }));
      }),
    [router],
  );
  return position.index < position.last;
}

export function HistoryButtons() {
  const router = useRouter();
  // Both stay off until hydration: the server cannot know the browser's history.
  const hydrated = useHydrated();
  const canGoBack = useCanGoBack() && hydrated;
  const canGoForward = useCanGoForward() && hydrated;
  // The browser's own history keys.
  const mac = useIsMac();
  return (
    <>
      <SharedTooltipTrigger
        label={
          <span className="flex items-center gap-2">
            Back <Kbd>{shortcutText(mac ? ["mod", "["] : ["alt", "←"], mac)}</Kbd>
          </span>
        }
        render={<span className="flex shrink-0 max-sm:hidden" />}
        side="bottom"
      >
        <Button
          aria-label="Back"
          disabled={!canGoBack}
          onClick={() => router.history.back()}
          size="icon-sm"
          variant="ghost"
        >
          <ArrowLeftIcon className="size-4" />
        </Button>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label={
          <span className="flex items-center gap-2">
            Forward <Kbd>{shortcutText(mac ? ["mod", "]"] : ["alt", "→"], mac)}</Kbd>
          </span>
        }
        render={<span className="flex shrink-0 max-sm:hidden" />}
        side="bottom"
      >
        <Button
          aria-label="Forward"
          disabled={!canGoForward}
          onClick={() => router.history.forward()}
          size="icon-sm"
          variant="ghost"
        >
          <ArrowRightIcon className="size-4" />
        </Button>
      </SharedTooltipTrigger>
    </>
  );
}

/**
 * The right panel toggles, always both: channel details, then the general right-panel toggle.
 * The second hides any open panel, or reopens the last thread, or opens details on a channel page.
 * A toggle that does not apply here is disabled and says why.
 */
export function PanelToggles() {
  const { panel, section, channel, canReopenThread, togglePanel, toggleDetails } = useShell();
  const mac = useIsMac();
  const detailsOpen = panel?.kind === "details";
  const panelOpen = panel !== null;
  const panelAvailable = panelOpen || canReopenThread || channel !== null;
  const panelLabel = panelOpen
    ? "Hide panel"
    : panelAvailable
      ? "Show panel"
      : "Show panel (open a thread or task first)";
  const detailsAvailable = section === "channel";
  const detailsLabel = detailsAvailable
    ? "Channel details"
    : "Channel details (only on channel pages)";
  return (
    <div className="flex h-full shrink-0 items-center gap-1" data-panel-layout-controls="">
      <SharedTooltipTrigger
        label={detailsLabel}
        render={<span className="flex shrink-0" />}
        side="bottom"
      >
        <Toggle
          aria-label={detailsLabel}
          disabled={!detailsAvailable}
          onPressedChange={toggleDetails}
          pressed={detailsOpen}
          size="sm"
          variant="ghost"
        >
          <InfoIcon aria-hidden className="size-4" />
        </Toggle>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label={
          <span className="flex items-center gap-2">
            {panelLabel}
            <Kbd>{shortcutText(SHORTCUTS.panel.keys, mac)}</Kbd>
          </span>
        }
        render={<span className="flex shrink-0" />}
        side="bottom"
      >
        <Toggle
          aria-label={panelLabel}
          data-right-panel-toggle=""
          disabled={!panelAvailable}
          onPressedChange={togglePanel}
          pressed={panelOpen}
          size="sm"
          variant="ghost"
        >
          <PanelRightIcon className="size-4" />
        </Toggle>
      </SharedTooltipTrigger>
    </div>
  );
}
