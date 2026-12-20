// After t3code@cba2f06 apps/web/src/components/RightPanelTabs.tsx
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { ComponentProps } from "react";

/**
 * In the full-width sheet on a phone, a panel's top row starts after the sidebar toggle that floats
 * at the top left, as the page header does. Every header at the top of a panel uses it.
 */
export const PANEL_SHEET_HEADER_START =
  "max-sm:in-data-[panel-placement=sheet]:ps-(--workspace-titlebar-content-left)";

/**
 * A panel's top row. In the full-width sheet on a phone, it starts after the sidebar toggle that
 * floats at the top left, as the page header does.
 */
export function PanelHeader({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      className={cn(
        "flex h-(--workspace-topbar-height) min-h-(--workspace-topbar-height) shrink-0 items-center gap-1 ps-4 pe-2",
        PANEL_SHEET_HEADER_START,
        className,
      )}
      {...props}
    />
  );
}
