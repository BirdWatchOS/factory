// The client settings the vendored sidebar reads. Stands in for T3 Code's
// apps/web/src/hooks/useSettings.ts, a settings store built on Effect atoms, their server API
// and local persistence. Factory has no client settings yet, so the values are fixed. Keep
// `panelAnimationDurationMs` in step with `--panel-animation-duration` in the host stylesheet.
// After t3code@cba2f06 apps/web/src/hooks/useSettings.ts

/** The settings the copies read. Upstream: ClientSettings in packages/contracts/src/settings.ts. */
export interface ClientSettings {
  /** How long panels (the sidebar, side sheets) take to open and close. 0 turns it off. */
  readonly panelAnimationDurationMs: number;
  /** The interface font size in pixels (the root rem). */
  readonly fontSizeInterface: number;
}

export const CLIENT_SETTINGS: ClientSettings = Object.freeze({
  panelAnimationDurationMs: 180,
  fontSizeInterface: 16,
});

/** The client settings, or one value picked from them. They never change at run time. */
export function useClientSettings<T = ClientSettings>(
  selector?: (settings: ClientSettings) => T,
): T {
  return selector ? selector(CLIENT_SETTINGS) : (CLIENT_SETTINGS as T);
}
