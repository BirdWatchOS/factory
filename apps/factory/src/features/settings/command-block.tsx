// A command or value to paste, in monospace, with a copy button.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { CopyButton } from "~/components/copy-button";

export function CommandBlock({
  value,
  label = "Copy",
  className,
}: {
  /** The exact text that is shown and copied. May span lines. */
  value: string;
  /** The copy button's name: "Copy command". */
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "group/command relative flex min-w-0 items-start gap-2 rounded-lg border bg-muted/50 py-2.5 ps-3 pe-1.5",
        className,
      )}
    >
      <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre font-mono text-foreground text-xs leading-relaxed sm:text-[13px]">
        <code>{value}</code>
      </pre>
      <CopyButton className="-my-0.5 shrink-0" label={label} value={value} />
    </div>
  );
}
