// The right panel's width rules and where it goes. The inline width is kept in the
// factory_thread_width cookie.
// After t3code@cba2f06 apps/web/src/components/threadSidebarWidth.ts (the main column keeps 640px).
import { THREAD_MAIN_CONTENT_MIN_WIDTH } from "@birdwatch/factory-ui/src/vendor/t3code/components/threadSidebarWidth";

// Start with 480px for reading and writing; narrower windows can keep an inline panel.
export const PANEL_DEFAULT_WIDTH = 480;
export const PANEL_MIN_WIDTH = 340;
export const PANEL_MAX_WIDTH = 720;
/** The panel content's shared 16px inset, used by the thread view and task details. */
export const PANEL_INSET_CLASS = "px-4";
/** The page keeps at least this much room beside the inline panel (640px). */
export const PAGE_MIN_WIDTH = THREAD_MAIN_CONTENT_MIN_WIDTH;

/** Inline beside the page, or a sheet over it. */
export type PanelPlacement = "inline" | "sheet";

/** Whether a row this wide leaves the page its minimum beside the narrowest inline panel. */
export function inlinePanelFits(rowWidth: number): boolean {
  return rowWidth - PANEL_MIN_WIDTH >= PAGE_MIN_WIDTH;
}

/** The widest the panel may be in a row this wide. Unknown before the first measure. */
export function panelMaxWidth(rowWidth: number | null): number {
  if (rowWidth === null) return PANEL_MAX_WIDTH;
  return Math.max(
    PANEL_MIN_WIDTH,
    Math.min(PANEL_MAX_WIDTH, Math.floor(rowWidth - PAGE_MIN_WIDTH)),
  );
}

export function clampPanelWidth(width: number, max: number): number {
  return Math.min(max, Math.max(PANEL_MIN_WIDTH, Math.round(width)));
}
