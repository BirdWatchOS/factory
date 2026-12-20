// The outline and label that show while files are dragged over a drop target. Owned, with the
// classes of the copied WorkspaceFileDropOverlay, because that one always says "Drop files to
// attach" and each target here says what a drop does.
// After t3code@cba2f06 apps/web/src/components/chat/TimelineOverlays.tsx (WorkspaceFileDropOverlay).
import { PaperclipIcon } from "lucide-react";

export function DropOverlay({ label }: { label: string }) {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-primary/[0.035]"
      data-file-drop-overlay=""
    >
      <div
        className="flex items-center gap-2 rounded-full border border-primary/25 bg-background/95 px-4 py-2.5 text-center text-sm font-medium text-foreground shadow-lg"
        role="status"
      >
        <PaperclipIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
        {label}
      </div>
    </div>
  );
}
