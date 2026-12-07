// The sidebar's top row: the board switcher and the reconnecting dot. On wide screens it leaves
// room on the left for the fixed sidebar toggle; on phones the sheet brings its own toggle.
// After t3code@cba2f06 apps/web/src/components/AppSidebarLayout.tsx (the brand row).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  SidebarTrigger,
  useSidebarMobile,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";

import { ConnectionStatus } from "../connection-status";
import { BoardSwitcher } from "./board-switcher";

export function BrandRow() {
  const { isMobile } = useSidebarMobile();
  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1.5 pe-3",
        isMobile ? "ps-2" : "ms-[var(--workspace-titlebar-content-left)]",
      )}
    >
      {isMobile ? <SidebarTrigger /> : null}
      <BoardSwitcher />
      <ConnectionStatus />
    </div>
  );
}
