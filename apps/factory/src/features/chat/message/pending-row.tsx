// A send the server has not stored yet. The row is the same element before and after the
// server answers (same React key), so only these marks change: "Sending…" where the time goes,
// and slightly dimmed text. Not built yet: a pending row carries no files, because attaching
// from the composer is still to come. When it is, the row shows them from the tab's own copies
// (features/files/local-previews.ts), which the stored row keeps using, so images never flash.
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";

/** Pending rows read a little lighter until they are stored. */
export const PENDING_BODY_CLASS = "opacity-70";

/** In the header, where the time goes. */
export function PendingStatus() {
  return (
    <span className="text-2xs text-muted-foreground" role="status">
      Sending…
    </span>
  );
}

/** In the gutter of a grouped row, where the time shows on hover. */
export function PendingGutter() {
  return (
    <span
      aria-label="Sending"
      className="absolute start-2 top-1.5 flex w-8 justify-end text-muted-foreground"
      role="status"
    >
      <Spinner className="size-3" />
    </span>
  );
}
