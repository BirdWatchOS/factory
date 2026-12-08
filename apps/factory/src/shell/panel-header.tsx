// After t3code@cba2f06 apps/web/src/components/RightPanelTabs.tsx
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { ComponentProps } from "react";

export function PanelHeader({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      className={cn(
        "flex h-(--workspace-topbar-height) min-h-(--workspace-topbar-height) shrink-0 items-center gap-1 ps-4 pe-2",
        className,
      )}
      {...props}
    />
  );
}
