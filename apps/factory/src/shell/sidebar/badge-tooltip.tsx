import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";

import { CountBadge, CountTotal } from "~/components/count-badge";

export function BadgeTooltip({
  count,
  label,
  total = false,
}: {
  count: number;
  label: string;
  total?: boolean;
}) {
  if (count <= 0) return null;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <span
          aria-label={label}
          className="ms-auto inline-flex min-w-[18px] shrink-0 justify-end"
        />
      }
    >
      {total ? (
        <CountTotal className="font-normal text-muted-foreground" count={count} />
      ) : (
        <CountBadge count={count} label={label} />
      )}
    </SharedTooltipTrigger>
  );
}
