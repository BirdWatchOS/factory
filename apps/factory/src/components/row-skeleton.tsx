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
  /** "message": avatar, name and two lines of text. "list": a glyph and one line, as task rows. */
  variant?: "message" | "list";
  count?: number;
  label?: string;
  className?: string;
}) {
  const rows = Array.from({ length: count }, (_, i) => `row-${i}`);
  return (
    <div
      aria-busy="true"
      aria-label={label}
      className={cn("flex flex-col", className)}
      role="status"
    >
      {rows.map((row, i) =>
        variant === "message" ? (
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
