// Whether panels animate: only after hydration (so nothing animates in on first paint), when
// the panel duration is above 0 and the person has not asked for less motion.
// After t3code@cba2f06 apps/web/src/components/AppSidebarLayout.tsx (data-panel-animations).
import { useClientSettings } from "@birdwatch/factory-ui/src/lib/client-settings";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useHydrated } from "@tanstack/react-router";

export function usePanelAnimations(): { animate: boolean; durationMs: number } {
  const hydrated = useHydrated();
  const durationMs = useClientSettings((settings) => settings.panelAnimationDurationMs);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  return { animate: hydrated && durationMs > 0 && !reducedMotion, durationMs };
}
