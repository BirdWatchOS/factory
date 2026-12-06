// Native titlebar clearance for dialogs, the command palette and tooltips.
// Stands in for T3 Code's apps/web/src/lib/windowControlsOverlay.ts, which reads their
// desktop bridge. Hatchery runs in a plain browser tab, so there is no native titlebar.
// A desktop client would subscribe to `navigator.windowControlsOverlay` here instead.
// After t3code@cba2f06 apps/web/src/lib/windowControlsOverlay.ts

/** Height in pixels of a native titlebar drawn over the page. Always 0 in a browser tab. */
export function useNativeTitlebarHeight(): number {
  return 0;
}
