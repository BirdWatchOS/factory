// The inline right panel's resize handle: drag it, use the arrow keys, or double-click it to
// reset the width. While dragging, the width changes on the panel element directly; the new
// width is saved once, when the drag ends.
// After t3code@cba2f06 apps/web/src/components/preview/RightPanelResizeHandle.tsx (the handle)
// and apps/web/src/hooks/useResizableWidth.ts (keyboard steps).
import { useResizeDrag } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useResizeDrag";
import type { KeyboardEvent, RefObject } from "react";

import { PANEL_DEFAULT_WIDTH, PANEL_MIN_WIDTH } from "./panel-width";

const KEY_STEP = 16;

export function RightPanelResizeHandle({
  panelRef,
  width,
  max,
  onCommit,
}: {
  /** The panel element; it holds --resizable-width. */
  panelRef: RefObject<HTMLElement | null>;
  width: number;
  max: number;
  onCommit: (width: number) => void;
}) {
  const {
    ref: handleRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
  } = useResizeDrag<HTMLDivElement>(() => {
    const panel = panelRef.current;
    if (!panel) return null;
    // No width transition while the pointer drives the width.
    panel.style.transitionDuration = "0ms";
    return {
      width,
      edge: "left",
      bounds: { min: PANEL_MIN_WIDTH, max },
      resize: (next) => {
        panel.style.setProperty("--resizable-width", `${next}px`);
        return next;
      },
      cleanup: (committed) => {
        panel.style.removeProperty("transition-duration");
        if (!committed) panel.style.setProperty("--resizable-width", `${width}px`);
      },
      finish: (next, moved) => {
        if (moved) onCommit(next);
      },
    };
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The handle is on the panel's left edge: left widens, right narrows.
    const delta = event.key === "ArrowLeft" ? KEY_STEP : event.key === "ArrowRight" ? -KEY_STEP : 0;
    if (delta === 0) return;
    event.preventDefault();
    onCommit(Math.min(max, Math.max(PANEL_MIN_WIDTH, width + delta)));
  };

  return (
    <div
      aria-label="Resize panel"
      aria-orientation="vertical"
      aria-valuemax={max}
      aria-valuemin={PANEL_MIN_WIDTH}
      aria-valuenow={width}
      className="group absolute inset-y-0 left-0 z-40 w-1 cursor-col-resize touch-none select-none outline-none any-pointer-coarse:w-2"
      onDoubleClick={() => onCommit(Math.min(max, PANEL_DEFAULT_WIDTH))}
      onKeyDown={onKeyDown}
      onLostPointerCapture={onLostPointerCapture}
      onPointerCancel={onPointerCancel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      ref={handleRef}
      role="separator"
      tabIndex={0}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-transparent transition-colors duration-150 group-hover:bg-border group-focus-visible:bg-primary/60 group-active:bg-primary/60"
      />
    </div>
  );
}
