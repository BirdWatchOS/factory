// The shell's header controls. Back and forward go into every page header, before the
// breadcrumb (through PageChromeProvider). The right panel toggles are fixed to the window's top
// right corner, once for the whole board: they stay put when the panel opens, and sit over the
// panel's header while it is open inline.
// After t3code@cba2f06 apps/web/src/components/chat/PanelLayoutControls.tsx (ghost toggles with a
// pressed state and shortcut tooltips; a toggle that does not apply is disabled, not hidden;
// WorkspaceTitlebarControls fixed to the window corner) and apps/web/src/components/SidebarChrome.tsx
// (the history buttons).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useMobileSidebarSheetMounted } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Toggle } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle";
import { useCanGoBack, useHydrated, useRouter } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowRightIcon, PanelRightIcon, SquareMenuIcon } from "lucide-react";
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
  return (
    <>
      <SharedTooltipTrigger
        label="Back"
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
          <ArrowLeftIcon className="size-3.5" />
        </Button>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label="Forward"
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
          <ArrowRightIcon className="size-3.5" />
        </Button>
      </SharedTooltipTrigger>
    </>
  );
}

/**
 * The right panel toggles, always both: channel details, then the thread panel at the far right.
 * A toggle that does not apply here is disabled and says why.
 */
export function PanelToggles() {
  const { panel, section, canReopenThread, toggleThreadPanel, toggleDetails } = useShell();
  const mac = useIsMac();
  const threadOpen = panel?.kind === "thread";
  const detailsOpen = panel?.kind === "details";
  const threadAvailable = threadOpen || canReopenThread;
  const detailsAvailable = section === "channel";
  return (
    <div className="flex h-full shrink-0 items-center gap-1" data-panel-layout-controls="">
      <SharedTooltipTrigger
        label={
          detailsAvailable
            ? `${detailsOpen ? "Hide" : "Show"} channel details`
            : "Only on channel pages"
        }
        render={<span className="flex shrink-0" />}
        side="bottom"
      >
        <Toggle
          aria-label="Channel details"
          className="shrink-0"
          disabled={!detailsAvailable}
          onPressedChange={toggleDetails}
          pressed={detailsOpen}
          size="sm"
          variant="ghost"
        >
          <SquareMenuIcon className="size-4" />
        </Toggle>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label={
          threadAvailable
            ? `${threadOpen ? "Hide" : "Show"} thread (${shortcutText(SHORTCUTS.panel.keys, mac)})`
            : "Open a thread first"
        }
        render={<span className="flex shrink-0" />}
        side="bottom"
      >
        <Toggle
          aria-label="Thread panel"
          className="shrink-0"
          data-right-panel-toggle=""
          disabled={!threadAvailable}
          onPressedChange={toggleThreadPanel}
          pressed={threadOpen}
          size="sm"
          variant="ghost"
        >
          <PanelRightIcon className="size-4" />
        </Toggle>
      </SharedTooltipTrigger>
    </div>
  );
}

/**
 * The panel toggles' place: fixed to the window's top right corner, in the 52px top bar. Hidden
 * while the phone sidebar or the right panel sheet covers that corner (the sheet has its own X).
 * After t3code@cba2f06 apps/web/src/components/chat/PanelLayoutControls.tsx (WorkspaceTitlebarControls).
 */
export function WorkspaceTitlebarControls({ hidden = false }: { hidden?: boolean }) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1",
        (hidden || mobileSidebarSheetMounted) && "hidden",
      )}
      data-workspace-titlebar-controls=""
    >
      <div className="pointer-events-auto flex h-full items-center">
        <PanelToggles />
      </div>
    </div>
  );
}
