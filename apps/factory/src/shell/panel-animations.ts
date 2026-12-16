// Whether panels animate: when the panel duration is above 0 and the person has not asked for
// less motion. Panels mount at their final size, so nothing animates in on first paint.
// After t3code@cba2f06 apps/web/src/components/AppSidebarLayout.tsx (data-panel-animations).
import { useClientSettings } from "@birdwatch/factory-ui/src/lib/client-settings";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";

export function usePanelAnimations(): { animate: boolean; durationMs: number } {
  const durationMs = useClientSettings((settings) => settings.panelAnimationDurationMs);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  return { animate: durationMs > 0 && !reducedMotion, durationMs };
}
