// A message's labels as small chips. Keys under board.* are the board's own and stay hidden.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";

/** The labels people see, in key order. */
export function visibleLabels(labels: Record<string, string>): [string, string][] {
  return Object.entries(labels)
    .filter(([key]) => !key.startsWith("board."))
    .sort(([a], [b]) => a.localeCompare(b));
}

export function labelText(key: string, value: string): string {
  return value ? `${key}: ${value}` : key;
}

export function LabelChips({
  labels,
  max,
  className,
}: {
  labels: Record<string, string>;
  /** Show at most this many; the rest fold into a "+n" chip with a tooltip. */
  max?: number;
  className?: string;
}) {
  const entries = visibleLabels(labels);
  if (entries.length === 0) return null;
  const shown = max === undefined ? entries : entries.slice(0, max);
  const hidden = entries.slice(shown.length);
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1", className)}>
      {shown.map(([key, value]) => (
        <Badge className="max-w-48 font-normal" key={key} size="sm" variant="outline">
          <span className="truncate">
            <span className="text-muted-foreground">{value ? `${key}:` : key}</span>
            {value ? ` ${value}` : null}
          </span>
        </Badge>
      ))}
      {hidden.length > 0 ? (
        <SharedTooltipTrigger
          label={hidden.map(([key, value]) => labelText(key, value)).join(", ")}
          render={
            <Badge
              aria-label={`${hidden.length} more labels: ${hidden
                .map(([key, value]) => labelText(key, value))
                .join(", ")}`}
              className="font-normal text-muted-foreground"
              size="sm"
              variant="outline"
            />
          }
        >
          +{hidden.length}
        </SharedTooltipTrigger>
      ) : null}
    </span>
  );
}
