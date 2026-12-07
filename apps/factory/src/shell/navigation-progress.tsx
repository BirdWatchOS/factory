// A thin bar along the top of the window while a page's data loads after a click. It shows only
// when the wait passes 150ms, so quick pages show nothing, and then stays at least 400ms so it
// never flickers. It eases towards the end once, with no looping animation.
import { useDelayedStatus } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useDelayedStatus";
import { useRouterState } from "@tanstack/react-router";

const SHOW_AFTER_MS = 150;

export function NavigationProgress() {
  const pending = useRouterState({ select: (state) => state.status === "pending" });
  const shown = useDelayedStatus("navigation", pending ? "pending" : null, SHOW_AFTER_MS);
  if (shown === null) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden"
      data-navigation-progress=""
    >
      <div className="h-full w-full origin-left scale-x-90 bg-primary transition-transform duration-[4s] ease-out starting:scale-x-[0.15] motion-reduce:transition-none" />
    </div>
  );
}
