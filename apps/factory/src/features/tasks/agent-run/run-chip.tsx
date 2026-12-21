// The run chip (D150): "Claude · working" with a pulsing dot while a run works, "Claude ·
// waiting" while it waits for a reply, and "Claude · failed" (or stopped, limit, expired) after a
// run that did not complete, until the sender or the assignee opens the task. On task rows, in
// the task panel's header (with Stop beside it, send-to-agent.tsx) and in the Inbox. At phone
// width a row shows it as a small dot.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { BotIcon } from "lucide-react";

import { Chip, type ChipTone } from "~/components/chip";

import { runChip, type RunChipTone, type RunSummary } from "./run-model";

const TONE: Record<RunChipTone, ChipTone> = {
  working: "info",
  waiting: "warning",
  queued: "neutral",
  ended: "error",
};

const DOT: Record<RunChipTone, string> = {
  working: "bg-info-foreground",
  waiting: "bg-warning-foreground",
  queued: "bg-muted-foreground",
  ended: "bg-destructive-foreground",
};

export function RunChip({
  run,
  className,
  dotOnPhone = false,
}: {
  run: RunSummary | null | undefined;
  className?: string;
  /** On a phone-width row: only a small dot, with the words for screen readers. */
  dotOnPhone?: boolean;
}) {
  const chip = runChip(run);
  if (!chip) return null;
  return (
    <>
      <Chip
        className={cn("shrink-0", dotOnPhone && "max-sm:hidden", className)}
        data-run-chip={chip.tone}
        size="sm"
        tone={TONE[chip.tone]}
      >
        {chip.tone === "working" ? (
          <span aria-hidden="true" className="relative flex size-1.5">
            <span
              className={cn(
                "absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none",
                DOT[chip.tone],
              )}
            />
            <span className={cn("relative inline-flex size-1.5 rounded-full", DOT[chip.tone])} />
          </span>
        ) : (
          <BotIcon aria-hidden="true" className="size-3" />
        )}
        {chip.label}
      </Chip>
      {dotOnPhone ? (
        <span
          className={cn("size-1.5 shrink-0 rounded-full sm:hidden", DOT[chip.tone])}
          role="img"
          aria-label={chip.label}
        />
      ) : null}
    </>
  );
}
