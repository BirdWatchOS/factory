// Vendored from t3code: apps/web/src/components/StartTruncatedPath.tsx
// MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
// Edit freely. The upstream commit is in vendor/t3code/lock.json; `node scripts/upstream/sync.ts status` shows upstream changes.
import { cn } from "../../../lib/utils";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function StartTruncatedPath({ path, className }: { path: string; className?: string }) {
  return (
    <SharedTooltipTrigger
      render={
        <span
          className={cn(
            "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-left",
            className,
          )}
          dir="rtl"
        />
      }
      label={path}
      variant="code"
    >
      <bdi>{path}</bdi>
    </SharedTooltipTrigger>
  );
}
