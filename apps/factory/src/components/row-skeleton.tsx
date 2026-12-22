// Placeholder rows for a list with no data yet. Pages with data never show these; staleness shows
// as a small spinner instead (docs/webapp/screens.md).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";

// Fixed widths, so the rows look like text without changing on every render.
const LINE_WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-2/5"] as const;

export function RowSkeleton({
  variant = "list",
  count = 3,
  label = "Loading",
  className,
}: {
  /**
   * "message": avatar, name and two lines of text. "list": a glyph and one line, as task rows.
   * "card": a channel's topic card (CardShape).
   */
  variant?: "message" | "list" | "card";
  count?: number;
  label?: string;
  className?: string;
}) {
  const rows = Array.from({ length: count }, (_, i) => `row-${i}`);
  return (
    <div
      aria-busy="true"
      aria-label={label}
      className={cn("flex flex-col", variant === "card" && "gap-2", className)}
      role="status"
    >
      {rows.map((row, i) =>
        variant === "card" ? (
          <CardShape index={i} key={row} />
        ) : variant === "message" ? (
          <div aria-hidden="true" className="flex gap-2.5 px-2 py-2" key={row}>
            <Skeleton className="size-8 shrink-0" shape="pill" />
            <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className={cn("h-3", LINE_WIDTHS[i % LINE_WIDTHS.length])} />
              {i % 2 === 0 ? <Skeleton className="h-3 w-1/3" /> : null}
            </div>
          </div>
        ) : (
          <div aria-hidden="true" className="flex items-center gap-2 px-3 py-2.5" key={row}>
            <Skeleton className="size-4 shrink-0" shape="pill" />
            <Skeleton className="h-3 w-8 shrink-0" />
            <Skeleton className={cn("h-3", LINE_WIDTHS[(i + 1) % LINE_WIDTHS.length])} />
          </div>
        ),
      )}
    </div>
  );
}

/**
 * A topic card while it loads, with the card's own box, padding and lines (topic-card.tsx): a
 * title, the author's avatar, name and time, a line of text and the reply count. The board's
 * loading frame and the channel timeline both draw it, so the real cards land on these shapes.
 */
export function CardShape({ index }: { index: number }) {
  return (
    <div
      aria-hidden="true"
      className="flex min-w-0 flex-col rounded-[10px] border border-border bg-card px-4 py-3"
    >
      <div className="flex h-5 items-center">
        <Skeleton className={cn("h-3.5", index % 2 === 0 ? "w-2/5" : "w-1/3")} />
      </div>
      <div className="mt-1 flex h-4 items-center gap-1.5">
        <Skeleton className="size-4 shrink-0" shape="pill" />
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-3 w-12" />
      </div>
      <div className="mt-2 flex h-5 items-center">
        <Skeleton className={cn("h-3", LINE_WIDTHS[index % LINE_WIDTHS.length])} />
      </div>
      <div className="mt-3 flex h-6 items-center gap-2">
        <Skeleton className="size-4 shrink-0" shape="pill" />
        <Skeleton className="h-3 w-28" />
      </div>
    </div>
  );
}
